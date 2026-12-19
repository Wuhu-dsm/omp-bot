//! 只查询当前桌面进程树的工作集与本机日期，不向窗口传入系统进程资料。
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use windows_sys::Win32::{
    Foundation::{FILETIME, INVALID_HANDLE_VALUE, SYSTEMTIME},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
            TH32CS_SNAPPROCESS,
        },
        ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
        SystemInformation::{GetLocalTime, GlobalMemoryStatusEx, MEMORYSTATUSEX},
        Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        Time::{SystemTimeToFileTime, TzSpecificLocalTimeToSystemTime},
    },
};

pub(crate) struct Memory {
    pub(crate) physical: u64,
    pub(crate) total: u64,
    pub(crate) rows: Vec<(u32, &'static str, u64)>,
}

pub(crate) fn memory() -> Option<Memory> {
    let mut ram = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    if unsafe { GlobalMemoryStatusEx(&mut ram) } == 0 || ram.ullTotalPhys == 0 {
        return None;
    }
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return None;
    }
    let snapshot = unsafe { OwnedHandle::from_raw_handle(snapshot) };
    let mut entry = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut family = std::collections::HashMap::<u32, Vec<_>>::new();
    let root = std::process::id();
    let mut found = unsafe { Process32FirstW(snapshot.as_raw_handle(), &mut entry) };
    while found != 0 {
        if entry.th32ProcessID != root {
            let name = entry.szExeFile.split(|c| *c == 0).next()?;
            let role = if name.iter().copied().eq("rune-window.exe".encode_utf16()) {
                "window"
            } else if name.iter().copied().eq("bun.exe".encode_utf16()) {
                "omp"
            } else {
                "helper"
            };
            family
                .entry(entry.th32ParentProcessID)
                .or_default()
                .push((entry.th32ProcessID, role));
        }
        found = unsafe { Process32NextW(snapshot.as_raw_handle(), &mut entry) };
    }
    let mut pending = vec![(root, "desktop")];
    let mut sample = Memory {
        physical: ram.ullTotalPhys,
        total: 0,
        rows: vec![],
    };
    while let Some((pid, role)) = pending.pop() {
        pending.extend(family.remove(&pid).unwrap_or_default());
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if handle.is_null() {
            return None;
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
        let mut counters = PROCESS_MEMORY_COUNTERS::default();
        if unsafe {
            K32GetProcessMemoryInfo(
                handle.as_raw_handle(),
                &mut counters,
                size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            )
        } == 0
        {
            return None;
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
    let ticks = ((file.dwHighDateTime as u64) << 32) + file.dwLowDateTime as u64;
    Some(ticks / 10_000 - 11_644_473_600_000)
}
