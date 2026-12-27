//! UI-apartment COM ABI for the preview controller. Slot numbers and interface
//! IDs come from the Microsoft WebView2 SDK specified by the parent module.
//! A callback borrows its arguments only during Invoke. Holding onto an interface
//! requires AddRef. Only a PathBuf and owned wait handles cross to the cleanup thread.

use super::*;
use std::{
    rc::Weak,
    sync::atomic::{AtomicU32, Ordering},
};

#[repr(C)]
#[derive(Clone, Copy, PartialEq)]
pub(super) struct Guid(u32, u16, u16, [u8; 8]);
const fn guid(v: u128) -> Guid {
    Guid((v >> 96) as u32, (v >> 80) as u16, (v >> 64) as u16, (v as u64).to_be_bytes())
}
const UNKNOWN: Guid = guid(0x00000000_0000_0000_c000_000000000046);
pub(super) const ENVIRONMENT8: Guid = guid(0xd6eb91dd_c3d2_45e5_bd29_6dc2bc4de9cf);
pub(super) const VIEW11: Guid = guid(0x0be78e56_c193_4051_b943_23b460c08bdb);
pub(super) const SETTINGS4: Guid = guid(0xcb56846c_4168_4d53_b04f_03b6d6796ff2);

// A Com owns one reference on the UI apartment. Raw pointers never cross
// a thread or escape to the page, and borrowed callback arguments are retained.
pub(super) struct Com(pub(super) P);
pub(super) unsafe fn slot<F: Copy>(p: P, n: usize) -> F {
    unsafe { std::mem::transmute_copy(&*(*p.cast::<*const P>()).add(n)) }
}
impl Drop for Com {
    fn drop(&mut self) {
        unsafe {
            slot::<unsafe extern "system" fn(P) -> u32>(self.0, 2)(self.0);
        }
    }
}
impl Com {
    pub(super) fn owned(p: P) -> Result<Self> {
        if p.is_null() { Err(ERROR) } else { Ok(Self(p)) }
    }
    fn retain(p: P) -> Result<Self> {
        if p.is_null() {
            return Err(ERROR);
        }
        unsafe {
            slot::<unsafe extern "system" fn(P) -> u32>(p, 1)(p);
        }
        Ok(Self(p))
    }
    pub(super) fn query(&self, iid: &Guid) -> Result<Self> {
        let mut out = null_mut();
        check(unsafe {
            slot::<unsafe extern "system" fn(P, &Guid, &mut P) -> Hr>(self.0, 0)(self.0, iid, &mut out)
        })?;
        Self::owned(out)
    }
    pub(super) fn get(&self, n: usize) -> Result<Self> {
        let mut out = null_mut();
        check(unsafe { slot::<unsafe extern "system" fn(P, &mut P) -> Hr>(self.0, n)(self.0, &mut out) })?;
        Self::owned(out)
    }
    pub(super) fn put(&self, n: usize, v: i32) -> Result<()> {
        check(unsafe { slot::<unsafe extern "system" fn(P, i32) -> Hr>(self.0, n)(self.0, v) })
    }
    pub(super) fn string(&self, n: usize) -> Result<String> {
        let mut out = std::ptr::null::<u16>();
        check(unsafe { slot::<unsafe extern "system" fn(P, &mut Wide) -> Hr>(self.0, n)(self.0, &mut out) })?;
        if out.is_null() {
            return Err(ERROR);
        }
        unsafe {
            let mut len = 0;
            while *out.add(len) != 0 {
                len += 1
            }
            let text = String::from_utf16(std::slice::from_raw_parts(out, len));
            CoTaskMemFree(out.cast_mut().cast());
            text.map_err(|_| DENIED)
        }
    }
    pub(super) fn listen(&self, n: usize, event: Event, s: &Rc<State>) -> Result<()> {
        let handler = handler(&EVENT, event, s);
        let mut token = 0i64;
        check(unsafe {
            slot::<unsafe extern "system" fn(P, P, &mut i64) -> Hr>(self.0, n)(self.0, handler.0, &mut token)
        })
    }
}

#[derive(Clone, Copy)]
pub(super) enum Event {
    Environment,
    Controller,
    Cdp(usize),
    Navigate,
    Loaded,
    Frame,
    Resource,
    Popup,
    Permission,
    Download,
    Cert,
    Auth,
}
impl Event {
    fn iid(self) -> Guid {
        guid(match self {
            Self::Environment => 0x4e8a3389_c9d8_4bd2_b6b5_124fee6cc14d,
            Self::Controller => 0x6c4819f3_c9b7_4260_8127_c9f5bde7f68c,
            Self::Cdp(_) => 0x5c4889f0_5ef6_4c5a_952c_d8f1b92d0574,
            Self::Navigate | Self::Frame => 0x9adbe429_f36d_432b_9ddc_f8881fbd76e3,
            Self::Loaded => 0xd33a35bf_1c49_4f98_93ab_006e0533fe1c,
            Self::Resource => 0xab00b74c_15f1_4646_80e8_e76341d25d71,
            Self::Popup => 0xd4c185fe_c81c_4989_97af_2d3fa7ab5651,
            Self::Permission => 0x15e1c6a3_c72a_4df3_91d7_d097fbec6bfd,
            Self::Download => 0xefedc989_c396_41ca_83f7_07f845a55724,
            Self::Cert => 0xd7175ba2_bcc3_11eb_8529_0242ac130003,
            Self::Auth => 0x58b4d6c2_18d4_497e_b39b_9a96533fa278,
        })
    }
}

// Both COM callbacks extend IUnknown. The Invoke signature differs in the
// second argument (HRESULT in a completion, sender interface in an event).
#[repr(C)]
struct VTable<A> {
    query: unsafe extern "system" fn(P, *const Guid, *mut P) -> Hr,
    add: unsafe extern "system" fn(P) -> u32,
    release: unsafe extern "system" fn(P) -> u32,
    invoke: unsafe extern "system" fn(P, A, P) -> Hr,
}
static EVENT: VTable<P> = VTable { query, add, release, invoke: event };
static COMPLETE: VTable<Hr> = VTable { query, add, release, invoke: complete };
#[repr(C)]
struct Handler {
    vtable: *const c_void,
    refs: AtomicU32,
    event: Event,
    state: Weak<State>,
}
pub(super) fn completion(event: Event, state: &Rc<State>) -> Com {
    handler(&COMPLETE, event, state)
}
fn handler<A>(table: &'static VTable<A>, event: Event, state: &Rc<State>) -> Com {
    let h = Box::new(Handler {
        vtable: std::ptr::from_ref(table).cast(),
        refs: AtomicU32::new(1),
        event,
        state: Rc::downgrade(state),
    });
    Com(Box::into_raw(h).cast())
}
unsafe extern "system" fn query(this: P, iid: *const Guid, out: *mut P) -> Hr {
    unsafe {
        if iid.is_null() || out.is_null() {
            return 0x80004003u32 as Hr;
        }
        *out = null_mut();
        if *iid != UNKNOWN && *iid != (*this.cast::<Handler>()).event.iid() {
            return 0x80004002u32 as Hr;
        }
        *out = this;
        add(this);
        0
    }
}
unsafe extern "system" fn add(this: P) -> u32 {
    unsafe { (*this.cast::<Handler>()).refs.fetch_add(1, Ordering::Relaxed) + 1 }
}
unsafe extern "system" fn release(this: P) -> u32 {
    let count = unsafe { (*this.cast::<Handler>()).refs.fetch_sub(1, Ordering::AcqRel) - 1 };
    if count == 0 {
        unsafe { drop(Box::from_raw(this.cast::<Handler>())) }
    }
    count
}
fn dispatch(this: P, f: impl FnOnce(&Rc<State>, Event) -> Result<()>) -> Hr {
    let h = unsafe { &*this.cast::<Handler>() };
    if let Some(s) = h.state.upgrade() {
        if s.error.get().is_some() {
            return 0x80004005u32 as Hr;
        }
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&s, h.event)));
        if let Err(msg) = result.unwrap_or(Err(DENIED)) {
            s.error.set(Some(msg));
            // Hide the controller and stop pending navigations. Close it on
            // the next poll, outside the WebView event dispatch.
            if let Some(ctrl) = s.controller.get() {
                let _ = ctrl.put(4, 0);
            }
            if let Some(view) = s.view.get() {
                unsafe {
                    slot::<unsafe extern "system" fn(P) -> Hr>(view.0, 43)(view.0);
                }
            }
            if let Some(w) = &s.wake {
                w()
            }
            return 0x80004005u32 as Hr;
        }
    }
    0
}
unsafe extern "system" fn complete(this: P, status: Hr, result: P) -> Hr {
    dispatch(this, |s, event| {
        if status < 0 {
            return Err(if matches!(event, Event::Cdp(_)) { DENIED } else { ERROR });
        }
        match event {
            Event::Environment => {
                let env = Com::retain(result)?;
                let cb = handler(&COMPLETE, Event::Controller, s);
                let p = env.0;
                s.env.set(env).map_err(|_| ERROR)?;
                check(unsafe { slot::<unsafe extern "system" fn(P, isize, P) -> Hr>(p, 3)(p, s.hwnd, cb.0) })
            }
            Event::Controller => s.initialize(Com::retain(result)?),
            Event::Cdp(i) => s.configure(i + 1),
            _ => Err(ERROR),
        }
    })
}
unsafe extern "system" fn event(this: P, _sender: P, args: P) -> Hr {
    dispatch(this, |s, event| {
        let args = Com::retain(args)?;
        match event {
            Event::Navigate | Event::Frame => {
                let url = args.string(3).unwrap_or_default();
                let allowed = match &s.target {
                    WebTarget::Local(_) => matches!(event, Event::Navigate) && url == DOCUMENT,
                    WebTarget::Remote(_) => external(&url).is_some(),
                };
                if !allowed {
                    args.put(8, 1)?
                }
                Ok(())
            }
            Event::Loaded => s.navigation_completed(&args),
            Event::Popup => args.put(6, 1),
            Event::Permission => args.put(7, 2),
            Event::Download => {
                args.put(5, 1)?;
                args.put(9, 1)
            }
            Event::Auth => args.put(7, 1),
            Event::Cert => {
                args.put(11, 1)?;
                args.put(13, 1)
            }
            Event::Resource => s.resource(&args),
            _ => Err(ERROR),
        }
    })
}
