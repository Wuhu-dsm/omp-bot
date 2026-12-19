//! 同一宿主的本机 RPC 管道。Windows 确认子进程身份后才开放实验驱动。

use std::env;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Write};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::ptr::{null, null_mut};
use std::thread;
use std::time::SystemTime;

use serde_json::{Value, json};
use windows_sys::Win32::{
    Foundation::{
        ERROR_PIPE_CONNECTED, GetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT,
        INVALID_HANDLE_VALUE, SetHandleInformation, WAIT_TIMEOUT,
    },
    Storage::FileSystem::{
        FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_TYPE_PIPE, GetFileType, PIPE_ACCESS_DUPLEX,
    },
    System::{
        IO::CancelIoEx,
        Pipes::{
            ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, GetNamedPipeClientProcessId,
            PIPE_REJECT_REMOTE_CLIENTS,
        },
        Threading::WaitForSingleObject,
    },
};

/// 命名管道认证前，驱动的匿名管道只能保存在此处，不能转发请求。
pub struct Pending {
    pipe: File,
    driver: Option<(File, File)>,
}

fn take_pipe(value: &str) -> io::Result<File> {
    let handle = value.parse::<usize>().map_err(io::Error::other)? as HANDLE;
    let mut flags = 0;
    // 只接管父进程明确传入的可继承管道句柄。立刻撤销继承，避免 Bun 持有读写端。
    if unsafe { GetHandleInformation(handle, &mut flags) } == 0
        || flags & HANDLE_FLAG_INHERIT == 0
        || unsafe { GetFileType(handle) } != FILE_TYPE_PIPE
    {
        return Err(io::Error::other("驱动传入的匿名管道句柄无效"));
    }
    if unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // 句柄来自驱动的继承清单，清除继承标记后重复句柄也无法再次移交。
    Ok(unsafe { File::from_raw_handle(handle) })
}

/// 启动子进程前独占名称，拒绝共享同名实例和远程连接。
pub fn create() -> io::Result<(String, Pending)> {
    let driver = if let Some(pair) = env::var_os("WIN_PROOF_RPC_IO") {
        let (input, output) = pair
            .to_str()
            .and_then(|s| s.split_once(','))
            .ok_or_else(|| io::Error::other("驱动管道参数无效"))?;
        Some((take_pipe(input)?, take_pipe(output)?))
    } else {
        None
    };
    let stamp = SystemTime::UNIX_EPOCH.elapsed().unwrap().as_nanos();
    let name = format!(r"\\.\pipe\omp-proof-{}-{stamp}", std::process::id());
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
    Ok((name, Pending { pipe, driver }))
}

/// 先验证子进程并读取初始代理列表。标准流保留给 TSP。
pub fn list(pending: Pending, expected: u32, child: OwnedHandle) -> io::Result<(File, Value)> {
    let Pending { mut pipe, driver } = pending;
    let handle = pipe.as_raw_handle();
    // 管道和进程句柄均由当前调用独占。客户端可能已在监听前连上。
    if unsafe { ConnectNamedPipe(handle, null_mut()) } == 0 {
        let error = io::Error::last_os_error();
        if error.raw_os_error() != Some(ERROR_PIPE_CONNECTED as i32) {
            return Err(error);
        }
    }
    let mut pid = 0;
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
    if let Some((input, output)) = driver {
        let peer = pipe.try_clone()?;
        thread::spawn(move || {
            if let Err(error) = forward(input, output, peer) {
                eprintln!("驱动 RPC 中断，未重发请求。{error}");
            }
        });
    }
    Ok((pipe, proof))
}

// 一行请求对应一行回执。中途中断时关闭驱动端，结果未知的调用不得再次提交。
fn forward(input: File, mut output: File, peer: File) -> io::Result<()> {
    let mut input = BufReader::new(input);
    let mut peer = BufReader::new(peer);
    let mut line = String::new();
    while input.read_line(&mut line)? != 0 {
        if !line.ends_with('\n') {
            return Err(io::Error::other("驱动中断，未转发不完整请求"));
        }
        peer.get_mut().write_all(line.as_bytes())?;
        line.clear();
        peer.read_line(&mut line)?;
        if !line.ends_with('\n') {
            return Err(io::Error::other("宿主在回执完成前断开"));
        }
        output.write_all(line.as_bytes())?;
        line.clear();
    }
    Ok(())
}

/// 主驱动断开时即使转送线程仍持有副本，也要让 Bun 立即感知断连。
pub fn disconnect(pipe: File) -> io::Result<()> {
    if env::var_os("WIN_PROOF_RPC_IO").is_none() {
        // 第一步没有额外副本，释放唯一句柄即可给 Bun 发送 EOF。
        return Ok(());
    }
    // 共享同一管道对象的转送线程可能还在同步等回执。先取消未完成读取，避免断连卡死。
    unsafe { CancelIoEx(pipe.as_raw_handle(), null()) };
    if unsafe { DisconnectNamedPipe(pipe.as_raw_handle()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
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
