//! 只在窗口变化或用户主动点击时通知原生表面。事件不排队，也不占用业务回执。
use super::*;

#[derive(Default)]
pub(super) struct Viewport {
    width: f32,
    cols: u16,
    visible: Option<bool>,
}

fn notify(s: &State, event: Value, seq: Option<u64>) {
    let intent = json!({"kind":"intent","window":s.live.key,"binding":s.live.binding,"event":event,"seq":seq});
    #[cfg(all(test, feature = "snapshot"))]
    EVENTS.with(|log| log.borrow_mut().push(intent.clone()));
    emit(intent);
}

pub(super) fn poll(s: &mut State, visible: bool) {
    if !s.live.is_client() || !s.live.attached() || s.live.tree.last.is_none() {
        return;
    }
    let width = s.column_width();
    if width > 0. && s.live.viewport.width != width {
        s.live.viewport.width = width;
        let cell = rune::text::advance("0", crate::skin::font(15., 400.));
        if cell.is_finite() && cell > 0. {
            let cols = ((width / cell) as u16).max(1);
            if cols != s.live.viewport.cols {
                s.live.viewport.cols = cols;
                notify(
                    s,
                    json!({"ev":"resize","sf":s.live.surface,"cols":cols}),
                    None,
                );
            }
        }
    }
    if s.live.viewport.visible.replace(visible) != Some(visible) {
        notify(
            s,
            json!({"ev":"visible","sf":s.live.surface,"visible":visible}),
            None,
        );
    }
}

pub(crate) fn focus(s: &State) {
    if s.live.is_client()
        && s.live.attached()
        && !s.read_only
        && !s.show_approval
        && s.live.editor.is_string()
        && !surface::editor_blocked(s)
    {
        notify(
            s,
            json!({"ev":"focus","sf":s.live.surface,"id":s.live.editor}),
            None,
        );
    }
}

pub(super) fn lost(s: &mut State, message: &Value) {
    if s.live.is_client()
        && s.live.attached()
        && message["binding"] == s.live.binding
        && message["sf"] == s.live.surface
        && let Some(seq) = message["s"].as_u64()
    {
        s.live.tree = Default::default();
        notify(
            s,
            json!({"ev":"gone","sf":s.live.surface,"ids":[s.live.surface]}),
            Some(seq),
        );
        s.live.notify("正在恢复会话画面…");
    } else {
        s.live.notify("会话更新中断，请重开并核对历史。");
    }
}

#[cfg(all(test, feature = "snapshot"))]
thread_local! {
    pub(super) static EVENTS: std::cell::RefCell<Vec<Value>> = const {std::cell::RefCell::new(Vec::new())};
}
