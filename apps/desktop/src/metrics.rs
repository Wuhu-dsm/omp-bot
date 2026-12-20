//! 只查询当前桌面进程树的工作集与本机日期，不向窗口传入系统进程资料。
use std::{
    collections::HashMap,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
};
use windows_sys::Win32::{
    Foundation::{FILETIME, INVALID_HANDLE_VALUE, SYSTEMTIME},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
            TH32CS_SNAPPROCESS,
        },
        ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
        SystemInformation::{
            GetLocalTime, GetSystemTimePreciseAsFileTime, GlobalMemoryStatusEx, MEMORYSTATUSEX,
        },
        Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        Time::{SystemTimeToFileTime, TzSpecificLocalTimeToSystemTime},
    },
};

pub(crate) struct Memory {
    pub(crate) physical: u64,
    pub(crate) total: u64,
    pub(crate) rows: Vec<(u32, &'static str, u64)>,
}

fn ticks(time: FILETIME) -> u64 {
    (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
}

fn now() -> u64 {
    let mut clock = FILETIME::default();
    unsafe { GetSystemTimePreciseAsFileTime(&mut clock) };
    ticks(clock)
}

fn created(process: &OwnedHandle) -> Option<u64> {
    let [mut start, mut exit, mut system, mut user] = [FILETIME::default(); 4];
    let ok = unsafe {
        GetProcessTimes(
            process.as_raw_handle(),
            &mut start,
            &mut exit,
            &mut system,
            &mut user,
        )
    };
    (ok != 0).then(|| ticks(start))
}

fn child_role(name: &[u16]) -> &'static str {
    if name.iter().copied().eq("rune-window.exe".encode_utf16()) {
        "window"
    } else if name.iter().copied().eq("omp.exe".encode_utf16()) {
        "omp"
    } else {
        "helper"
    }
}

pub(crate) fn memory() -> Option<Memory> {
    let mut ram = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    if unsafe { GlobalMemoryStatusEx(&mut ram) } == 0 || ram.ullTotalPhys == 0 {
        return None;
    }
    let cutoff = now();
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return None;
    }
    let snapshot = unsafe { OwnedHandle::from_raw_handle(snapshot) };
    let mut entry = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut family = HashMap::<u32, Vec<_>>::new();
    let root = std::process::id();
    let mut found = unsafe { Process32FirstW(snapshot.as_raw_handle(), &mut entry) };
    while found != 0 {
        if entry.th32ProcessID != root {
            let name = entry.szExeFile.split(|c| *c == 0).next()?;
            let role = child_role(name);
            family
                .entry(entry.th32ParentProcessID)
                .or_default()
                .push((entry.th32ProcessID, role));
        }
        found = unsafe { Process32NextW(snapshot.as_raw_handle(), &mut entry) };
    }
    working_set(root, ram.ullTotalPhys, cutoff, family)
}

fn working_set(
    root: u32,
    physical: u64,
    cutoff: u64,
    mut family: HashMap<u32, Vec<(u32, &'static str)>>,
) -> Option<Memory> {
    let mut pending = vec![(root, "desktop", 0)];
    let mut sample = Memory {
        physical,
        total: 0,
        rows: vec![],
    };
    while let Some((pid, role, parent_start)) = pending.pop() {
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if handle.is_null() {
            if pid == root {
                return None;
            }
            continue;
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
        // PPID 可能属于更早已退出的同号进程。验证同一句柄再读工作集并继续向下遍历。
        let Some(start) = created(&handle) else {
            if pid == root {
                return None;
            }
            continue;
        };
        if start < parent_start || start > cutoff {
            if pid == root {
                return None;
            }
            continue;
        }
        if let Some(children) = family.remove(&pid) {
            pending.extend(
                children
                    .into_iter()
                    .map(|(child, name)| (child, name, start)),
            );
        }
        let mut counters = PROCESS_MEMORY_COUNTERS::default();
        if unsafe {
            K32GetProcessMemoryInfo(
                handle.as_raw_handle(),
                &mut counters,
                size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            )
        } == 0
        {
            if pid == root {
                return None;
            }
            continue;
        }
        let bytes = counters.WorkingSetSize as u64;
        sample.total = sample.total.checked_add(bytes)?;
        sample.rows.push((pid, role, bytes));
    }
    Some(sample)
}

pub(crate) fn midnight_ms() -> Option<u64> {
    let mut local = SYSTEMTIME::default();
    unsafe { GetLocalTime(&mut local) };
    local.wHour = 0;
    local.wMinute = 0;
    local.wSecond = 0;
    local.wMilliseconds = 0;
    let mut utc = SYSTEMTIME::default();
    let mut file = FILETIME::default();
    if unsafe { TzSpecificLocalTimeToSystemTime(std::ptr::null(), &local, &mut utc) } == 0
        || unsafe { SystemTimeToFileTime(&utc, &mut file) } == 0
    {
        return None;
    }
    Some(ticks(file) / 10_000 - 11_644_473_600_000)
}

#[cfg(test)]
#[test]
fn memory_skips_prior_and_reused_processes_before_descending() -> std::io::Result<()> {
    use std::{
        os::windows::process::CommandExt,
        process::{Command, Stdio},
    };
    use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
    let spawn = || {
        Command::new("cmd.exe")
            .args(["/d", "/q"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
    };
    let old = std::process::id();
    let mut root = spawn()?;
    let mut valid = spawn()?;
    let cutoff = now();
    let mut late = spawn()?;
    // 0 不能打开。若遍历进入错误分支，整轮采样就会失败。
    let family = HashMap::from([
        (
            root.id(),
            vec![
                (old, "prior"),
                (valid.id(), "window"),
                (late.id(), "reused"),
            ],
        ),
        (old, vec![(0, "not ours")]),
        (late.id(), vec![(0, "not ours")]),
    ]);
    let sample = working_set(root.id(), 1, cutoff, family);
    late.wait()?;
    valid.wait()?;
    root.wait()?;
    let rows = sample.unwrap().rows;
    assert_eq!(
        rows.iter().map(|r| r.0).collect::<Vec<_>>(),
        [root.id(), valid.id()]
    );
    Ok(())
}

#[cfg(test)]
#[test]
fn memory_classifies_omp_exe() {
    let to_utf16 = |s: &str| s.encode_utf16().collect::<Vec<_>>();
    assert_eq!(child_role(&to_utf16("omp.exe")), "omp");
    assert_eq!(child_role(&to_utf16("bun.exe")), "helper");
    assert_eq!(child_role(&to_utf16("rune-window.exe")), "window");
}

#[cfg(test)]
#[test]
fn memory_skips_unopenable_direct_child() {
    let root = std::process::id();
    let family = HashMap::from([(root, vec![(0, "helper")])]);
    let sample =
        working_set(root, 1, now(), family).expect("direct exited child must not fail root sample");
    assert_eq!(sample.rows.iter().map(|r| r.0).collect::<Vec<_>>(), [root]);
    assert!(working_set(0, 1, now(), HashMap::new()).is_none());
}
