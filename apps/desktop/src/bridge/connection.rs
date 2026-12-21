//! 基于请求 `id` 多路复用的命名管道 RPC 客户端。
use omp_protocol::{
    ipc::{MAX_IPC_LINE_BYTES, valid_window_id},
    surface::malformed,
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs::File,
    io::{self, Read, Write},
    os::windows::io::AsRawHandle,
    ptr::null_mut,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, Sender, SyncSender},
    },
    thread,
    time::Duration,
};
use windows_sys::Win32::System::Pipes::PeekNamedPipe;

pub(crate) const RPC_TIMEOUT: Duration = Duration::from_secs(2);

type Waiters = Arc<Mutex<HashMap<u64, SyncSender<io::Result<Value>>>>>;

fn permission() -> io::Error {
    io::ErrorKind::PermissionDenied.into()
}

fn fail_all(waiters: &Waiters, kind: io::ErrorKind, msg: &str) {
    let mut map = waiters.lock().unwrap_or_else(|e| e.into_inner());
    for (_, tx) in map.drain() {
        let _ = tx.send(Err(io::Error::new(kind, msg)));
    }
}

fn dispatch_line(line: &[u8], waiters: &Waiters) -> io::Result<()> {
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    let reply: Value = serde_json::from_slice(line)?;
    let id = reply["id"].as_u64().ok_or_else(malformed)?;
    let waiter = {
        let mut map = waiters.lock().unwrap_or_else(|e| e.into_inner());
        map.remove(&id)
    };
    if let Some(tx) = waiter {
        let _ = tx.send(Ok(reply));
    }
    Ok(())
}

/// 唯一的命名管道所有者。使用 `PeekNamedPipe` 在单线程内非阻塞读写，避免同步管道死锁。
pub(crate) struct Connection {
    next_id: AtomicU64,
    ask: Sender<(u64, Vec<u8>)>,
    waiters: Waiters,
}

impl Connection {
    pub(crate) fn new(mut stream: File) -> Self {
        let (ask, outgoing) = mpsc::channel::<(u64, Vec<u8>)>();
        let waiters: Waiters = Arc::new(Mutex::new(HashMap::new()));
        let io_waiters = Arc::clone(&waiters);
        thread::spawn(move || {
            let mut rx_buf = Vec::new();
            let mut chunk = vec![0u8; 64 * 1024];
            let mut closed_channel = false;
            loop {
                let has_pending = !io_waiters
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .is_empty();
                let first = if closed_channel {
                    None
                } else if has_pending {
                    match outgoing.recv_timeout(Duration::from_millis(2)) {
                        Ok(item) => Some(item),
                        Err(RecvTimeoutError::Timeout) => None,
                        Err(RecvTimeoutError::Disconnected) => {
                            closed_channel = true;
                            None
                        }
                    }
                } else {
                    match outgoing.recv() {
                        Ok(item) => Some(item),
                        Err(_) => break,
                    }
                };
                if let Some((_id, req)) = first {
                    if let Err(err) = stream.write_all(&req).and_then(|()| stream.flush()) {
                        fail_all(&io_waiters, err.kind(), "RPC 写入失败");
                        break;
                    }
                }
                while let Ok((_id, req)) = outgoing.try_recv() {
                    if let Err(err) = stream.write_all(&req).and_then(|()| stream.flush()) {
                        fail_all(&io_waiters, err.kind(), "RPC 写入失败");
                        return;
                    }
                }
                loop {
                    let mut avail: u32 = 0;
                    let ok = unsafe {
                        PeekNamedPipe(
                            stream.as_raw_handle(),
                            null_mut(),
                            0,
                            null_mut(),
                            &mut avail,
                            null_mut(),
                        )
                    };
                    if ok == 0 {
                        let err = io::Error::last_os_error();
                        fail_all(&io_waiters, err.kind(), "RPC 管道已断开");
                        return;
                    }
                    if avail == 0 {
                        break;
                    }
                    let want = (avail as usize).min(chunk.len());
                    match stream.read(&mut chunk[..want]) {
                        Ok(0) => {
                            fail_all(&io_waiters, io::ErrorKind::UnexpectedEof, "RPC 管道提前结束");
                            return;
                        }
                        Ok(n) => {
                            if rx_buf.len().saturating_add(n) > MAX_IPC_LINE_BYTES {
                                fail_all(&io_waiters, io::ErrorKind::InvalidData, "RPC 响应超限");
                                return;
                            }
                            rx_buf.extend_from_slice(&chunk[..n]);
                        }
                        Err(err) => {
                            fail_all(&io_waiters, err.kind(), "RPC 读取失败");
                            return;
                        }
                    }
                    while let Some(pos) = rx_buf.iter().position(|&b| b == b'\n') {
                        let line = rx_buf[..pos].to_vec();
                        rx_buf.drain(..=pos);
                        if dispatch_line(&line, &io_waiters).is_err() {
                            fail_all(&io_waiters, io::ErrorKind::InvalidData, "RPC 响应无效");
                            return;
                        }
                    }
                }
                if closed_channel
                    && io_waiters
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .is_empty()
                {
                    break;
                }
            }
        });
        Self {
            next_id: AtomicU64::new(1),
            ask,
            waiters,
        }
    }

    #[cfg(test)]
    pub(crate) fn mock(
        ask: Sender<(u64, Vec<u8>)>,
        replies: Receiver<(u64, io::Result<Value>)>,
    ) -> Self {
        let waiters: Waiters = Arc::new(Mutex::new(HashMap::new()));
        let bg = Arc::clone(&waiters);
        thread::spawn(move || {
            while let Ok((id, reply)) = replies.recv() {
                let waiter = {
                    let mut map = bg.lock().unwrap_or_else(|e| e.into_inner());
                    map.remove(&id)
                };
                if let Some(tx) = waiter {
                    let _ = tx.send(reply);
                }
            }
            fail_all(&bg, io::ErrorKind::BrokenPipe, "mock closed");
        });
        Self {
            next_id: AtomicU64::new(1),
            ask,
            waiters,
        }
    }

    pub(crate) fn inspect(&mut self) -> io::Result<Value> {
        self.query_json(json!({"op":"binding"}))
    }

    pub(crate) fn grant(&mut self) -> io::Result<(Value, u64)> {
        Self::authorization(&mut self.inspect()?)
    }

    pub(crate) fn authorization(reply: &mut Value) -> io::Result<(Value, u64)> {
        let grant = reply["binding"].take();
        let rejected = reply["rejected"].as_u64().ok_or_else(malformed)?;
        if !grant.is_null()
            && (!grant["window"].as_str().is_some_and(valid_window_id)
                || !grant["host"].is_string()
                || !grant["epoch"].is_string()
                || !grant["root"].is_string()
                || !grant["approval"].is_string())
        {
            return Err(permission());
        }
        Ok((grant, rejected))
    }

    pub(crate) fn query_json(&self, mut request: Value) -> io::Result<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let obj = request.as_object_mut().ok_or_else(malformed)?;
        obj.insert("id".into(), id.into());
        let mut line = serde_json::to_vec(&request)?;
        line.push(b'\n');
        let (tx, rx) = mpsc::sync_channel(1);
        {
            let mut map = self.waiters.lock().unwrap_or_else(|e| e.into_inner());
            map.insert(id, tx);
        }
        if self.ask.send((id, line)).is_err() {
            let mut map = self.waiters.lock().unwrap_or_else(|e| e.into_inner());
            map.remove(&id);
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        match rx.recv_timeout(RPC_TIMEOUT) {
            Ok(res) => res,
            Err(RecvTimeoutError::Timeout) => {
                let mut map = self.waiters.lock().unwrap_or_else(|e| e.into_inner());
                map.remove(&id);
                Err(io::ErrorKind::TimedOut.into())
            }
            Err(RecvTimeoutError::Disconnected) => {
                let mut map = self.waiters.lock().unwrap_or_else(|e| e.into_inner());
                map.remove(&id);
                Err(io::ErrorKind::BrokenPipe.into())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rpc;
    use std::{
        fs::OpenOptions,
        io::{BufRead, BufReader},
        sync::Arc,
    };

    #[test]
    fn multiplexed_named_pipe_matches_out_of_order_ids_and_drops_stale_replies() -> io::Result<()> {
        let (name, pending) = rpc::create()?;
        let server_thread = thread::spawn(move || -> io::Result<()> {
            let mut client = OpenOptions::new().read(true).write(true).open(name)?;
            let mut reader = BufReader::new(client.try_clone()?);
            let mut line = String::new();
            // 回应 rpc::list
            reader.read_line(&mut line)?;
            client.write_all(b"{\"root\":\"r\",\"agents\":[]}\n")?;
            client.flush()?;

            // 收两个并发请求，先回第二条，再回一条不存在的旧 ID，最后回第一条。
            let mut req1 = String::new();
            let mut req2 = String::new();
            reader.read_line(&mut req1)?;
            reader.read_line(&mut req2)?;
            let v1: Value = serde_json::from_str(&req1)?;
            let v2: Value = serde_json::from_str(&req2)?;
            let id1 = v1["id"].as_u64().unwrap();
            let id2 = v2["id"].as_u64().unwrap();
            client.write_all(
                format!("{{\"id\":9999,\"tag\":\"stale\"}}\n{{\"id\":{id2},\"tag\":\"second\"}}\n{{\"id\":{id1},\"tag\":\"first\"}}\n").as_bytes(),
            )?;
            client.flush()?;
            Ok(())
        });

        let me = unsafe {
            windows_sys::Win32::System::Threading::GetCurrentProcess()
        };
        let handle = unsafe { std::os::windows::io::BorrowedHandle::borrow_raw(me) }
            .try_clone_to_owned()?;
        let (pipe, _) = rpc::list(pending, std::process::id(), handle)?;
        let conn = Arc::new(Connection::new(pipe));
        let c1 = Arc::clone(&conn);
        let c2 = Arc::clone(&conn);
        let t1 = thread::spawn(move || c1.query_json(json!({"op":"first"})));
        thread::sleep(Duration::from_millis(20));
        let t2 = thread::spawn(move || c2.query_json(json!({"op":"second"})));
        assert_eq!(t1.join().unwrap()?["tag"], "first");
        assert_eq!(t2.join().unwrap()?["tag"], "second");
        server_thread.join().unwrap()?;
        Ok(())
    }

    #[test]
    fn authorization_accepts_any_valid_window_id_and_rejects_invalid() {
        for valid in ["main", "second", "win-2"] {
            let mut reply = json!({
                "binding": {"host":"h","root":"r","epoch":"e","window":valid,"approval":""},
                "rejected": 0
            });
            assert!(Connection::authorization(&mut reply).is_ok(), "{valid}");
        }
        for invalid in ["", "main;x", "bad/win", "has space"] {
            let mut reply = json!({
                "binding": {"host":"h","root":"r","epoch":"e","window":invalid,"approval":""},
                "rejected": 0
            });
            assert_eq!(
                Connection::authorization(&mut reply).unwrap_err().kind(),
                io::ErrorKind::PermissionDenied,
                "{invalid}"
            );
        }
    }
}
