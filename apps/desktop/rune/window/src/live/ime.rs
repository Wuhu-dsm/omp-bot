//! 只读本窗口 GUI 线程的输入上下文。空候选位置与系统未创建 IMM 上下文分开记录。
use serde_json::{Value, json};

#[repr(C)]
#[derive(Default)]
struct Candidate {
    index: u32,
    style: u32,
    point: [i32; 2],
    area: [i32; 4],
}

#[link(name = "user32")]
unsafe extern "system" {
    fn GetFocus() -> isize;
    fn GetForegroundWindow() -> isize;
    fn GetKeyboardLayout(thread: u32) -> isize;
    fn GetDpiForWindow(hwnd: isize) -> u32;
}

#[link(name = "imm32")]
unsafe extern "system" {
    fn ImmGetContext(hwnd: isize) -> isize;
    fn ImmReleaseContext(hwnd: isize, ctx: isize) -> i32;
    fn ImmGetCandidateWindow(ctx: isize, index: u32, form: *mut Candidate) -> i32;
    fn ImmGetCompositionStringW(ctx: isize, code: u32, dst: *mut u8, len: u32) -> i32;
}

/// 不调用切换语言、设置候选位置或确认组合串的系统函数。
pub(super) fn inspect() -> Value {
    // GetFocus 仅能返回调用线程所在输入队列的焦点。取到的上下文在本函数内归还。
    unsafe {
        let hwnd = GetFocus();
        if hwnd == 0 || hwnd != GetForegroundWindow() {
            return Value::Null;
        }
        let ctx = ImmGetContext(hwnd);
        if ctx == 0 {
            return Value::Null;
        }
        let windows:Vec<_>=(0..4).filter_map(|index|{
            let mut candidate=Candidate::default();
            (ImmGetCandidateWindow(ctx,index,&mut candidate)!=0).then(||json!({
                "index":index,"style":candidate.style,"point":candidate.point,"area":candidate.area}))
        }).collect();
        let bytes = ImmGetCompositionStringW(ctx, 8, std::ptr::null_mut(), 0);
        ImmReleaseContext(hwnd, ctx);
        json!({"hwnd":hwnd,"language":GetKeyboardLayout(0)&65535,"dpi":GetDpiForWindow(hwnd),
             "preedit_bytes":bytes,"candidate":windows})
    }
}
