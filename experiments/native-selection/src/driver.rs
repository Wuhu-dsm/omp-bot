//! 仅实验进程可转发指定的继承管道，须先由产品的 RPC 代码核验子进程。
use crate::rpc;
use serde_json::Value;
use std::{
    env,
    fs::File,
    io::{self, BufRead, BufReader, Write},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::null,
    thread,
};
use windows_sys::Win32::{
    Foundation::{GetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT, SetHandleInformation},
    Storage::FileSystem::{FILE_TYPE_PIPE, GetFileType},
    System::{IO::CancelIoEx, Pipes::DisconnectNamedPipe},
};

pub struct Pending {
    server: rpc::Pending,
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
    let (name, server) = rpc::create()?;
    Ok((name, Pending { server, driver }))
}

pub fn list(pending: Pending, expected: u32, child: OwnedHandle) -> io::Result<(File, Value)> {
    let Pending { server, driver } = pending;
    let (pipe, proof) = rpc::list(server, expected, child)?;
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
