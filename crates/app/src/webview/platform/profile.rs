//! Snapshot only this isolated environment's processes on the COM thread.
//! Native wait handles stay valid across PID reuse and need no message pump.
use super::*;
use std::{
    fs,
    io::ErrorKind,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::Path,
    time::Instant,
};

#[link(name = "kernel32")]
unsafe extern "system" {
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> P;
    fn WaitForSingleObject(handle: P, timeout_ms: u32) -> u32;
}

impl Host {
    pub(in crate::webview) fn into_cleanup(self) -> impl FnOnce() + Send + 'static {
        let handles = self.state.env.get().and_then(|env| process_handles(env).ok()).unwrap_or_default();
        let directory = self.directory;
        // State and its apartment drop here on the UI thread. No COM value
        // may be held by this closure, including the environment itself.
        move || {
            let deadline = Instant::now() + Duration::from_secs(4);
            for handle in handles {
                let ms = deadline.saturating_duration_since(Instant::now()).as_millis() as u32;
                if ms == 0 {
                    break;
                }
                // A process may already be gone. Only wait, never signal or terminate.
                unsafe { WaitForSingleObject(handle.as_raw_handle(), ms) };
            }
            let mut missing = 0;
            for _ in 0..120 {
                if reclaimed(&directory, &mut missing) {
                    return;
                }
                thread::sleep(Duration::from_millis(50));
            }
            eprintln!("临时预览目录仍被系统占用");
        }
    }
}

// ABI checked against WebView2.h 1.0.2849.39. Environment8.GetProcessInfos[18]
// returns a snapshot with Count[3], GetValueAtIndex[4] and ProcessId[3].
fn process_handles(env: &Com) -> Result<Vec<OwnedHandle>> {
    const SYNCHRONIZE: u32 = 0x0010_0000;
    let list = env.query(&abi::ENVIRONMENT8)?.get(18)?;
    let mut count = 0u32;
    check(unsafe { slot::<unsafe extern "system" fn(P, &mut u32) -> Hr>(list.0, 3)(list.0, &mut count) })?;
    let get = unsafe { slot::<unsafe extern "system" fn(P, u32, &mut P) -> Hr>(list.0, 4) };
    let mut handles = Vec::new();
    for i in 0..count {
        let mut ptr = null_mut();
        if unsafe { get(list.0, i, &mut ptr) } < 0 {
            continue;
        }
        let Ok(info) = Com::owned(ptr) else { continue };
        let mut pid = 0i32;
        let id = unsafe { slot::<unsafe extern "system" fn(P, &mut i32) -> Hr>(info.0, 3) };
        if unsafe { id(info.0, &mut pid) } < 0 || pid <= 0 {
            continue;
        }
        let handle = unsafe { OpenProcess(SYNCHRONIZE, 0, pid as u32) };
        if !handle.is_null() {
            // OpenProcess returns a new, non-inheritable handle owned by the caller.
            handles.push(unsafe { OwnedHandle::from_raw_handle(handle) });
        }
    }
    Ok(handles)
}

// Controller.Close can complete before the last write, and a disappearing
// child can make remove_dir_all report NotFound while the root still exists.
// Also cover early close before a browser process snapshot is available.
fn reclaimed(dir: &Path, missing: &mut u8) -> bool {
    if matches!(fs::symlink_metadata(dir), Err(e) if e.kind() == ErrorKind::NotFound) {
        *missing += 1;
        return *missing >= 10;
    }
    *missing = 0;
    let _ = fs::remove_dir_all(dir);
    false
}

#[test]
fn m2_webview_profile_reclaimed_after_late_write() {
    let dir = std::env::temp_dir().join(format!("omp-preview-test-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let mut missing = 0;
    let first = reclaimed(&dir, &mut missing);
    assert!(!dir.exists());
    // A final browser write can recreate the profile after a successful delete.
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("Preferences"), b"test").unwrap();
    let done = !first && (0..24).any(|_| reclaimed(&dir, &mut missing));
    let leaked = dir.exists();
    if leaked {
        fs::remove_dir_all(&dir).unwrap();
    }
    assert!(done && !leaked, "profile cleanup finished before the last browser write");
}
