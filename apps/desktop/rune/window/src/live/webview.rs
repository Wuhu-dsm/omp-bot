//! M2.5 右侧阅读抽屉的隔离 Edge WebView2 视图。
//!
//! 仅在用户显式确认「在抽屉打开」后才动态加载系统 Edge WebView2 Runtime 并创建隔离实例。
//! 绝不向外部网页暴露宿主 IPC、凭据、主机对象或本地文件系统能力，也不引入额外 Rust crate。
//!
//! COM 接口 IID 与虚表槽位均核对自本地只读参考 `WebView2.idl` / `WebView2.h`（1.0.2849.39）。

use std::{path::PathBuf, rc::Rc};

/// 抽屉顶部栏（44）+ 分割线（1）+ 控制栏（40）+ 分割线（1）的逻辑高度。
const DRAWER_BODY_TOP: f32 = 86.0;
/// 非全宽/非窄窗时左侧留出 5 px，避免原生子窗口遮住抽屉调宽拖拽手柄。
pub(super) const RESIZE_INSET: f32 = 5.0;
/// `ICoreWebView2::NavigateToString` 文档大小上限（2 MB）。
pub(super) const MAX_HTML_UTF16_BYTES: usize = 2 * 1024 * 1024;
/// HTML 沙箱默认 CSP：允许内联脚本/样式与 data:/blob: 媒体，严禁任何联网、表单提交、子框架或 base 篡改。
const HTML_CSP_META: &str = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none';\">";

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Target {
    Url(String),
    Html { id: u64, html: Rc<str> },
}

fn find_opening_tag_end(html: &str, name: &str) -> Option<usize> {
    let bytes = html.as_bytes();
    let mut i = 0;
    while i + 1 < bytes.len() {
        if bytes[i] == b'<' {
            // Do not look for <head> past <body> or <script>.
            if name.eq_ignore_ascii_case("head") {
                for stop in [b"body".as_slice(), b"script".as_slice()] {
                    if i + stop.len() + 1 < bytes.len()
                        && bytes[i + 1..i + 1 + stop.len()].eq_ignore_ascii_case(stop)
                        && bytes
                            .get(i + 1 + stop.len())
                            .is_some_and(|b| b.is_ascii_whitespace() || matches!(b, b'>' | b'/'))
                    {
                        return None;
                    }
                }
            }
            if i + name.len() + 1 < bytes.len()
                && bytes[i + 1..i + 1 + name.len()].eq_ignore_ascii_case(name.as_bytes())
                && bytes
                    .get(i + 1 + name.len())
                    .is_some_and(|b| b.is_ascii_whitespace() || *b == b'>')
            {
                let mut quote = None;
                let mut j = i + 1 + name.len();
                while j < bytes.len() {
                    match (quote, bytes[j]) {
                        (Some(q), b) if b == q => quote = None,
                        (None, b @ (b'"' | b'\'')) => quote = Some(b),
                        (None, b'>') => return Some(j + 1),
                        _ => {}
                    }
                    j += 1;
                }
                return None;
            }
        }
        i += 1;
    }
    None
}

/// 将严格 CSP `<meta>` 注入文档首位（CSP 为最严叠加，后续标签无法放宽）。
pub(super) fn inject_html_csp(html: &str) -> Result<String, String> {
    let injected = if let Some(pos) = find_opening_tag_end(html, "head") {
        let mut out = String::with_capacity(html.len() + HTML_CSP_META.len());
        out.push_str(&html[..pos]);
        out.push_str(HTML_CSP_META);
        out.push_str(&html[pos..]);
        out
    } else if let Some(pos) = find_opening_tag_end(html, "html") {
        let mut out = String::with_capacity(html.len() + HTML_CSP_META.len() + 13);
        out.push_str(&html[..pos]);
        out.push_str("<head>");
        out.push_str(HTML_CSP_META);
        out.push_str("</head>");
        out.push_str(&html[pos..]);
        out
    } else if let Some(pos) = find_opening_tag_end(html, "!doctype") {
        let mut out = String::with_capacity(html.len() + HTML_CSP_META.len() + 13);
        out.push_str(&html[..pos]);
        out.push_str("<head>");
        out.push_str(HTML_CSP_META);
        out.push_str("</head>");
        out.push_str(&html[pos..]);
        out
    } else {
        format!("<!doctype html><html><head>{HTML_CSP_META}</head><body>{html}</body></html>")
    };
    let utf16_bytes = injected.encode_utf16().count().saturating_mul(2).saturating_add(2);
    if utf16_bytes > MAX_HTML_UTF16_BYTES {
        return Err("页面超过 2 MB，请查看源码".to_owned());
    }
    Ok(injected)
}

/// HTML 沙箱资源策略：仅放行 about:blank、blob: 及非文档型 data: 子资源，其余全部拦截。
pub(super) fn allow_sandbox_resource(uri: &str) -> bool {
    let trimmed = uri.trim();
    if trimmed.eq_ignore_ascii_case("about:blank") {
        return true;
    }
    let Some((scheme, rest)) = trimmed.split_once(':') else {
        return false;
    };
    if scheme.eq_ignore_ascii_case("blob") {
        return true;
    }
    if scheme.eq_ignore_ascii_case("data") {
        let meta = rest.split_once(',').map_or(rest, |(meta, _)| meta);
        let essence = meta.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
        return !essence.starts_with("text/html") && !essence.starts_with("application/xhtml");
    }
    false
}

/// 识别 `ICoreWebView2::NavigateToString` 触发的初始文档 URI（`about:blank` 或 `data:text/html`）。
fn is_sandbox_initial_doc_uri(uri: &str) -> bool {
    let trimmed = uri.trim();
    if trimmed.eq_ignore_ascii_case("about:blank") {
        return true;
    }
    trimmed.split_once(':').is_some_and(|(scheme, rest)| {
        scheme.eq_ignore_ascii_case("data")
            && rest
                .split_once([',', ';'])
                .map_or(rest, |(essence, _)| essence)
                .trim()
                .eq_ignore_ascii_case("text/html")
    })
}

/// HTML 沙箱资源策略（含单次初始 `NavigateToString` 文档放行）。
pub(super) fn allow_sandbox_resource_with_context(
    uri: &str,
    context: i32,
    expect_initial_doc: bool,
) -> bool {
    if context == 1 && expect_initial_doc && is_sandbox_initial_doc_uri(uri) {
        return true;
    }
    allow_sandbox_resource(uri)
}

/// HTML 沙箱导航策略：仅放行宿主 `NavigateToString` 触发的单次初始 `about:blank` 或 `data:text/html`。
pub(super) fn allow_sandbox_navigation(uri: &str, expect_initial: bool) -> bool {
    expect_initial && is_sandbox_initial_doc_uri(uri)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct LogicalRect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct PhysicalRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

/// 顶层导航与新窗策略：严格复用 `links::allowed`（`Address::parse`），仅允许公网 http/https。
pub(super) fn allow_navigation(url: &str) -> bool {
    super::links::allowed(url)
}

/// 子框架导航策略：允许空白初始框架 `about:blank`，其余仍按公网 http/https 校验。
fn allow_frame_navigation(url: &str) -> bool {
    url.eq_ignore_ascii_case("about:blank") || super::links::allowed(url)
}

/// 计算抽屉正文区在主窗口客户区内的逻辑矩形。
pub(super) fn drawer_body_rect(
    window_w: f32,
    window_h: f32,
    drawer_w: f32,
    inset_left: bool,
) -> LogicalRect {
    let window_w = if window_w.is_finite() {
        window_w.max(0.0)
    } else {
        0.0
    };
    let window_h = if window_h.is_finite() {
        window_h.max(0.0)
    } else {
        0.0
    };
    let drawer_w = if drawer_w.is_finite() {
        drawer_w.clamp(0.0, window_w)
    } else {
        0.0
    };
    let inset = if inset_left {
        RESIZE_INSET.min(drawer_w)
    } else {
        0.0
    };
    let x = (window_w - drawer_w + inset).max(0.0);
    let y = DRAWER_BODY_TOP;
    let w = (drawer_w - inset).max(0.0);
    let h = (window_h - DRAWER_BODY_TOP).max(0.0);
    LogicalRect { x, y, w, h }
}

/// 按 `GetDpiForWindow(hwnd)` 返回的 DPI 将逻辑矩形换算为 Win32 物理像素矩形。
pub(super) fn logical_to_physical(rect: LogicalRect, dpi: u32) -> PhysicalRect {
    let dpi = if dpi == 0 { 96 } else { dpi };
    let scale = f64::from(dpi) / 96.0;
    let clamp = |v: f32| {
        if v.is_finite() {
            f64::from(v.clamp(0.0, 32768.0))
        } else {
            0.0
        }
    };
    let x = clamp(rect.x);
    let y = clamp(rect.y);
    let w = clamp(rect.w);
    let h = clamp(rect.h);
    let left = (x * scale).round() as i32;
    let top = (y * scale).round() as i32;
    let right = ((x + w) * scale).round() as i32;
    let bottom = ((y + h) * scale).round() as i32;
    PhysicalRect {
        left,
        top,
        right: right.max(left),
        bottom: bottom.max(top),
    }
}

/// 为当前隔离视图生成临时目录路径，不接触用户 Edge 数据或 omp-bot `profile`。
fn ephemeral_user_data_dir() -> PathBuf {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};
    static COUNTER: AtomicU64 = AtomicU64::new(1);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    std::env::temp_dir().join(format!(
        "omp-bot-webview2-{}-{nanos:x}-{seq}",
        std::process::id()
    ))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Status {
    Idle,
    Loading(String),
    Ready(String),
    LoadingHtml,
    ReadyHtml { blocked: u32 },
    Blocked(String),
    Failed(String),
}

/// 顶层自动导航策略：仅在目标地址变化时触发导航，避免对已失败或被拦截的同一地址循环重试。
pub(super) fn should_navigate(target_url: Option<&str>, url: &str) -> bool {
    target_url != Some(url)
}

/// 视图可见性策略：窗口、页签与弹窗条件满足且当前未处于拦截/失败状态时才显示原生子窗口。
pub(super) fn should_show_webview(show: bool, status: &Status) -> bool {
    show && !matches!(status, Status::Blocked(_) | Status::Failed(_))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum NewWindowAction {
    Navigate(String),
    Block(String),
}

/// 新窗请求策略：仅放行由用户手势触发且通过公网 http/https 校验的导航，其余一律拦截。
pub(super) fn new_window_action(user_initiated: bool, uri: &str) -> NewWindowAction {
    if user_initiated && allow_navigation(uri) {
        NewWindowAction::Navigate(uri.to_owned())
    } else {
        NewWindowAction::Block(uri.to_owned())
    }
}

#[cfg(windows)]
mod win {
    use super::{
        NewWindowAction, PhysicalRect, Status, Target, allow_frame_navigation, allow_navigation,
        allow_sandbox_navigation, allow_sandbox_resource_with_context, ephemeral_user_data_dir,
        inject_html_csp, is_sandbox_initial_doc_uri, new_window_action, should_navigate,
        should_show_webview,
    };
    use std::{
        cell::RefCell,
        ffi::c_void,
        path::{Path, PathBuf},
        ptr::{null, null_mut},
        rc::{Rc, Weak},
        sync::{
            OnceLock,
            atomic::{AtomicU32, Ordering},
        },
        time::Duration,
    };

    const S_OK: i32 = 0;
    const S_FALSE: i32 = 1;
    const E_NOINTERFACE: i32 = 0x8000_4002_u32 as i32;
    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const COREWEBVIEW2_PERMISSION_STATE_DENY: i32 = 2;
    const HKEY_CURRENT_USER: isize = 0x8000_0001_u32 as i32 as isize;
    const HKEY_LOCAL_MACHINE: isize = 0x8000_0002_u32 as i32 as isize;
    const KEY_READ: u32 = 0x20019;
    const RRF_RT_REG_SZ: u32 = 0x0000_0002;
    const ERROR_SUCCESS: i32 = 0;

    const WEBVIEW2_CLIENT_SUBKEYS: &[(isize, &str)] = &[
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        ),
        (
            HKEY_CURRENT_USER,
            r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        ),
        (
            HKEY_CURRENT_USER,
            r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        ),
    ];

    #[repr(C)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct WinRect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CoreWebView2Color {
        a: u8,
        r: u8,
        g: u8,
        b: u8,
    }

    // 下列 IID 全部由 WebView2.idl 提取并经 uuid.bytes_le 核对。
    const IID_IUNKNOWN: Guid = Guid {
        data1: 0x00000000,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    const IID_CONTROLLER2: Guid = Guid {
        data1: 0xc979903e,
        data2: 0xd4ca,
        data3: 0x4228,
        data4: [0x92, 0xeb, 0x47, 0xee, 0x3f, 0xa9, 0x6e, 0xab],
    };
    const IID_ENV_COMPLETED_HANDLER: Guid = Guid {
        data1: 0x4e8a3389,
        data2: 0xc9d8,
        data3: 0x4bd2,
        data4: [0xb6, 0xb5, 0x12, 0x4f, 0xee, 0x6c, 0xc1, 0x4d],
    };
    const IID_CTRL_COMPLETED_HANDLER: Guid = Guid {
        data1: 0x6c4819f3,
        data2: 0xc9b7,
        data3: 0x4260,
        data4: [0x81, 0x27, 0xc9, 0xf5, 0xbd, 0xe7, 0xf6, 0x8c],
    };
    const IID_SETTINGS4: Guid = Guid {
        data1: 0xcb56846c,
        data2: 0x4168,
        data3: 0x4d53,
        data4: [0xb0, 0x4f, 0x03, 0xb6, 0xd6, 0x79, 0x6f, 0xf2],
    };
    const IID_WEBVIEW2_4: Guid = Guid {
        data1: 0x20d02d59,
        data2: 0x6df2,
        data3: 0x42dc,
        data4: [0xbd, 0x06, 0xf9, 0x8a, 0x69, 0x4b, 0x13, 0x02],
    };
    const IID_NAV_STARTING_HANDLER: Guid = Guid {
        data1: 0x9adbe429,
        data2: 0xf36d,
        data3: 0x432b,
        data4: [0x9d, 0xdc, 0xf8, 0x88, 0x1f, 0xbd, 0x76, 0xe3],
    };
    const IID_NAV_COMPLETED_HANDLER: Guid = Guid {
        data1: 0xd33a35bf,
        data2: 0x1c49,
        data3: 0x4f98,
        data4: [0x93, 0xab, 0x00, 0x6e, 0x05, 0x33, 0xfe, 0x1c],
    };
    const IID_NEW_WINDOW_HANDLER: Guid = Guid {
        data1: 0xd4c185fe,
        data2: 0xc81c,
        data3: 0x4989,
        data4: [0x97, 0xaf, 0x2d, 0x3f, 0xa7, 0xab, 0x56, 0x51],
    };
    const IID_PERMISSION_HANDLER: Guid = Guid {
        data1: 0x15e1c6a3,
        data2: 0xc72a,
        data3: 0x4df3,
        data4: [0x91, 0xd7, 0xd0, 0x97, 0xfb, 0xec, 0x6b, 0xfd],
    };
    const IID_DOWNLOAD_STARTING_HANDLER: Guid = Guid {
        data1: 0xefedc989,
        data2: 0xc396,
        data3: 0x41ca,
        data4: [0x83, 0xf7, 0x07, 0xf8, 0x45, 0xa5, 0x57, 0x24],
    };
    const IID_WEB_RESOURCE_REQUESTED_HANDLER: Guid = Guid {
        data1: 0xab00b74c,
        data2: 0x15f1,
        data3: 0x4646,
        data4: [0x80, 0xe8, 0xe7, 0x63, 0x41, 0xd2, 0x5d, 0x71],
    };
    const COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL: i32 = 0;
    const COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT: i32 = 1;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryW(file: *const u16) -> *mut c_void;
        fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetDpiForWindow(hwnd: isize) -> u32;
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegOpenKeyExW(
            hkey: isize,
            sub_key: *const u16,
            options: u32,
            desired: u32,
            result: *mut isize,
        ) -> i32;
        fn RegGetValueW(
            hkey: isize,
            sub_key: *const u16,
            value: *const u16,
            flags: u32,
            ty: *mut u32,
            data: *mut c_void,
            pcb_data: *mut u32,
        ) -> i32;
        fn RegCloseKey(hkey: isize) -> i32;
    }

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(reserved: *mut c_void, co_init: u32) -> i32;
        fn CoUninitialize();
        fn CoTaskMemFree(pv: *mut c_void);
    }

    type CreateEnvFn = unsafe extern "system" fn(
        check_running_instance_only: bool,
        runtime_type: i32,
        user_data_folder: *const u16,
        environment_options: *mut c_void,
        handler: *mut c_void,
    ) -> i32;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }

    unsafe fn take_cotask_string(ptr: *mut u16) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut len = 0usize;
        while unsafe { *ptr.add(len) } != 0 {
            len += 1;
        }
        let text = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(ptr, len) });
        unsafe { CoTaskMemFree(ptr as *mut c_void) };
        text
    }

    fn vtable(ptr: *mut c_void) -> *const *const c_void {
        unsafe { *(ptr as *const *const *const c_void) }
    }

    unsafe fn slot<T: Copy>(ptr: *mut c_void, index: usize) -> T {
        unsafe {
            let entry = *vtable(ptr).add(index);
            std::mem::transmute_copy::<*const c_void, T>(&entry)
        }
    }

    /// 极简 COM 引用计数包装。`from_owned` 接管已有引用，`from_borrowed` 会先 `AddRef`。
    struct ComPtr(*mut c_void);

    impl ComPtr {
        fn null() -> Self {
            Self(null_mut())
        }

        fn is_null(&self) -> bool {
            self.0.is_null()
        }

        fn as_raw(&self) -> *mut c_void {
            self.0
        }

        fn from_owned(ptr: *mut c_void) -> Self {
            Self(ptr)
        }

        unsafe fn from_borrowed(ptr: *mut c_void) -> Self {
            if !ptr.is_null() {
                let add_ref: unsafe extern "system" fn(*mut c_void) -> u32 = unsafe { slot(ptr, 1) };
                unsafe { add_ref(ptr) };
            }
            Self(ptr)
        }

        unsafe fn query_interface(&self, iid: &Guid) -> Option<Self> {
            if self.0.is_null() {
                return None;
            }
            let qi: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32 =
                unsafe { slot(self.0, 0) };
            let mut out = null_mut();
            if unsafe { qi(self.0, iid, &mut out) } >= 0 && !out.is_null() {
                Some(Self::from_owned(out))
            } else {
                None
            }
        }
    }

    impl Drop for ComPtr {
        fn drop(&mut self) {
            if !self.0.is_null() {
                let release: unsafe extern "system" fn(*mut c_void) -> u32 =
                    unsafe { slot(self.0, 2) };
                unsafe { release(self.0) };
                self.0 = null_mut();
            }
        }
    }

    fn reg_read_string(hkey: isize, value_name: &str) -> Option<String> {
        let name = wide(value_name);
        let mut bytes: u32 = 0;
        let rc = unsafe {
            RegGetValueW(
                hkey,
                null(),
                name.as_ptr(),
                RRF_RT_REG_SZ,
                null_mut(),
                null_mut(),
                &mut bytes,
            )
        };
        if rc != ERROR_SUCCESS || bytes < 2 {
            return None;
        }
        let mut buf = vec![0u16; (bytes as usize).div_ceil(2)];
        let rc = unsafe {
            RegGetValueW(
                hkey,
                null(),
                name.as_ptr(),
                RRF_RT_REG_SZ,
                null_mut(),
                buf.as_mut_ptr() as *mut c_void,
                &mut bytes,
            )
        };
        if rc != ERROR_SUCCESS {
            return None;
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..len]))
    }

    fn discover_dll() -> Option<PathBuf> {
        for &(hive, subkey) in WEBVIEW2_CLIENT_SUBKEYS {
            let sub = wide(subkey);
            let mut key: isize = 0;
            if unsafe { RegOpenKeyExW(hive, sub.as_ptr(), 0, KEY_READ, &mut key) } != ERROR_SUCCESS {
                continue;
            }
            let location = reg_read_string(key, "location");
            let version = reg_read_string(key, "pv");
            unsafe { RegCloseKey(key) };
            if let (Some(loc), Some(ver)) = (location, version) {
                let candidate = Path::new(&loc)
                    .join(&ver)
                    .join("EBWebView")
                    .join("x64")
                    .join("EmbeddedBrowserWebView.dll");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }

    /// 进程内缓存一次 `CreateWebViewEnvironmentWithOptionsInternal` 函数指针，不主动卸载 COM DLL 以免退出前异步回调崩溃。
    fn load_create_env() -> Result<CreateEnvFn, String> {
        static FN: OnceLock<Result<usize, String>> = OnceLock::new();
        let entry = FN.get_or_init(|| {
            let path = discover_dll().ok_or_else(|| {
                "未检测到 Microsoft Edge WebView2 运行时，可在系统浏览器打开。".to_owned()
            })?;
            let path_w = wide(&path.to_string_lossy());
            let module = unsafe { LoadLibraryW(path_w.as_ptr()) };
            if module.is_null() {
                return Err("无法加载 WebView2 运行时组件，可在系统浏览器打开。".to_owned());
            }
            let proc = unsafe {
                GetProcAddress(module, b"CreateWebViewEnvironmentWithOptionsInternal\0".as_ptr())
            };
            if proc.is_null() {
                return Err("WebView2 运行时版本不受支持，可在系统浏览器打开。".to_owned());
            }
            Ok(proc as usize)
        });
        entry
            .as_ref()
            .map(|&addr| unsafe { std::mem::transmute::<usize, CreateEnvFn>(addr) })
            .map_err(Clone::clone)
    }

    #[derive(Default)]
    struct Tokens {
        nav_starting: i64,
        frame_nav_starting: i64,
        nav_completed: i64,
        new_window: i64,
        permission: i64,
        download: i64,
        web_resource: i64,
        web_resource_filter: bool,
    }

    struct Shared {
        alive: bool,
        owner_hwnd: usize,
        sandbox_html: bool,
        expect_sandbox_nav: bool,
        expect_sandbox_resource: bool,
        bg_color: [u8; 3],
        blocked_requests: u32,
        target: Option<Target>,
        target_url: Option<String>,
        current_url: Option<String>,
        pending_navigate: Option<String>,
        pending_bounds: Option<PhysicalRect>,
        applied_bounds: Option<PhysicalRect>,
        visible: bool,
        blocked_nav_id: Option<u64>,
        status: Status,
        dirty: bool,
        env: ComPtr,
        controller: ComPtr,
        controller2: ComPtr,
        webview: ComPtr,
        webview4: ComPtr,
        tokens: Tokens,
    }

    impl Default for Shared {
        fn default() -> Self {
            Self {
                alive: true,
                owner_hwnd: 0,
                sandbox_html: false,
                expect_sandbox_nav: false,
                expect_sandbox_resource: false,
                bg_color: [0xfb, 0xf2, 0xe6],
                blocked_requests: 0,
                target: None,
                target_url: None,
                current_url: None,
                pending_navigate: None,
                pending_bounds: None,
                applied_bounds: None,
                visible: false,
                blocked_nav_id: None,
                status: Status::Idle,
                dirty: false,
                env: ComPtr::null(),
                controller: ComPtr::null(),
                controller2: ComPtr::null(),
                webview: ComPtr::null(),
                webview4: ComPtr::null(),
                tokens: Tokens::default(),
            }
        }
    }

    // 所有 COM 回调对象都使用 Weak<RefCell<Shared>>，避免与 Shared 持有 controller/webview 产生引用环。
    type HandlerData = Weak<RefCell<Shared>>;

    #[repr(C)]
    struct ComVtbl {
        query_interface:
            unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        invoke: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut c_void) -> i32,
    }

    #[repr(C)]
    struct ComHandler {
        vtbl: *const ComVtbl,
        refs: AtomicU32,
        iid: Guid,
        data: HandlerData,
    }

    #[repr(C)]
    struct HrComVtbl {
        query_interface:
            unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        invoke: unsafe extern "system" fn(*mut c_void, i32, *mut c_void) -> i32,
    }

    #[repr(C)]
    struct HrComHandler {
        vtbl: *const HrComVtbl,
        refs: AtomicU32,
        iid: Guid,
        data: HandlerData,
    }

    macro_rules! iunknown_impl {
        ($ty:ty, $qi:ident, $add:ident, $rel:ident) => {
            unsafe extern "system" fn $qi(
                this: *mut c_void,
                riid: *const Guid,
                ppv: *mut *mut c_void,
            ) -> i32 {
                if ppv.is_null() {
                    return E_NOINTERFACE;
                }
                if riid.is_null() {
                    unsafe { *ppv = null_mut() };
                    return E_NOINTERFACE;
                }
                let obj = unsafe { &*(this as *const $ty) };
                let wanted = unsafe { *riid };
                if wanted == IID_IUNKNOWN || wanted == obj.iid {
                    unsafe { *ppv = this };
                    unsafe { $add(this) };
                    S_OK
                } else {
                    unsafe { *ppv = null_mut() };
                    E_NOINTERFACE
                }
            }

            unsafe extern "system" fn $add(this: *mut c_void) -> u32 {
                let obj = unsafe { &*(this as *const $ty) };
                obj.refs.fetch_add(1, Ordering::AcqRel) + 1
            }

            unsafe extern "system" fn $rel(this: *mut c_void) -> u32 {
                let obj = unsafe { &*(this as *const $ty) };
                let prev = obj.refs.fetch_sub(1, Ordering::AcqRel);
                if prev == 1 {
                    unsafe { drop(Box::from_raw(this as *mut $ty)) };
                }
                prev - 1
            }
        };
    }

    iunknown_impl!(ComHandler, ev_qi, ev_add_ref, ev_release);
    iunknown_impl!(HrComHandler, hr_qi, hr_add_ref, hr_release);

    fn make_hr_handler(
        vtbl: &'static HrComVtbl,
        iid: Guid,
        shared: &Rc<RefCell<Shared>>,
    ) -> ComPtr {
        ComPtr::from_owned(Box::into_raw(Box::new(HrComHandler {
            vtbl,
            refs: AtomicU32::new(1),
            iid,
            data: Rc::downgrade(shared),
        })) as *mut c_void)
    }

    fn make_ev_handler(
        vtbl: &'static ComVtbl,
        iid: Guid,
        shared: &Rc<RefCell<Shared>>,
    ) -> ComPtr {
        ComPtr::from_owned(Box::into_raw(Box::new(ComHandler {
            vtbl,
            refs: AtomicU32::new(1),
            iid,
            data: Rc::downgrade(shared),
        })) as *mut c_void)
    }

    static ENV_COMPLETED_VTBL: HrComVtbl = HrComVtbl {
        query_interface: hr_qi,
        add_ref: hr_add_ref,
        release: hr_release,
        invoke: on_env_created,
    };

    static CTRL_COMPLETED_VTBL: HrComVtbl = HrComVtbl {
        query_interface: hr_qi,
        add_ref: hr_add_ref,
        release: hr_release,
        invoke: on_ctrl_created,
    };

    static NAV_STARTING_VTBL: ComVtbl = ComVtbl {
        query_interface: ev_qi,
        add_ref: ev_add_ref,
        release: ev_release,
        invoke: on_nav_starting,
    };

    static FRAME_NAV_STARTING_VTBL: ComVtbl = ComVtbl {
        query_interface: ev_qi,
        add_ref: ev_add_ref,
        release: ev_release,
        invoke: on_frame_nav_starting,
    };

    static NAV_COMPLETED_VTBL: ComVtbl = ComVtbl {
        query_interface: ev_qi,
        add_ref: ev_add_ref,
        release: ev_release,
        invoke: on_nav_completed,
    };

    static NEW_WINDOW_VTBL: ComVtbl = ComVtbl {
        query_interface: ev_qi,
        add_ref: ev_add_ref,
        release: ev_release,
        invoke: on_new_window_requested,
    };

    static PERMISSION_VTBL: ComVtbl = ComVtbl {
        query_interface: ev_qi,
        add_ref: ev_add_ref,
        release: ev_release,
        invoke: on_permission_requested,
    };

    static DOWNLOAD_STARTING_VTBL: ComVtbl = ComVtbl {
        query_interface: ev_qi,
        add_ref: ev_add_ref,
        release: ev_release,
        invoke: on_download_starting,
    };

    static WEB_RESOURCE_VTBL: ComVtbl = ComVtbl {
        query_interface: ev_qi,
        add_ref: ev_add_ref,
        release: ev_release,
        invoke: on_web_resource_requested,
    };

    unsafe extern "system" fn on_env_created(
        this: *mut c_void,
        hr: i32,
        env_raw: *mut c_void,
    ) -> i32 {
        let obj = unsafe { &*(this as *const HrComHandler) };
        let Some(shared) = obj.data.upgrade() else {
            return S_OK;
        };
        let (owner_hwnd, env_ptr) = {
            let mut st = shared.borrow_mut();
            if !st.alive {
                return S_OK;
            }
            if hr < 0 || env_raw.is_null() {
                st.status = Status::Failed("未能启动网页视图运行时，可在系统浏览器打开。".to_owned());
                st.dirty = true;
                return S_OK;
            }
            st.env = unsafe { ComPtr::from_borrowed(env_raw) };
            (st.owner_hwnd, st.env.as_raw())
        };
        let handler = make_hr_handler(&CTRL_COMPLETED_VTBL, IID_CTRL_COMPLETED_HANDLER, &shared);
        // ICoreWebView2Environment::CreateCoreWebView2Controller = slot [3]
        let create_ctrl: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut c_void) -> i32 =
            unsafe { slot(env_ptr, 3) };
        let call_hr = unsafe { create_ctrl(env_ptr, owner_hwnd as *mut c_void, handler.as_raw()) };
        if call_hr < 0 {
            let mut st = shared.borrow_mut();
            st.status = Status::Failed("未能创建网页视图窗口，可在系统浏览器打开。".to_owned());
            st.dirty = true;
        }
        S_OK
    }

    unsafe extern "system" fn on_ctrl_created(
        this: *mut c_void,
        hr: i32,
        ctrl_raw: *mut c_void,
    ) -> i32 {
        let obj = unsafe { &*(this as *const HrComHandler) };
        let Some(shared) = obj.data.upgrade() else {
            if !ctrl_raw.is_null() {
                // ICoreWebView2Controller::Close = slot [24]
                let close: unsafe extern "system" fn(*mut c_void) -> i32 =
                    unsafe { slot(ctrl_raw, 24) };
                unsafe { close(ctrl_raw) };
            }
            return S_OK;
        };
        if !shared.borrow().alive {
            if !ctrl_raw.is_null() {
                let close: unsafe extern "system" fn(*mut c_void) -> i32 =
                    unsafe { slot(ctrl_raw, 24) };
                unsafe { close(ctrl_raw) };
            }
            return S_OK;
        }
        if hr < 0 || ctrl_raw.is_null() {
            let mut st = shared.borrow_mut();
            st.status = Status::Failed("未能初始化网页视图，可在系统浏览器打开。".to_owned());
            st.dirty = true;
            return S_OK;
        }

        let ctrl = unsafe { ComPtr::from_borrowed(ctrl_raw) };
        // ICoreWebView2Controller::get_CoreWebView2 = slot [25]
        let get_wv: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32 =
            unsafe { slot(ctrl.as_raw(), 25) };
        let mut wv_raw = null_mut();
        if unsafe { get_wv(ctrl.as_raw(), &mut wv_raw) } < 0 || wv_raw.is_null() {
            let close: unsafe extern "system" fn(*mut c_void) -> i32 =
                unsafe { slot(ctrl.as_raw(), 24) };
            unsafe { close(ctrl.as_raw()) };
            let mut st = shared.borrow_mut();
            st.status = Status::Failed("无法获取网页视图接口，可在系统浏览器打开。".to_owned());
            st.dirty = true;
            return S_OK;
        }
        let wv = ComPtr::from_owned(wv_raw);
        harden_settings(&wv);

        let mut tokens = Tokens::default();
        // ICoreWebView2 事件槽位：7/15/17/23/44；绝不注册 add_WebMessageReceived (34) 或 AddHostObjectToScript (49)。
        register_event(
            &wv,
            7,
            make_ev_handler(&NAV_STARTING_VTBL, IID_NAV_STARTING_HANDLER, &shared),
            &mut tokens.nav_starting,
        );
        register_event(
            &wv,
            17,
            make_ev_handler(
                &FRAME_NAV_STARTING_VTBL,
                IID_NAV_STARTING_HANDLER,
                &shared,
            ),
            &mut tokens.frame_nav_starting,
        );
        register_event(
            &wv,
            15,
            make_ev_handler(&NAV_COMPLETED_VTBL, IID_NAV_COMPLETED_HANDLER, &shared),
            &mut tokens.nav_completed,
        );
        register_event(
            &wv,
            44,
            make_ev_handler(&NEW_WINDOW_VTBL, IID_NEW_WINDOW_HANDLER, &shared),
            &mut tokens.new_window,
        );
        register_event(
            &wv,
            23,
            make_ev_handler(&PERMISSION_VTBL, IID_PERMISSION_HANDLER, &shared),
            &mut tokens.permission,
        );
        // ICoreWebView2::add_WebResourceRequested = slot [55], AddWebResourceRequestedFilter = slot [57]
        register_event(
            &wv,
            55,
            make_ev_handler(
                &WEB_RESOURCE_VTBL,
                IID_WEB_RESOURCE_REQUESTED_HANDLER,
                &shared,
            ),
            &mut tokens.web_resource,
        );
        if tokens.web_resource != 0 {
            let add_filter: unsafe extern "system" fn(*mut c_void, *const u16, i32) -> i32 =
                unsafe { slot(wv.as_raw(), 57) };
            let star = wide("*");
            if unsafe {
                add_filter(
                    wv.as_raw(),
                    star.as_ptr(),
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                )
            } >= 0
            {
                tokens.web_resource_filter = true;
            }
        }
        let wv4 = unsafe { wv.query_interface(&IID_WEBVIEW2_4) }.unwrap_or_else(ComPtr::null);
        if !wv4.is_null() {
            // ICoreWebView2_4::add_DownloadStarting = slot [75]
            register_event(
                &wv4,
                75,
                make_ev_handler(
                    &DOWNLOAD_STARTING_VTBL,
                    IID_DOWNLOAD_STARTING_HANDLER,
                    &shared,
                ),
                &mut tokens.download,
            );
        }

        let ctrl2 = unsafe { ctrl.query_interface(&IID_CONTROLLER2) }.unwrap_or_else(ComPtr::null);
        let (bounds, visible, bg_color, target, status) = {
            let mut st = shared.borrow_mut();
            st.controller = ctrl;
            st.controller2 = ctrl2;
            st.webview = wv;
            st.webview4 = wv4;
            st.tokens = tokens;
            st.applied_bounds = None;
            st.dirty = true;
            (
                st.pending_bounds,
                st.visible,
                st.bg_color,
                st.target.clone(),
                st.status.clone(),
            )
        };

        apply_background(&shared, bg_color);
        if let Some(rect) = bounds {
            apply_bounds(&shared, rect);
        }
        if !matches!(status, Status::Blocked(_) | Status::Failed(_)) {
            match target {
                Some(Target::Url(url)) => navigate_now(&shared, &url),
                Some(Target::Html { id, html }) => navigate_html_now(&shared, id, &html),
                None => {}
            }
        }
        let show = should_show_webview(visible, &shared.borrow().status);
        apply_visible(&shared, show);
        S_OK
    }

    fn harden_settings(wv: &ComPtr) {
        // ICoreWebView2::get_Settings = slot [3]
        let get_settings: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32 =
            unsafe { slot(wv.as_raw(), 3) };
        let mut settings_raw = null_mut();
        if unsafe { get_settings(wv.as_raw(), &mut settings_raw) } < 0 || settings_raw.is_null() {
            return;
        }
        let settings = ComPtr::from_owned(settings_raw);
        let put_bool = |iface: &ComPtr, index: usize, value: i32| {
            let f: unsafe extern "system" fn(*mut c_void, i32) -> i32 =
                unsafe { slot(iface.as_raw(), index) };
            let _ = unsafe { f(iface.as_raw(), value) };
        };
        // ICoreWebView2Settings: 6=WebMessage, 8=DefaultScriptDialogs, 10=StatusBar, 12=DevTools, 14=ContextMenus, 16=HostObjects
        put_bool(&settings, 6, 0);
        put_bool(&settings, 8, 0);
        put_bool(&settings, 10, 0);
        put_bool(&settings, 12, 0);
        put_bool(&settings, 14, 0);
        put_bool(&settings, 16, 0);
        // ICoreWebView2Settings4: 26=PasswordAutosave, 28=GeneralAutofill
        if let Some(s4) = unsafe { settings.query_interface(&IID_SETTINGS4) } {
            put_bool(&s4, 26, 0);
            put_bool(&s4, 28, 0);
        }
    }

    fn register_event(iface: &ComPtr, add_slot: usize, handler: ComPtr, out_token: &mut i64) {
        let add: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut i64) -> i32 =
            unsafe { slot(iface.as_raw(), add_slot) };
        let mut token = 0i64;
        if unsafe { add(iface.as_raw(), handler.as_raw(), &mut token) } >= 0 {
            *out_token = token;
        }
    }

    fn unregister_event(iface: &ComPtr, remove_slot: usize, token: &mut i64) {
        if !iface.is_null() && *token != 0 {
            let remove: unsafe extern "system" fn(*mut c_void, i64) -> i32 =
                unsafe { slot(iface.as_raw(), remove_slot) };
            let _ = unsafe { remove(iface.as_raw(), *token) };
            *token = 0;
        }
    }

    unsafe extern "system" fn on_nav_starting(
        this: *mut c_void,
        _sender: *mut c_void,
        args: *mut c_void,
    ) -> i32 {
        handle_nav_starting(this, args, false)
    }

    unsafe extern "system" fn on_frame_nav_starting(
        this: *mut c_void,
        _sender: *mut c_void,
        args: *mut c_void,
    ) -> i32 {
        handle_nav_starting(this, args, true)
    }

    fn handle_nav_starting(this: *mut c_void, args: *mut c_void, is_frame: bool) -> i32 {
        let obj = unsafe { &*(this as *const ComHandler) };
        let Some(shared) = obj.data.upgrade() else {
            return S_OK;
        };
        if args.is_null() {
            return S_OK;
        }
        // ICoreWebView2NavigationStartingEventArgs: 3=get_Uri, 8=put_Cancel, 9=get_NavigationId
        let get_uri: unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> i32 =
            unsafe { slot(args, 3) };
        let mut uri_ptr = null_mut();
        let uri = if unsafe { get_uri(args, &mut uri_ptr) } >= 0 {
            unsafe { take_cotask_string(uri_ptr) }
        } else {
            String::new()
        };
        let mut st = shared.borrow_mut();
        if st.sandbox_html {
            let allowed = if is_frame {
                false
            } else {
                allow_sandbox_navigation(&uri, st.expect_sandbox_nav)
            };
            if !allowed {
                let put_cancel: unsafe extern "system" fn(*mut c_void, i32) -> i32 =
                    unsafe { slot(args, 8) };
                let _ = unsafe { put_cancel(args, 1) };
                if !is_frame {
                    let get_id: unsafe extern "system" fn(*mut c_void, *mut u64) -> i32 =
                        unsafe { slot(args, 9) };
                    let mut nav_id = 0u64;
                    if unsafe { get_id(args, &mut nav_id) } >= 0 {
                        st.blocked_nav_id = Some(nav_id);
                    }
                }
                st.blocked_requests = st.blocked_requests.saturating_add(1);
                if matches!(st.status, Status::ReadyHtml { .. }) {
                    st.status = Status::ReadyHtml {
                        blocked: st.blocked_requests,
                    };
                }
                st.dirty = true;
            } else if !is_frame {
                st.expect_sandbox_nav = false;
                st.blocked_nav_id = None;
                st.status = Status::LoadingHtml;
                st.dirty = true;
            }
            return S_OK;
        }
        let allowed = if is_frame {
            allow_frame_navigation(&uri)
        } else {
            allow_navigation(&uri)
        };
        if !allowed {
            let put_cancel: unsafe extern "system" fn(*mut c_void, i32) -> i32 =
                unsafe { slot(args, 8) };
            let _ = unsafe { put_cancel(args, 1) };
            if !is_frame {
                let get_id: unsafe extern "system" fn(*mut c_void, *mut u64) -> i32 =
                    unsafe { slot(args, 9) };
                let mut nav_id = 0u64;
                if unsafe { get_id(args, &mut nav_id) } >= 0 {
                    st.blocked_nav_id = Some(nav_id);
                }
                st.status = Status::Blocked(uri);
                st.dirty = true;
            }
        } else if !is_frame {
            st.blocked_nav_id = None;
            st.current_url = Some(uri.clone());
            st.status = Status::Loading(uri);
            st.dirty = true;
        }
        S_OK
    }

    unsafe extern "system" fn on_nav_completed(
        this: *mut c_void,
        _sender: *mut c_void,
        args: *mut c_void,
    ) -> i32 {
        let obj = unsafe { &*(this as *const ComHandler) };
        let Some(shared) = obj.data.upgrade() else {
            return S_OK;
        };
        if args.is_null() {
            return S_OK;
        }
        // ICoreWebView2NavigationCompletedEventArgs: 3=get_IsSuccess, 5=get_NavigationId
        let get_ok: unsafe extern "system" fn(*mut c_void, *mut i32) -> i32 =
            unsafe { slot(args, 3) };
        let get_id: unsafe extern "system" fn(*mut c_void, *mut u64) -> i32 =
            unsafe { slot(args, 5) };
        let mut ok = 0i32;
        let mut nav_id = 0u64;
        let _ = unsafe { get_ok(args, &mut ok) };
        let _ = unsafe { get_id(args, &mut nav_id) };
        let mut st = shared.borrow_mut();
        if st.sandbox_html {
            if ok != 0 {
                st.expect_sandbox_nav = false;
                st.expect_sandbox_resource = false;
                st.blocked_nav_id = None;
                st.status = Status::ReadyHtml {
                    blocked: st.blocked_requests,
                };
            } else if st.blocked_nav_id == Some(nav_id) {
                st.blocked_nav_id = None;
            } else {
                st.expect_sandbox_nav = false;
                st.expect_sandbox_resource = false;
                st.status = Status::Failed("沙箱页面渲染失败".to_owned());
            }
            st.dirty = true;
            return S_OK;
        }
        if ok != 0 {
            st.blocked_nav_id = None;
            let url = st
                .current_url
                .clone()
                .or_else(|| st.target_url.clone())
                .unwrap_or_default();
            st.status = Status::Ready(url);
        } else if st.blocked_nav_id == Some(nav_id) {
            st.blocked_nav_id = None;
        } else {
            st.status = Status::Failed("网页加载失败，可在系统浏览器打开。".to_owned());
        }
        st.dirty = true;
        S_OK
    }

    unsafe extern "system" fn on_new_window_requested(
        this: *mut c_void,
        _sender: *mut c_void,
        args: *mut c_void,
    ) -> i32 {
        let obj = unsafe { &*(this as *const ComHandler) };
        let Some(shared) = obj.data.upgrade() else {
            return S_OK;
        };
        if args.is_null() {
            return S_OK;
        }
        // ICoreWebView2NewWindowRequestedEventArgs (WebView2.h 1.0.2849.39): 3=get_Uri, 6=put_Handled, 8=get_IsUserInitiated
        let put_handled: unsafe extern "system" fn(*mut c_void, i32) -> i32 =
            unsafe { slot(args, 6) };
        let _ = unsafe { put_handled(args, 1) };
        let get_uri: unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> i32 =
            unsafe { slot(args, 3) };
        let mut uri_ptr = null_mut();
        let uri = if unsafe { get_uri(args, &mut uri_ptr) } >= 0 {
            unsafe { take_cotask_string(uri_ptr) }
        } else {
            String::new()
        };
        let get_user_initiated: unsafe extern "system" fn(*mut c_void, *mut i32) -> i32 =
            unsafe { slot(args, 8) };
        let mut is_user = 0i32;
        let user_initiated = unsafe { get_user_initiated(args, &mut is_user) } >= 0 && is_user != 0;
        let mut st = shared.borrow_mut();
        if st.sandbox_html {
            st.blocked_requests = st.blocked_requests.saturating_add(1);
            if matches!(st.status, Status::ReadyHtml { .. }) {
                st.status = Status::ReadyHtml {
                    blocked: st.blocked_requests,
                };
            }
            st.dirty = true;
            return S_OK;
        }
        match new_window_action(user_initiated, &uri) {
            NewWindowAction::Navigate(target) => st.pending_navigate = Some(target),
            NewWindowAction::Block(target) => st.status = Status::Blocked(target),
        }
        st.dirty = true;
        S_OK
    }

    unsafe extern "system" fn on_permission_requested(
        _this: *mut c_void,
        _sender: *mut c_void,
        args: *mut c_void,
    ) -> i32 {
        if !args.is_null() {
            // ICoreWebView2PermissionRequestedEventArgs::put_State = slot [7]
            let put_state: unsafe extern "system" fn(*mut c_void, i32) -> i32 =
                unsafe { slot(args, 7) };
            let _ = unsafe { put_state(args, COREWEBVIEW2_PERMISSION_STATE_DENY) };
        }
        S_OK
    }

    unsafe extern "system" fn on_download_starting(
        _this: *mut c_void,
        _sender: *mut c_void,
        args: *mut c_void,
    ) -> i32 {
        if !args.is_null() {
            // ICoreWebView2DownloadStartingEventArgs: 5=put_Cancel, 9=put_Handled
            let put_cancel: unsafe extern "system" fn(*mut c_void, i32) -> i32 =
                unsafe { slot(args, 5) };
            let put_handled: unsafe extern "system" fn(*mut c_void, i32) -> i32 =
                unsafe { slot(args, 9) };
            let _ = unsafe { put_cancel(args, 1) };
            let _ = unsafe { put_handled(args, 1) };
        }
        S_OK
    }

    unsafe extern "system" fn on_web_resource_requested(
        this: *mut c_void,
        _sender: *mut c_void,
        args: *mut c_void,
    ) -> i32 {
        let obj = unsafe { &*(this as *const ComHandler) };
        let Some(shared) = obj.data.upgrade() else {
            return S_OK;
        };
        if args.is_null() {
            return S_OK;
        }
        let env_ptr = {
            let st = shared.borrow();
            if !st.sandbox_html || st.env.is_null() {
                return S_OK;
            }
            st.env.as_raw()
        };
        // ICoreWebView2WebResourceRequestedEventArgs: 3=get_Request, 5=put_Response, 7=get_ResourceContext
        let get_ctx: unsafe extern "system" fn(*mut c_void, *mut i32) -> i32 =
            unsafe { slot(args, 7) };
        let mut resource_ctx = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
        let _ = unsafe { get_ctx(args, &mut resource_ctx) };
        let get_req: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32 =
            unsafe { slot(args, 3) };
        let mut req_raw = null_mut();
        if unsafe { get_req(args, &mut req_raw) } < 0 || req_raw.is_null() {
            return S_OK;
        }
        let req = ComPtr::from_owned(req_raw);
        // ICoreWebView2WebResourceRequest: 3=get_Uri
        let get_uri: unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> i32 =
            unsafe { slot(req.as_raw(), 3) };
        let mut uri_ptr = null_mut();
        let uri = if unsafe { get_uri(req.as_raw(), &mut uri_ptr) } >= 0 {
            unsafe { take_cotask_string(uri_ptr) }
        } else {
            String::new()
        };
        let allowed = {
            let mut st = shared.borrow_mut();
            let ok = allow_sandbox_resource_with_context(
                &uri,
                resource_ctx,
                st.expect_sandbox_resource,
            );
            if ok
                && resource_ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT
                && st.expect_sandbox_resource
                && is_sandbox_initial_doc_uri(&uri)
            {
                st.expect_sandbox_resource = false;
            }
            ok
        };
        if allowed {
            return S_OK;
        }
        // ICoreWebView2Environment::CreateWebResourceResponse = slot [4]
        let create_resp: unsafe extern "system" fn(
            *mut c_void,
            *mut c_void,
            i32,
            *const u16,
            *const u16,
            *mut *mut c_void,
        ) -> i32 = unsafe { slot(env_ptr, 4) };
        let reason = wide("Blocked");
        let headers = wide("Content-Type: text/plain");
        let mut resp_raw = null_mut();
        if unsafe { create_resp(env_ptr, null_mut(), 403, reason.as_ptr(), headers.as_ptr(), &mut resp_raw) }
            >= 0
            && !resp_raw.is_null()
        {
            let resp = ComPtr::from_owned(resp_raw);
            let put_resp: unsafe extern "system" fn(*mut c_void, *mut c_void) -> i32 =
                unsafe { slot(args, 5) };
            let _ = unsafe { put_resp(args, resp.as_raw()) };
        }
        let mut st = shared.borrow_mut();
        st.blocked_requests = st.blocked_requests.saturating_add(1);
        if matches!(st.status, Status::ReadyHtml { .. }) {
            st.status = Status::ReadyHtml {
                blocked: st.blocked_requests,
            };
        }
        st.dirty = true;
        S_OK
    }

    fn apply_background(shared: &Rc<RefCell<Shared>>, rgb: [u8; 3]) {
        let ctrl2_ptr = {
            let mut st = shared.borrow_mut();
            st.bg_color = rgb;
            if st.controller2.is_null() {
                return;
            }
            st.controller2.as_raw()
        };
        // ICoreWebView2Controller2::put_DefaultBackgroundColor = slot [27]
        let put_bg: unsafe extern "system" fn(*mut c_void, CoreWebView2Color) -> i32 =
            unsafe { slot(ctrl2_ptr, 27) };
        let _ = unsafe {
            put_bg(
                ctrl2_ptr,
                CoreWebView2Color {
                    a: 255,
                    r: rgb[0],
                    g: rgb[1],
                    b: rgb[2],
                },
            )
        };
    }

    fn apply_bounds(shared: &Rc<RefCell<Shared>>, rect: PhysicalRect) {
        let ctrl_ptr = {
            let mut st = shared.borrow_mut();
            st.pending_bounds = Some(rect);
            if st.controller.is_null() || st.applied_bounds == Some(rect) {
                return;
            }
            st.applied_bounds = Some(rect);
            st.controller.as_raw()
        };
        // ICoreWebView2Controller::put_Bounds = slot [6]
        let put_bounds: unsafe extern "system" fn(*mut c_void, WinRect) -> i32 =
            unsafe { slot(ctrl_ptr, 6) };
        let _ = unsafe {
            put_bounds(
                ctrl_ptr,
                WinRect {
                    left: rect.left,
                    top: rect.top,
                    right: rect.right,
                    bottom: rect.bottom,
                },
            )
        };
    }

    fn apply_visible(shared: &Rc<RefCell<Shared>>, visible: bool) {
        let ctrl_ptr = {
            let mut st = shared.borrow_mut();
            st.visible = visible;
            if st.controller.is_null() {
                return;
            }
            st.controller.as_raw()
        };
        // ICoreWebView2Controller::put_IsVisible = slot [4]
        let put_visible: unsafe extern "system" fn(*mut c_void, i32) -> i32 =
            unsafe { slot(ctrl_ptr, 4) };
        let _ = unsafe { put_visible(ctrl_ptr, i32::from(visible)) };
        if visible {
            // ICoreWebView2Controller::NotifyParentWindowPositionChanged = slot [23]
            let notify: unsafe extern "system" fn(*mut c_void) -> i32 =
                unsafe { slot(ctrl_ptr, 23) };
            let _ = unsafe { notify(ctrl_ptr) };
        }
    }

    fn navigate_now(shared: &Rc<RefCell<Shared>>, url: &str) {
        if !allow_navigation(url) {
            let mut st = shared.borrow_mut();
            st.status = Status::Blocked(url.to_owned());
            st.dirty = true;
            return;
        }
        let wv_ptr = {
            let mut st = shared.borrow_mut();
            st.sandbox_html = false;
            st.expect_sandbox_nav = false;
            st.expect_sandbox_resource = false;
            st.blocked_requests = 0;
            st.target = Some(Target::Url(url.to_owned()));
            st.target_url = Some(url.to_owned());
            if st.webview.is_null() {
                st.status = Status::Loading(url.to_owned());
                st.dirty = true;
                return;
            }
            st.current_url = Some(url.to_owned());
            st.status = Status::Loading(url.to_owned());
            st.dirty = true;
            st.webview.as_raw()
        };
        let target = wide(url);
        // ICoreWebView2::Navigate = slot [5]
        let navigate: unsafe extern "system" fn(*mut c_void, *const u16) -> i32 =
            unsafe { slot(wv_ptr, 5) };
        if unsafe { navigate(wv_ptr, target.as_ptr()) } < 0 {
            let mut st = shared.borrow_mut();
            st.status = Status::Failed("未能跳转到目标地址，可在系统浏览器打开。".to_owned());
            st.dirty = true;
        }
    }

    fn navigate_html_now(shared: &Rc<RefCell<Shared>>, id: u64, html: &Rc<str>) {
        let injected = match inject_html_csp(html) {
            Ok(doc) => doc,
            Err(reason) => {
                let mut st = shared.borrow_mut();
                st.status = Status::Failed(reason);
                st.dirty = true;
                return;
            }
        };
        let wv_ptr = {
            let mut st = shared.borrow_mut();
            st.sandbox_html = true;
            st.expect_sandbox_nav = true;
            st.expect_sandbox_resource = true;
            st.blocked_requests = 0;
            st.blocked_nav_id = None;
            st.target = Some(Target::Html {
                id,
                html: Rc::clone(html),
            });
            st.target_url = None;
            st.current_url = None;
            st.status = Status::LoadingHtml;
            st.dirty = true;
            if st.webview.is_null() {
                return;
            }
            st.webview.as_raw()
        };
        let content = wide(&injected);
        // ICoreWebView2::NavigateToString = slot [6]
        let navigate_to_string: unsafe extern "system" fn(*mut c_void, *const u16) -> i32 =
            unsafe { slot(wv_ptr, 6) };
        if unsafe { navigate_to_string(wv_ptr, content.as_ptr()) } < 0 {
            let mut st = shared.borrow_mut();
            st.expect_sandbox_nav = false;
            st.expect_sandbox_resource = false;
            st.status = Status::Failed("沙箱页面加载失败".to_owned());
            st.dirty = true;
        }
    }

    fn remove_temp_dir(dir: PathBuf, sync_wait: bool) {
        if std::fs::remove_dir_all(&dir).is_ok() {
            return;
        }
        let retry = move || {
            for _ in 0..16 {
                std::thread::sleep(Duration::from_millis(75));
                if !dir.exists() || std::fs::remove_dir_all(&dir).is_ok() {
                    break;
                }
            }
        };
        if sync_wait {
            retry();
        } else {
            let _ = std::thread::Builder::new().spawn(retry);
        }
    }

    pub(in crate::live) struct Host {
        shared: Rc<RefCell<Shared>>,
        requested_tab_url: Option<String>,
        requested_html_id: Option<u64>,
        user_data_dir: Option<PathBuf>,
        com_owned: bool,
        closed: bool,
    }

    impl Host {
        fn open_with_target(
            hwnd: usize,
            target: Target,
            rect: PhysicalRect,
            bg_color: [u8; 3],
        ) -> Result<Self, String> {
            if hwnd == 0 {
                return Err("当前窗口不支持内嵌网页视图".to_owned());
            }
            let (sandbox_html, requested_tab_url, requested_html_id, initial_status, target_url) =
                match &target {
                    Target::Url(url) => {
                        if !allow_navigation(url) {
                            return Err("已拦截不安全的地址，不能在抽屉中打开。".to_owned());
                        }
                        (
                            false,
                            Some(url.clone()),
                            None,
                            Status::Loading(url.clone()),
                            Some(url.clone()),
                        )
                    }
                    Target::Html { id, html } => {
                        inject_html_csp(html)?;
                        (true, None, Some(*id), Status::LoadingHtml, None)
                    }
                };
            let create_env = load_create_env()?;
            let co_hr = unsafe { CoInitializeEx(null_mut(), COINIT_APARTMENTTHREADED) };
            let com_owned = if co_hr == S_OK || co_hr == S_FALSE {
                true
            } else {
                return Err("当前线程模式不支持内嵌网页视图".to_owned());
            };
            let user_data_dir = ephemeral_user_data_dir();
            if std::fs::create_dir_all(&user_data_dir).is_err() {
                unsafe { CoUninitialize() };
                return Err("无法创建隔离缓存目录".to_owned());
            }
            let shared = Rc::new(RefCell::new(Shared {
                owner_hwnd: hwnd,
                sandbox_html,
                expect_sandbox_nav: sandbox_html,
                expect_sandbox_resource: sandbox_html,
                bg_color,
                target: Some(target),
                target_url,
                pending_bounds: Some(rect),
                visible: true,
                status: initial_status,
                ..Shared::default()
            }));
            let handler = make_hr_handler(&ENV_COMPLETED_VTBL, IID_ENV_COMPLETED_HANDLER, &shared);
            let folder_w = wide(&user_data_dir.to_string_lossy());
            let hr = unsafe {
                create_env(false, 0, folder_w.as_ptr(), null_mut(), handler.as_raw())
            };
            if hr < 0 {
                shared.borrow_mut().alive = false;
                let _ = std::fs::remove_dir_all(&user_data_dir);
                if com_owned {
                    unsafe { CoUninitialize() };
                }
                return Err("未能启动 Microsoft Edge WebView2 运行时".to_owned());
            }
            Ok(Self {
                shared,
                requested_tab_url,
                requested_html_id,
                user_data_dir: Some(user_data_dir),
                com_owned,
                closed: false,
            })
        }

        pub(in crate::live) fn open(
            hwnd: usize,
            url: &str,
            rect: PhysicalRect,
            bg_color: [u8; 3],
        ) -> Result<Self, String> {
            Self::open_with_target(hwnd, Target::Url(url.to_owned()), rect, bg_color)
        }

        pub(in crate::live) fn open_html(
            hwnd: usize,
            id: u64,
            html: Rc<str>,
            rect: PhysicalRect,
            bg_color: [u8; 3],
        ) -> Result<Self, String> {
            Self::open_with_target(hwnd, Target::Html { id, html }, rect, bg_color)
        }

        pub(in crate::live) fn set_background(&mut self, rgb: [u8; 3]) {
            if self.shared.borrow().bg_color != rgb {
                apply_background(&self.shared, rgb);
            }
        }

        pub(in crate::live) fn owner_hwnd(&self) -> usize {
            self.shared.borrow().owner_hwnd
        }

        pub(in crate::live) fn navigate(&mut self, url: &str) {
            if self.requested_html_id.is_none()
                && !should_navigate(self.requested_tab_url.as_deref(), url)
            {
                return;
            }
            self.requested_html_id = None;
            self.requested_tab_url = Some(url.to_owned());
            navigate_now(&self.shared, url);
        }

        pub(in crate::live) fn navigate_html(&mut self, id: u64, html: Rc<str>) {
            if self.requested_html_id == Some(id) {
                return;
            }
            self.requested_tab_url = None;
            self.requested_html_id = Some(id);
            navigate_html_now(&self.shared, id, &html);
        }

        pub(in crate::live) fn retry_navigate(&mut self, url: &str) {
            self.requested_html_id = None;
            self.requested_tab_url = Some(url.to_owned());
            navigate_now(&self.shared, url);
        }

        pub(in crate::live) fn retry_navigate_html(&mut self, id: u64, html: Rc<str>) {
            self.requested_tab_url = None;
            self.requested_html_id = Some(id);
            navigate_html_now(&self.shared, id, &html);
        }

        pub(in crate::live) fn blocked_count(&self) -> u32 {
            self.shared.borrow().blocked_requests
        }

        pub(in crate::live) fn needs_reopen(&self) -> bool {
            let st = self.shared.borrow();
            st.webview.is_null() && matches!(st.status, Status::Failed(_))
        }

        pub(in crate::live) fn set_bounds(&mut self, rect: PhysicalRect) {
            apply_bounds(&self.shared, rect);
        }

        pub(in crate::live) fn set_visible(&mut self, visible: bool) {
            if self.shared.borrow().visible != visible {
                apply_visible(&self.shared, visible);
            }
        }

        pub(in crate::live) fn poll(&mut self) -> bool {
            let (pending, dirty) = {
                let mut st = self.shared.borrow_mut();
                let pending = st.pending_navigate.take();
                let dirty = std::mem::take(&mut st.dirty);
                (pending, dirty)
            };
            if let Some(url) = pending {
                navigate_now(&self.shared, &url);
                return true;
            }
            dirty
        }

        pub(in crate::live) fn status(&self) -> Status {
            self.shared.borrow().status.clone()
        }

        pub(in crate::live) fn window_dpi(hwnd: usize) -> u32 {
            if hwnd == 0 {
                return 96;
            }
            let dpi = unsafe { GetDpiForWindow(hwnd as isize) };
            if dpi == 0 { 96 } else { dpi }
        }

        pub(in crate::live) fn close(&mut self, sync_cleanup: bool) {
            if self.closed {
                return;
            }
            self.closed = true;
            let (ctrl, ctrl2, wv, wv4, env, mut tokens) = {
                let mut st = self.shared.borrow_mut();
                st.alive = false;
                st.visible = false;
                (
                    std::mem::replace(&mut st.controller, ComPtr::null()),
                    std::mem::replace(&mut st.controller2, ComPtr::null()),
                    std::mem::replace(&mut st.webview, ComPtr::null()),
                    std::mem::replace(&mut st.webview4, ComPtr::null()),
                    std::mem::replace(&mut st.env, ComPtr::null()),
                    std::mem::take(&mut st.tokens),
                )
            };
            if !wv.is_null() {
                // ICoreWebView2::Stop = slot [43]
                let stop: unsafe extern "system" fn(*mut c_void) -> i32 =
                    unsafe { slot(wv.as_raw(), 43) };
                let _ = unsafe { stop(wv.as_raw()) };
                unregister_event(&wv, 8, &mut tokens.nav_starting);
                unregister_event(&wv, 18, &mut tokens.frame_nav_starting);
                unregister_event(&wv, 16, &mut tokens.nav_completed);
                unregister_event(&wv, 45, &mut tokens.new_window);
                unregister_event(&wv, 24, &mut tokens.permission);
                if tokens.web_resource_filter {
                    // ICoreWebView2::RemoveWebResourceRequestedFilter = slot [58]
                    let rm_filter: unsafe extern "system" fn(*mut c_void, *const u16, i32) -> i32 =
                        unsafe { slot(wv.as_raw(), 58) };
                    let star = wide("*");
                    let _ = unsafe {
                        rm_filter(
                            wv.as_raw(),
                            star.as_ptr(),
                            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                        )
                    };
                    tokens.web_resource_filter = false;
                }
                unregister_event(&wv, 56, &mut tokens.web_resource);
            }
            unregister_event(&wv4, 76, &mut tokens.download);
            if !ctrl.is_null() {
                let put_visible: unsafe extern "system" fn(*mut c_void, i32) -> i32 =
                    unsafe { slot(ctrl.as_raw(), 4) };
                let _ = unsafe { put_visible(ctrl.as_raw(), 0) };
                let close: unsafe extern "system" fn(*mut c_void) -> i32 =
                    unsafe { slot(ctrl.as_raw(), 24) };
                let _ = unsafe { close(ctrl.as_raw()) };
            }
            drop(wv4);
            drop(wv);
            drop(ctrl2);
            drop(ctrl);
            drop(env);
            if self.com_owned {
                self.com_owned = false;
                unsafe { CoUninitialize() };
            }
            if let Some(dir) = self.user_data_dir.take() {
                remove_temp_dir(dir, sync_cleanup);
            }
        }
    }

    impl Drop for Host {
        fn drop(&mut self) {
            self.close(false);
        }
    }

    #[cfg(test)]
    pub(super) fn test_host(target_url: &str) -> Host {
        Host {
            shared: Rc::new(RefCell::new(Shared {
                target: Some(Target::Url(target_url.to_owned())),
                target_url: Some(target_url.to_owned()),
                ..Shared::default()
            })),
            requested_tab_url: Some(target_url.to_owned()),
            requested_html_id: None,
            user_data_dir: None,
            com_owned: false,
            closed: true,
        }
    }

    #[cfg(test)]
    pub(super) fn queue_test_popup(host: &mut Host, uri: &str) {
        host.shared.borrow_mut().pending_navigate = Some(uri.to_owned());
    }

    #[cfg(test)]
    pub(super) fn set_test_status(host: &mut Host, status: Status) {
        let mut st = host.shared.borrow_mut();
        st.status = status;
        st.dirty = false;
    }
}

#[cfg(not(windows))]
mod win {
    use super::{PhysicalRect, Status};

    pub(in crate::live) struct Host;

    impl Host {
        pub(in crate::live) fn open(
            _: usize,
            _: &str,
            _: PhysicalRect,
            _: [u8; 3],
        ) -> Result<Self, String> {
            Err("此版本仅在 Windows 支持抽屉内嵌网页视图，请在系统浏览器打开。".to_owned())
        }
        pub(in crate::live) fn open_html(
            _: usize,
            _: u64,
            _: Rc<str>,
            _: PhysicalRect,
            _: [u8; 3],
        ) -> Result<Self, String> {
            Err("此版本仅在 Windows 支持隔离页面预览，请查看源码。".to_owned())
        }
        pub(in crate::live) fn set_background(&mut self, _: [u8; 3]) {}
        pub(in crate::live) fn owner_hwnd(&self) -> usize {
            0
        }
        pub(in crate::live) fn navigate(&mut self, _: &str) {}
        pub(in crate::live) fn navigate_html(&mut self, _: u64, _: Rc<str>) {}
        pub(in crate::live) fn retry_navigate(&mut self, _: &str) {}
        pub(in crate::live) fn retry_navigate_html(&mut self, _: u64, _: Rc<str>) {}
        pub(in crate::live) fn blocked_count(&self) -> u32 {
            0
        }
        pub(in crate::live) fn needs_reopen(&self) -> bool {
            false
        }
        pub(in crate::live) fn set_bounds(&mut self, _: PhysicalRect) {}
        pub(in crate::live) fn set_visible(&mut self, _: bool) {}
        pub(in crate::live) fn poll(&mut self) -> bool {
            false
        }
        pub(in crate::live) fn status(&self) -> Status {
            Status::Idle
        }
        pub(in crate::live) fn window_dpi(_: usize) -> u32 {
            96
        }
        pub(in crate::live) fn close(&mut self, _: bool) {}
    }
}

pub(super) use win::Host;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_navigation_policy_adds_only_about_blank_on_top_of_links_allowed() {
        // 完整公网/私网/协议拦截表见 links::tests，这里仅验证子框架额外放行 about:blank。
        assert!(allow_frame_navigation("about:blank"));
        assert!(allow_frame_navigation("ABOUT:BLANK"));
        assert!(!allow_navigation("about:blank"));
        assert!(allow_frame_navigation("https://example.org/docs"));
        for blocked in [
            "file:///C:/Windows/System32/drivers/etc/hosts",
            "http://127.0.0.1:3000/",
            "https://user:pass@example.org/",
            "javascript:alert(1)",
        ] {
            assert!(!allow_navigation(blocked), "should block {blocked}");
            assert!(!allow_frame_navigation(blocked), "frame should block {blocked}");
        }
    }

    #[test]
    fn drawer_bounds_scale_with_dpi_and_reserve_header_and_resize_handle() {
        let normal = drawer_body_rect(1280.0, 800.0, 600.0, true);
        assert_eq!(normal.x, 685.0);
        assert_eq!(normal.y, 86.0);
        assert_eq!(normal.w, 595.0);
        assert_eq!(normal.h, 714.0);

        let expanded = drawer_body_rect(1280.0, 800.0, 960.0, false);
        assert_eq!(expanded.x, 320.0);
        assert_eq!(expanded.y, 86.0);
        assert_eq!(expanded.w, 960.0);
        assert_eq!(expanded.h, 714.0);

        assert_eq!(
            logical_to_physical(normal, 96),
            PhysicalRect {
                left: 685,
                top: 86,
                right: 1280,
                bottom: 800,
            }
        );
        assert_eq!(
            logical_to_physical(normal, 120),
            PhysicalRect {
                left: 856,
                top: 108,
                right: 1600,
                bottom: 1000,
            }
        );
        assert_eq!(
            logical_to_physical(normal, 144),
            PhysicalRect {
                left: 1028,
                top: 129,
                right: 1920,
                bottom: 1200,
            }
        );
        assert_eq!(
            logical_to_physical(normal, 192),
            PhysicalRect {
                left: 1370,
                top: 172,
                right: 2560,
                bottom: 1600,
            }
        );
        // 0 DPI 按 96 DPI 回退，极短窗口高度不产生负矩形。
        let tiny = drawer_body_rect(400.0, 40.0, 400.0, false);
        assert_eq!(
            logical_to_physical(tiny, 0),
            PhysicalRect {
                left: 0,
                top: 86,
                right: 400,
                bottom: 86,
            }
        );
    }

    #[test]
    fn ephemeral_profile_uses_temp_dir_with_unique_names() {
        let a = ephemeral_user_data_dir();
        let b = ephemeral_user_data_dir();
        assert_ne!(a, b);
        assert!(a.starts_with(std::env::temp_dir()));
        assert!(
            a.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("omp-bot-webview2-"))
        );
    }

    #[test]
    fn navigation_visibility_and_popup_policies_prevent_loops_and_hijacks() {
        assert!(!should_navigate(
            Some("https://example.org/a"),
            "https://example.org/a"
        ));
        assert!(should_navigate(
            Some("https://example.org/a"),
            "https://example.org/b"
        ));
        assert!(should_navigate(None, "https://example.org/a"));

        assert!(should_show_webview(
            true,
            &Status::Loading("https://example.org/a".into())
        ));
        assert!(should_show_webview(
            true,
            &Status::Ready("https://example.org/a".into())
        ));
        assert!(should_show_webview(true, &Status::Idle));
        assert!(!should_show_webview(
            true,
            &Status::Blocked("https://evil.example/".into())
        ));
        assert!(!should_show_webview(true, &Status::Failed("err".into())));
        assert!(!should_show_webview(
            false,
            &Status::Ready("https://example.org/a".into())
        ));
        assert!(!should_show_webview(
            false,
            &Status::Loading("https://example.org/a".into())
        ));

        assert_eq!(
            new_window_action(true, "https://example.org/next"),
            NewWindowAction::Navigate("https://example.org/next".into())
        );
        assert_eq!(
            new_window_action(false, "https://example.org/popup"),
            NewWindowAction::Block("https://example.org/popup".into())
        );
        assert_eq!(
            new_window_action(true, "http://127.0.0.1:8080/"),
            NewWindowAction::Block("http://127.0.0.1:8080/".into())
        );
        assert_eq!(
            new_window_action(true, "javascript:alert(1)"),
            NewWindowAction::Block("javascript:alert(1)".into())
        );
    }

    #[cfg(windows)]
    #[test]
    fn host_navigate_preserves_failed_and_blocked_until_new_url_or_retry() {
        let mut host = win::test_host("https://example.org/a");
        win::set_test_status(&mut host, Status::Failed("load failed".into()));
        host.navigate("https://example.org/a");
        assert_eq!(host.status(), Status::Failed("load failed".into()));
        assert!(!host.poll());
        assert!(host.needs_reopen());

        win::set_test_status(&mut host, Status::Blocked("https://evil.example/".into()));
        host.navigate("https://example.org/a");
        assert_eq!(host.status(), Status::Blocked("https://evil.example/".into()));
        assert!(!host.poll());
        assert!(!host.needs_reopen());

        host.navigate("https://example.org/b");
        assert_eq!(host.status(), Status::Loading("https://example.org/b".into()));
        assert!(host.poll());

        win::set_test_status(&mut host, Status::Blocked("https://popup.example/".into()));
        host.retry_navigate("https://example.org/b");
        assert_eq!(host.status(), Status::Loading("https://example.org/b".into()));
        assert!(host.poll());

        // User-initiated popup navigation must not be cancelled when sync_webview repeats the tab URL.
        win::queue_test_popup(&mut host, "https://example.org/from-popup");
        assert!(host.poll());
        assert_eq!(host.status(), Status::Loading("https://example.org/from-popup".into()));
        assert!(host.poll());
        host.navigate("https://example.org/b");
        assert_eq!(host.status(), Status::Loading("https://example.org/from-popup".into()));
        assert!(!host.poll());
    }

    #[test]
    fn html_sandbox_csp_and_resource_policy_block_all_external_and_local_access() {
        let doc = inject_html_csp("<!doctype html><html><head><title>Demo</title></head><body><script>1</script></body></html>").unwrap();
        let head_pos = doc.to_ascii_lowercase().find("<head>").unwrap();
        let csp_pos = doc.find("Content-Security-Policy").unwrap();
        let title_pos = doc.find("<title>").unwrap();
        assert!(head_pos < csp_pos && csp_pos < title_pos, "CSP must be injected first in <head>");
        assert!(doc.contains("default-src 'none'"));
        assert!(doc.contains("script-src 'unsafe-inline'"));
        assert!(doc.contains("connect-src 'none'"));
        assert!(doc.contains("base-uri 'none'"));
        assert!(doc.contains("frame-src 'none'"));
        assert!(doc.contains("object-src 'none'"));

        let frag = inject_html_csp("<div>hello</div>").unwrap();
        assert!(frag.starts_with("<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\""));
        assert!(frag.contains("<body><div>hello</div></body>"));

        let no_head = inject_html_csp("<html lang=\"zh\"><body>hi</body></html>").unwrap();
        assert!(no_head.starts_with("<html lang=\"zh\"><head><meta http-equiv=\"Content-Security-Policy\""));

        let fake_head_in_script = "<html><body><script>const x = '<head>';</script></body></html>";
        let injected_script = inject_html_csp(fake_head_in_script).unwrap();
        assert!(injected_script.starts_with("<html><head><meta http-equiv=\"Content-Security-Policy\""));

        let oversized = "a".repeat(MAX_HTML_UTF16_BYTES / 2 + 10);
        assert!(inject_html_csp(&oversized).is_err());

        for ok in [
            "about:blank",
            "ABOUT:BLANK",
            "data:image/png;base64,iVBORw0KGgo=",
            "data:image/svg+xml,<svg/>",
            "data:font/woff2;base64,AAAA",
            "blob:null/1234",
        ] {
            assert!(allow_sandbox_resource(ok), "should allow {ok}");
        }
        for denied in [
            "https://example.org/app.js",
            "http://127.0.0.1:8080/api",
            "ws://example.org/sock",
            "wss://example.org/sock",
            "file:///C:/Windows/win.ini",
            "local://secret",
            "ftp://example.org/a",
            "data:text/html,<script>alert(1)</script>",
            "data:application/xhtml+xml,<html/>",
            "javascript:alert(1)",
        ] {
            assert!(!allow_sandbox_resource(denied), "should deny {denied}");
        }

        assert!(allow_sandbox_navigation("about:blank", true));
        assert!(allow_sandbox_navigation("data:text/html;charset=utf-8;base64,PGgxPkhpPC9oMT4=", true));
        assert!(allow_sandbox_navigation("data:text/html,<h1>Hi</h1>", true));
        assert!(!allow_sandbox_navigation("about:blank", false));
        assert!(!allow_sandbox_navigation("data:text/html;charset=utf-8;base64,PGgxPkhpPC9oMT4=", false));
        assert!(!allow_sandbox_navigation("https://example.org/", true));
        assert!(!allow_sandbox_navigation("file:///C:/secret", true));
        assert!(!allow_sandbox_navigation("data:application/xhtml+xml,<html/>", true));
        assert!(allow_sandbox_resource_with_context(
            "data:text/html;charset=utf-8;base64,PGgxPkhpPC9oMT4=",
            1,
            true
        ));
        assert!(!allow_sandbox_resource_with_context(
            "data:text/html;charset=utf-8;base64,PGgxPkhpPC9oMT4=",
            1,
            false
        ));
        assert!(!allow_sandbox_resource_with_context(
            "data:text/html;charset=utf-8;base64,PGgxPkhpPC9oMT4=",
            8,
            true
        ));
        assert!(should_show_webview(true, &Status::LoadingHtml));
        assert!(should_show_webview(true, &Status::ReadyHtml { blocked: 2 }));
    }
}
