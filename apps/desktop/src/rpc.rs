//! Windows 仅接纳本次启动的存活子进程。标准流保留给 TSP。
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{self, BufRead, BufReader, Write},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::{null, null_mut},
    time::SystemTime,
};
use windows_sys::Win32::{
    Foundation::{ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE, WAIT_TIMEOUT},
    Storage::FileSystem::{FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX},
    System::{
        Pipes::{
            ConnectNamedPipe, CreateNamedPipeW, GetNamedPipeClientProcessId,
            PIPE_REJECT_REMOTE_CLIENTS,
        },
        Threading::WaitForSingleObject,
    },
};

pub struct Pending(File);

/// 启动前独占本地名称，不共享实例，不接受远程连接。
pub fn create() -> io::Result<(String, Pending)> {
    let stamp = SystemTime::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_nanos();
    let name = format!(r"\\.\pipe\omp-bot-{}-{stamp}", std::process::id());
    let path: Vec<_> = name.encode_utf16().chain([0]).collect();
    // 路径以零结尾。空安全属性让句柄保持不可继承。
    let handle = unsafe {
        CreateNamedPipeW(
            path.as_ptr(),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_REJECT_REMOTE_CLIENTS,
            1,
            65536,
            65536,
            0,
            null(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // 将唯一有效句柄移交给 File，离开作用域时自动关闭。
    let pipe = unsafe { File::from_raw_handle(handle) };
    Ok((name, Pending(pipe)))
}

/// 先验证子进程并读取初始代理列表。标准流保留给 TSP。
pub fn list(pending: Pending, expected: u32, child: OwnedHandle) -> io::Result<(File, Value)> {
    let Pending(mut pipe) = pending;
    let handle = pipe.as_raw_handle();
    // 引导可能在 RPC 挂接前被取消。等待客户期间保留进程退出检查，
    // 避免每次重开都留下一个永久堵在 ConnectNamedPipe 的线程。
    let mut pid = 0;
    while unsafe { GetNamedPipeClientProcessId(handle, &mut pid) } == 0 || pid == 0 {
        if unsafe { WaitForSingleObject(child.as_raw_handle(), 25) } != WAIT_TIMEOUT {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
    }
    // 管道和进程句柄均由当前调用独占。客户端可能已在监听前连上。
    if unsafe { ConnectNamedPipe(handle, null_mut()) } == 0 {
        let error = io::Error::last_os_error();
        if error.raw_os_error() != Some(ERROR_PIPE_CONNECTED as i32) {
            return Err(error);
        }
    }
    if unsafe { GetNamedPipeClientProcessId(handle, &mut pid) } == 0 {
        return Err(io::Error::last_os_error());
    }
    if pid != expected || unsafe { WaitForSingleObject(child.as_raw_handle(), 0) } != WAIT_TIMEOUT {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "拒绝非当前宿主连接",
        ));
    }
    pipe.write_all(b"{\"op\":\"list\"}\n")?;
    let mut line = String::new();
    BufReader::new(&pipe).read_line(&mut line)?;
    let reply: Value = serde_json::from_str(&line)?;
    if !reply["root"].is_string() || !reply["agents"].is_array() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "代理查询回执错误",
        ));
    }
    let proof = json!({"event":"list", "pid":pid, "root":reply["root"], "agents":reply["agents"]});
    Ok((pipe, proof))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::OpenOptions;
    use std::io::Read;
    use std::os::windows::io::AsHandle;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

    #[test]
    fn setup_exit_before_rpc_does_not_leave_a_listener() -> io::Result<()> {
        let (_name, pending) = create()?;
        let mut child = Command::new("cmd.exe")
            .args(["/d", "/c", "exit 0"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
        let id = child.id();
        let handle = child.as_handle().try_clone_to_owned()?;
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || tx.send(list(pending, id, handle)).unwrap());
        child.wait()?;
        assert_eq!(
            rx.recv_timeout(std::time::Duration::from_secs(2))
                .unwrap()
                .unwrap_err()
                .kind(),
            io::ErrorKind::BrokenPipe
        );
        Ok(())
    }

    #[test]
    fn rejects_a_client_other_than_the_live_child() -> io::Result<()> {
        let (name, server) = create()?;
        let mut child = Command::new("cmd.exe")
            .args(["/d", "/q"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()?;
        let mut client = OpenOptions::new().read(true).write(true).open(name)?;
        // 预放一条有效回执。即使误放行，也会及时失败而非一直等待读取。
        client.write_all(b"{\"root\":\"wrong\",\"agents\":[]}\n")?;
        let result = list(server, child.id(), child.as_handle().try_clone_to_owned()?);
        assert!(child.try_wait()?.is_none());
        child.wait()?;
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
        assert_eq!(client.read(&mut [0; 1])?, 0);
        Ok(())
    }
}
