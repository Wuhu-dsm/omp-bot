//! Browser boundary for an explicitly opened reader tab. Rune owns the window,
//! clipping, focus and DPI. No browser is constructed by rendering Markdown.
//! ABI checked against Microsoft.Web.WebView2 1.0.2849.39, build/native/include/WebView2.h.
//! Count from IUnknown, including inherited entries. The session CDP method is
//! ICoreWebView2_11[99], with "" selecting the top page. Resource events use 55/57.

use crate::shell::reader::WebTarget;
use rune::{El, NativeView, Tx, Waker};
use std::{thread, time::Duration};

#[derive(Default)]
pub(crate) struct Preview {
    surface: Option<Surface>,
    cleanups: Vec<thread::JoinHandle<()>>,
}

struct Surface {
    target: WebTarget,
    host: Option<platform::Host>,
    view: NativeView,
    loaded: bool,
    error: Option<&'static str>,
}

impl Preview {
    pub fn close(&mut self) {
        if let Some(mut surface) = self.surface.take() {
            self.retire(surface.host.take());
        }
    }

    fn retire(&mut self, host: Option<platform::Host>) {
        if let Some(host) = host {
            self.cleanups.retain(|t| !t.is_finished());
            // Release all COM objects on this thread before scheduling file I/O.
            self.cleanups.push(thread::spawn(host.into_cleanup()));
        }
    }

    pub fn sync(&mut self, target: Option<WebTarget>, waker: Option<&Waker>, tx: &mut Tx) -> bool {
        let Some(target) = target else {
            self.close();
            return false;
        };
        if self.surface.as_ref().is_none_or(|s| s.target != target) {
            self.close();
            let view = NativeView::new();
            self.surface = Some(Surface { target, view, loaded: false, error: None, host: None });
            tx.wake_after(Duration::from_millis(24));
            return true;
        }
        let s = self.surface.as_mut().unwrap();
        if s.error.is_some() {
            return false;
        }
        if !s.view.in_window() {
            tx.wake_after(Duration::from_millis(50));
            return false;
        }
        if s.host.is_none() {
            match platform::Host::open(&s.view, s.target.clone(), waker.cloned()) {
                Ok(host) => s.host = Some(host),
                Err(e) => {
                    s.error = Some(e);
                    return true;
                }
            }
        }
        let Some(host) = &s.host else { return false };
        match host.refresh() {
            Ok(loaded) => return std::mem::replace(&mut s.loaded, loaded) != loaded,
            Err(e) => s.error = Some(e),
        }
        let host = s.host.take();
        self.retire(host);
        true
    }

    pub fn loaded(&self) -> bool {
        self.surface.as_ref().is_some_and(|s| s.loaded && s.error.is_none())
    }

    pub fn attach(&self, el: El) -> Result<El, &'static str> {
        match &self.surface {
            Some(Surface { error: Some(err), .. }) => Err(err),
            Some(s) => Ok(el.native_view(&s.view)),
            None => Ok(el),
        }
    }
}
impl Drop for Preview {
    fn drop(&mut self) {
        self.close();
        for t in self.cleanups.drain(..) {
            let _ = t.join();
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;
    #[cfg(target_os = "macos")]
    struct WKWebView {
        _container: NativeView,
    }
    pub(super) struct Host;
    impl Host {
        pub fn open(_: &NativeView, _: WebTarget, _: Option<Waker>) -> Result<Self, &'static str> {
            Err("此平台暂未启用网页预览")
        }
        pub fn into_cleanup(self) -> impl FnOnce() + Send + 'static {
            || {}
        }
        pub fn refresh(&self) -> Result<bool, &'static str> {
            Ok(false)
        }
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use crate::shell::reader::resources::{DOCUMENT, external, local_response};
    use rune::raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::{
        cell::{Cell, OnceCell},
        ffi::c_void,
        path::PathBuf,
        ptr::{null, null_mut},
        rc::Rc,
        sync::OnceLock,
    };

    type P = *mut c_void;
    type Wide = *const u16;
    type Hr = i32;
    type Result<T> = std::result::Result<T, &'static str>;
    const ERROR: &str = "无法启动隔离预览，请检查系统 WebView2 运行时";
    const DENIED: &str = "无法隔离网页，已停止加载";
    type Create = unsafe extern "system" fn(bool, i32, Wide, P, P) -> Hr;
    #[repr(C)]
    #[derive(Default, Copy, Clone, PartialEq)]
    struct Rect(i32, i32, i32, i32);

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetClientRect(hwnd: isize, r: *mut Rect) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryExW(path: Wide, file: P, flags: u32) -> P;
        fn GetProcAddress(lib: P, name: *const i8) -> P;
    }
    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegGetValueW(
            key: isize,
            subkey: Wide,
            name: Wide,
            flags: u32,
            kind: *mut u32,
            data: P,
            size: *mut u32,
        ) -> i32;
    }
    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(p: P, mode: u32) -> Hr;
        fn CoUninitialize();
        fn CoTaskMemFree(p: P);
    }
    #[link(name = "shlwapi")]
    unsafe extern "system" {
        fn SHCreateMemStream(data: *const u8, len: u32) -> P;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }
    fn check(hr: Hr) -> Result<()> {
        if hr < 0 { Err(DENIED) } else { Ok(()) }
    }
    fn runtime() -> Result<Create> {
        static DLL: OnceLock<Create> = OnceLock::new();
        if let Some(create) = DLL.get() {
            return Ok(*create);
        }
        let id = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
        for hive in [0x8000_0002u32, 0x8000_0001] {
            for prefix in [r"SOFTWARE\WOW6432Node", r"SOFTWARE"] {
                let key = wide(&format!(r"{prefix}\{id}"));
                let read = |name: &str| -> Option<String> {
                    let mut value = [0u16; 1024];
                    let mut bytes = std::mem::size_of_val(&value) as u32;
                    let status = unsafe {
                        RegGetValueW(
                            hive as i32 as isize,
                            key.as_ptr(),
                            wide(name).as_ptr(),
                            2,
                            null_mut(),
                            value.as_mut_ptr().cast(),
                            &mut bytes,
                        )
                    };
                    if status != 0 || bytes < 4 {
                        return None;
                    }
                    String::from_utf16(&value[..bytes as usize / 2 - 1]).ok()
                };
                let (Some(path), Some(version)) = (read("location"), read("pv")) else { continue };
                if !version.chars().all(|c| c.is_ascii_digit() || c == '.')
                    || !std::path::Path::new(&path).is_absolute()
                {
                    continue;
                }
                let arch = if cfg!(target_arch = "aarch64") {
                    "arm64"
                } else if cfg!(target_arch = "x86") {
                    "x86"
                } else {
                    "x64"
                };
                let dll = wide(&format!(r"{path}\{version}\EBWebView\{arch}\EmbeddedBrowserWebView.dll"));
                // Search only this installed component's directory and System32.
                let lib = unsafe { LoadLibraryExW(dll.as_ptr(), null_mut(), 0x900) };
                if lib.is_null() {
                    continue;
                }
                let ptr = unsafe { GetProcAddress(lib, c"CreateWebViewEnvironmentWithOptionsInternal".as_ptr()) };
                if !ptr.is_null() {
                    // Never unload the module under asynchronous COM callbacks.
                    let entry = unsafe { std::mem::transmute::<P, Create>(ptr) };
                    return Ok(*DLL.get_or_init(|| entry));
                }
            }
        }
        Err(ERROR)
    }

    mod abi;
    mod profile;
    use abi::{Com, Event, SETTINGS4, VIEW11, slot};

    struct State {
        hwnd: isize,
        target: WebTarget,
        wake: Option<Waker>,
        loaded: Cell<bool>,
        error: Cell<Option<&'static str>>,
        rect: Cell<Rect>,
        controller: OnceCell<Com>,
        view: OnceCell<Com>,
        env: OnceCell<Com>,
    }
    impl State {
        fn initialize(self: &Rc<Self>, controller: Com) -> Result<()> {
            self.controller.set(controller).map_err(|_| ERROR)?;
            let ctrl = self.controller.get().ok_or(ERROR)?;
            ctrl.put(4, 0)?;
            self.resize()?;
            let view = ctrl.get(25)?.query(&VIEW11)?;
            let settings = view.get(3)?.query(&SETTINGS4)?;
            // Disable messages, default dialogs, status, developer UI, menus,
            // host objects, browser accelerators, password saving and autofill.
            for n in [6, 8, 10, 12, 14, 16, 24, 26, 28] {
                settings.put(n, 0)?
            }
            for (n, event) in [
                (7, Event::Navigate),
                (15, Event::Loaded),
                (17, Event::Frame),
                (23, Event::Permission),
                (44, Event::Popup),
                (55, Event::Resource),
                (75, Event::Download),
                (77, Event::Cert),
                (97, Event::Auth),
            ] {
                view.listen(n, event, self)?;
            }
            check(unsafe {
                slot::<unsafe extern "system" fn(P, Wide, i32) -> Hr>(view.0, 57)(view.0, wide("*").as_ptr(), 0)
            })?;
            self.view.set(view).map_err(|_| ERROR)?;
            self.configure(0)
        }

        fn configure(self: &Rc<Self>, index: usize) -> Result<()> {
            // Wait for each command to complete before the first navigation.
            const COMMANDS: &[(&str, &str)] = &[
                ("Network.enable", "{}"),
                ("Network.setCacheDisabled", r#"{"cacheDisabled":true}"#),
                ("Network.setBypassServiceWorker", r#"{"bypass":true}"#),
                ("Network.setBlockedURLs", r#"{"urls":["file:*","ftp:*","filesystem:*"]}"#),
                ("Page.enable", "{}"),
                ("Page.setInterceptFileChooserDialog", r#"{"enabled":true}"#),
            ];
            let p = self.view.get().ok_or(ERROR)?.0;
            if let Some((method, params)) = COMMANDS.get(index) {
                let cb = abi::completion(Event::Cdp(index), self);
                let call = unsafe { slot::<unsafe extern "system" fn(P, Wide, Wide, Wide, P) -> Hr>(p, 99) };
                return check(unsafe {
                    call(p, [0u16].as_ptr(), wide(method).as_ptr(), wide(params).as_ptr(), cb.0)
                });
            }
            let url = match &self.target {
                WebTarget::Local(_) => DOCUMENT,
                WebTarget::Remote(url) if external(url).is_some() => url,
                _ => return Err(DENIED),
            };
            check(unsafe { slot::<unsafe extern "system" fn(P, Wide) -> Hr>(p, 5)(p, wide(url).as_ptr()) })
        }

        // Navigate queues work. Keep the native controller hidden until the first
        // document completes. Later cancelled navigations leave the page intact.
        fn navigation_completed(&self, args: &Com) -> Result<()> {
            if self.loaded.get() {
                return Ok(());
            }
            let mut success = 0;
            check(unsafe {
                slot::<unsafe extern "system" fn(P, &mut i32) -> Hr>(args.0, 3)(args.0, &mut success)
            })?;
            if success == 0 {
                return Err("网页加载失败，请检查链接或网络连接");
            }
            self.controller.get().ok_or(ERROR)?.put(4, 1)?;
            self.loaded.set(true);
            if let Some(wake) = &self.wake {
                wake();
            }
            Ok(())
        }

        fn resource(&self, args: &Com) -> Result<()> {
            let req = args.get(3)?;
            let url = req.string(3)?;
            let content = match &self.target {
                WebTarget::Local(path) => local_response(path, &url, &req.string(5)?),
                WebTarget::Remote(_) if external(&url).is_some() => {
                    let headers = req.get(9)?;
                    let remove = unsafe { slot::<unsafe extern "system" fn(P, Wide) -> Hr>(headers.0, 7) };
                    for key in ["Cookie", "Authorization", "Proxy-Authorization"] {
                        check(unsafe { remove(headers.0, wide(key).as_ptr()) })?;
                    }
                    return Ok(());
                }
                _ => None,
            };
            let (status, reason, body, headers) = match content {
                Some((b, h)) => (200, "OK", b, h),
                None => (
                    403,
                    "Forbidden",
                    Vec::new(),
                    "Content-Type: text/plain\r\nCache-Control: no-store\r\n".into(),
                ),
            };
            let stream = Com::owned(unsafe {
                SHCreateMemStream(if body.is_empty() { null() } else { body.as_ptr() }, body.len() as u32)
            })?;
            let env = self.env.get().ok_or(ERROR)?.0;
            let mut out = null_mut();
            let create = unsafe { slot::<unsafe extern "system" fn(P, P, i32, Wide, Wide, &mut P) -> Hr>(env, 4) };
            check(unsafe {
                create(env, stream.0, status, wide(reason).as_ptr(), wide(&headers).as_ptr(), &mut out)
            })?;
            let response = Com::owned(out)?;
            check(unsafe { slot::<unsafe extern "system" fn(P, P) -> Hr>(args.0, 5)(args.0, response.0) })
        }

        fn resize(&self) -> Result<()> {
            if let Some(controller) = self.controller.get() {
                let mut rect = Rect::default();
                if unsafe { GetClientRect(self.hwnd, &mut rect) } != 0 && rect != self.rect.get() {
                    check(unsafe {
                        slot::<unsafe extern "system" fn(P, Rect) -> Hr>(controller.0, 6)(controller.0, rect)
                    })?;
                    self.rect.set(rect);
                }
            }
            Ok(())
        }
    }

    impl Drop for State {
        fn drop(&mut self) {
            if let Some(ctrl) = self.controller.get() {
                unsafe {
                    slot::<unsafe extern "system" fn(P) -> Hr>(ctrl.0, 24)(ctrl.0);
                }
            }
        }
    }

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }

    pub(super) struct Host {
        state: Rc<State>,
        directory: PathBuf,
        _apartment: Apartment,
    }
    impl Host {
        pub fn open(view: &NativeView, target: WebTarget, wake: Option<Waker>) -> Result<Self> {
            let RawWindowHandle::Win32(handle) = view.window_handle().map_err(|_| ERROR)?.as_raw() else {
                return Err(ERROR);
            };
            for var in [
                "ADDITIONAL_BROWSER_ARGUMENTS",
                "USER_DATA_FOLDER",
                "BROWSER_EXECUTABLE_FOLDER",
                "PIPE_FOR_SCRIPT_DEBUGGER",
                "WAIT_FOR_SCRIPT_DEBUGGER",
            ] {
                if std::env::var_os(format!("WEBVIEW2_{var}")).is_some_and(|v| !v.is_empty()) {
                    return Err(DENIED);
                }
            }
            let create = runtime()?;
            if unsafe { CoInitializeEx(null_mut(), 2) } < 0 {
                return Err(ERROR);
            }
            let apartment = Apartment;
            let stamp =
                std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|_| ERROR)?.as_nanos();
            let directory = std::env::temp_dir().join(format!("omp-preview-{}-{stamp}", std::process::id()));
            std::fs::create_dir(&directory).map_err(|_| "无法创建临时预览目录")?;
            let state = Rc::new(State {
                hwnd: handle.hwnd.get(),
                target,
                wake,
                loaded: Cell::new(false),
                error: Cell::new(None),
                rect: Cell::default(),
                env: OnceCell::new(),
                controller: OnceCell::new(),
                view: OnceCell::new(),
            });
            let cb = abi::completion(Event::Environment, &state);
            let hr = unsafe { create(false, 0, wide(&directory.to_string_lossy()).as_ptr(), null_mut(), cb.0) };
            if hr < 0 {
                let _ = std::fs::remove_dir_all(directory);
                return Err(ERROR);
            }
            Ok(Self { state, directory, _apartment: apartment })
        }

        pub fn refresh(&self) -> Result<bool> {
            if let Some(e) = self.state.error.get() {
                return Err(e);
            }
            self.state.resize()?;
            Ok(self.state.loaded.get())
        }
    }
}
