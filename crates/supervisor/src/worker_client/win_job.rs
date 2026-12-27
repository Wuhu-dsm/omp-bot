use libloading::{Library, Symbol};
use std::ffi::c_void;
use std::ptr;

#[repr(C)]
#[derive(Default)]
struct JobExtendedLimit {
    per_proc_time: i64,
    per_job_time: i64,
    limit_flags: u32,
    min_ws: usize,
    max_ws: usize,
    active_proc_limit: u32,
    affinity: usize,
    priority_class: u32,
    scheduling_class: u32,
    io_counters: [u64; 6],
    proc_mem: usize,
    job_mem: usize,
    peak_proc_mem: usize,
    peak_job_mem: usize,
}
type CreateJobFn = unsafe extern "system" fn(*const c_void, *const u16) -> *mut c_void;
type SetInfoFn = unsafe extern "system" fn(*mut c_void, u32, *const c_void, u32) -> i32;
type AssignFn = unsafe extern "system" fn(*mut c_void, *mut c_void) -> i32;
type CloseFn = unsafe extern "system" fn(*mut c_void) -> i32;

pub(crate) struct JobObject {
    _lib: Library,
    handle: *mut c_void,
    assign_fn: AssignFn,
    close_fn: CloseFn,
}
unsafe impl Send for JobObject {}
unsafe impl Sync for JobObject {}

impl JobObject {
    pub(crate) fn new_kill_on_close() -> Result<Self, String> {
        unsafe {
            let lib = Library::new("kernel32.dll").map_err(|e| e.to_string())?;
            let (create, set_info, assign_fn, close_fn) = {
                let create: Symbol<CreateJobFn> = lib.get(b"CreateJobObjectW\0").map_err(|e| e.to_string())?;
                let set_info: Symbol<SetInfoFn> =
                    lib.get(b"SetInformationJobObject\0").map_err(|e| e.to_string())?;
                let assign: Symbol<AssignFn> =
                    lib.get(b"AssignProcessToJobObject\0").map_err(|e| e.to_string())?;
                let close: Symbol<CloseFn> = lib.get(b"CloseHandle\0").map_err(|e| e.to_string())?;
                (*create, *set_info, *assign, *close)
            };
            let handle = create(ptr::null(), ptr::null());
            if handle.is_null() {
                return Err("CreateJobObjectW returned null".into());
            }
            let mut info = JobExtendedLimit::default();
            info.limit_flags = 0x2000;
            if set_info(
                handle,
                9,
                (&info as *const JobExtendedLimit).cast(),
                std::mem::size_of::<JobExtendedLimit>() as u32,
            ) == 0
            {
                close_fn(handle);
                return Err("SetInformationJobObject failed".into());
            }
            Ok(Self { _lib: lib, handle, assign_fn, close_fn })
        }
    }
    pub(crate) fn assign_process(&self, proc_handle: *mut c_void) -> Result<(), String> {
        if unsafe { (self.assign_fn)(self.handle, proc_handle) } == 0 {
            Err("AssignProcessToJobObject failed".into())
        } else {
            Ok(())
        }
    }
}
impl Drop for JobObject {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe { (self.close_fn)(self.handle) };
            self.handle = ptr::null_mut();
        }
    }
}
