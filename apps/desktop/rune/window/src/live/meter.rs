//! 同一窗口的已绘制内容、提交序号与 DXGI 显示时刻分开记录，缺失值保留为空。
use super::{State, emit};
use rune::{App, FrameOutcome, Runtime};
use serde_json::{Value, json};
use std::{cell::RefCell, collections::VecDeque, rc::Rc, sync::OnceLock, time::Instant};

#[link(name = "kernel32")]
unsafe extern "system" {
    fn QueryPerformanceFrequency(value: *mut i64) -> i32;
    fn QueryPerformanceCounter(value: *mut i64) -> i32;
}

/// 与控制端 time.perf_counter() 对齐，Windows Rust Instant 同源。
pub(super) fn seconds(time: Instant) -> f64 {
    static ZERO: OnceLock<(Instant, f64)> = OnceLock::new();
    let &(instant, qpc) = ZERO.get_or_init(|| {
        let (mut value, mut frequency) = (0, 0);
        let now;
        unsafe {
            assert_ne!(QueryPerformanceFrequency(&mut frequency), 0);
            now = Instant::now();
            assert_ne!(QueryPerformanceCounter(&mut value), 0);
        }
        (now, value as f64 / frequency as f64)
    });
    if time >= instant {
        qpc + (time - instant).as_secs_f64()
    } else {
        qpc - (instant - time).as_secs_f64()
    }
}

const TARGETS: [&str; 32] = [
    "guide",
    "m4900",
    "m5101",
    "skip",
    "next",
    "send",
    "approve",
    "deny",
    "submit",
    "fold",
    "find",
    "query",
    "reading-search",
    "reading-search-field",
    "reading-search-results",
    "reading-search-loading",
    "reading-search-empty",
    "reading-search-trail",
    "bottom",
    "stream",
    "code-block",
    "diff-block",
    "code-0",
    "diff-0",
    "image-0",
    "image-1",
    "image-2",
    "image-3",
    "code-43691",
    "diff-9999",
    "line-0",
    "line-1",
];

#[derive(Default)]
struct Frames {
    content: VecDeque<Value>,
    encoded: VecDeque<(u64, f64, Option<f64>)>,
    last_state: Option<Value>,
    last_targets: [Option<[f32; 4]>; TARGETS.len()],
    selection: Option<(u64, rune::VirtualDocumentCopyRange)>,
}

impl Frames {
    fn drain(&mut self) {
        while !self.content.is_empty() && !self.encoded.is_empty() {
            let mut frame = self.content.pop_front().unwrap();
            let (seq, t, hz) = self.encoded.pop_front().unwrap();
            frame["seq"] = seq.into();
            frame["t"] = t.into();
            frame["hz"] = json!(hz);
            emit(frame);
        }
    }

    fn observe(&mut self, rt: &Runtime<State>) {
        let s = &rt.state;
        let key = s.live.key;
        let editor = rt.presented("editor").map(|item| item.0);
        let last = rt.presented("m10000").map(|item| item.0);
        #[cfg(feature = "snapshot")]
        if s.live.history.selecting {
            let endpoints = rt.virtual_document_selection().map(|xs| (s.live.tag, xs));
            if let Some((_, xs)) = &endpoints
                && xs.end().row_index() > xs.start().row_index()
                && endpoints != self.selection
                && let Some(sel) = rt.selection()
            {
                emit(json!({"kind":"selected","window":key,"tag":s.live.tag,
                    "first":xs.start().row_index(),"end":xs.end().row_index(),"backward":sel.backward,
                    "byte_offsets":[xs.start().byte_offset(),xs.end().byte_offset()],
                    "paths":[xs.start().child_path(),xs.end().child_path()],
                    "text":sel.text,"truncated":sel.truncated}));
            }
            self.selection = endpoints;
        } else {
            self.selection = None;
        }
        let revision = if editor.is_some() {
            s.draft.text.chars().count()
        } else {
            0
        };
        #[cfg(feature = "snapshot")]
        let (text_ok, scroll_px, tail_revision, following, query_text) = (
            s.live
                .history
                .typed
                .as_ref()
                .is_some_and(|expected| expected.starts_with(&s.draft.text)),
            s.live.history.offset,
            last.and_then(|_| s.page.as_ref().map(|p| p.borrow().frame)),
            last.is_some() && !s.is_far(),
            s.query.text.as_str(),
        );
        #[cfg(not(feature = "snapshot"))]
        let (text_ok, scroll_px, tail_revision, following, query_text) =
            (false, None::<f32>, None::<usize>, last.is_some(), "");
        self.content
            .push_back(json!({"kind":"draw","window":key,"revision":revision,
            "tag":s.live.tag,"editor":editor.is_some(),"composing":s.draft.is_composing(),
            "text_ok":text_ok,
            "scroll_px":scroll_px,
            "tail_revision":tail_revision,
            "following":following}));
        self.drain();
        let state = json!({"kind":"state","window":key,"tag":s.live.tag,"readonly":s.read_only,
            "root":s.live.binding["root"],"resources":s.live.resources.counts(),"cached":s.live.parked.len(),
            "approval":s.show_approval,"draft":s.draft.text,"composing":s.draft.is_composing(),
            "caret":rt.window_ime_area(),"range":[s.draft.anchor,s.draft.focus],
            "far":s.is_far(),"editor":editor,"focused":rt.has_focus(),"selection":s.choice.selected,
            "reading":crate::shell::reading_status(s),
            "answers":s.live.timeline.answers(),"agents":s.live.agents.observe(rt),
            "query_text":query_text,"m1":rt.presented("m1").map(|item|item.0),
            "m5000":rt.presented("m5000").map(|item|item.0),"last":last});
        // 滚动状态先更新，浮层要到下一帧才卸载。两帧不能合并。
        let targets = TARGETS.map(|name| rt.presented(name).map(|item| item.0));
        if self.last_state.as_ref() != Some(&state) || targets != self.last_targets {
            let mut event = state.clone();
            for (name, bounds) in TARGETS.into_iter().zip(targets) {
                event[name] = json!(bounds);
            }
            self.last_targets = targets;
            event["t"] = seconds(Instant::now()).into();
            emit(event);
            self.last_state = Some(state);
        }
    }
}

/// 回调可能以不同先后抵达，只有同一原生窗口的 Drawn 和内容才一一配对。
pub(super) fn attach(app: App<State>, key: &'static str) -> App<State> {
    let frames = Rc::new(RefCell::new(Frames::default()));
    let content = frames.clone();
    app.on_frame_encoded(move|event|{
        if matches!(event.outcome(),FrameOutcome::Drawn) {
            let mut frames=frames.borrow_mut();
            frames.encoded.push_back((event.seq(),seconds(event.at()),event.refresh_hz()));
            frames.drain();
        } else {
            emit(json!({"kind":"attempt","window":key,"seq":event.seq(),
                "t":seconds(event.at()),"outcome":format!("{:?}",event.outcome()),
                "skipped":format!("{:?}",event.skipped())}));
        }
    }).on_frame_drawn(move|rt|content.borrow_mut().observe(rt))
    .on_visibility(|s,visible,_|emit(json!({"kind":"visibility","window":s.live.key,
        "visible":visible,"t":seconds(Instant::now())})))
    .on_frame_presented(move|event|emit(json!({"kind":"present","window":key,
        "seq":event.seq(),"t":event.presented_at().map(seconds)})))
    .on_window_key(move|key_event|{
        if key_event.pressed(){emit(json!({"kind":"key","window":key,
            "t":seconds(key_event.input_time().unwrap_or(key_event.at())),"repeat":key_event.repeat()}))}
    })
    .on_window_focus(move|e|emit(json!({"kind":"focus","window":key,"active":e.focused(),"t":seconds(e.at())})))
}
