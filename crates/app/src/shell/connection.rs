//! Delayed progress and diagnostics. The Rune poll deadline is independent of
//! frames, scrolling and the lifetime of the Worker. Never copy message bodies.
use super::{
    OmpAppShell,
    tokens::ShellTokens,
    widgets::{action, button},
};
use rune::{El, Tx, col, row, spacer, text};
use rune_kit_core::Loader;
use std::time::Duration;

const STALL_MS: u64 = 60_000;
#[derive(Default)]
pub(super) struct Monitor {
    id: String,
    since: u64,
    last: u64,
    seconds: Option<u64>,
    expanded: bool,
    wake: Option<u64>,
}

impl Monitor {
    pub fn observe(&mut self, id: &str, started: u64, progress: u64, now: u64, reset: bool) {
        if reset || id != self.id || started != 0 && started != self.since {
            *self = Self { id: id.into(), since: if started == 0 { now } else { started }, ..Self::default() };
        }
        let last = progress.max(self.since);
        if self.last != last {
            self.last = last;
            self.expanded = false;
            self.seconds = None;
        }
    }
}

impl OmpAppShell {
    pub(super) fn poll_connection(&mut self, tx: &mut Tx) -> bool {
        let now = self.now_ms();
        let m = &mut self.connection;
        let old = m.seconds;
        if !self.is_streaming
            || m.id.is_empty()
            || self.abort_requested
            || self.pending_approval.is_some()
            || self.needs_reconcile
        {
            m.seconds = None;
            m.wake = None;
            m.expanded = false;
            return old.is_some();
        }
        let elapsed = now.saturating_sub(m.since);
        let due = m.last.saturating_add(STALL_MS);
        let next = if now >= due {
            m.seconds = Some(elapsed / 1000);
            now + 1000 - elapsed % 1000
        } else {
            m.seconds = None;
            due
        };
        if m.wake.is_none_or(|at| at <= now || at > next) {
            tx.wake_after(Duration::from_millis(next.saturating_sub(now)));
            m.wake = Some(next);
        }
        m.seconds != old
    }

    pub(super) fn connection_view(&self, t: &ShellTokens) -> Option<El> {
        let m = &self.connection;
        let elapsed = m.seconds?;
        let phase = if self.is_hydrating {
            "正在唤醒会话"
        } else if self.active_turns.last().is_some_and(|t| t.entry_id == "live-tail") {
            "正在等待后续内容"
        } else {
            "正在等待模型响应"
        };
        let label = format!("{phase} · 已用 {elapsed} 秒");
        let mut line = col().key("connection-info").w_full().gap(6.).py(5.).child(
            button(t, "stream-stalled", &label)
                .gap(8.)
                .px(7.)
                .w_full()
                .expanded(m.expanded)
                .child(Loader::new().size(14.).color(t.accent).build(&t.rune_kit()))
                .child(text(label).font(t.small_style()).color(t.secondary).min_w(0.).truncate())
                .child(spacer())
                .child(text(if m.expanded { "收起" } else { "查看详情" }).font(t.small_style()).color(t.secondary))
                .on_press(|s: &mut Self| s.connection.expanded = !s.connection.expanded),
        );
        if m.expanded {
            let error = self.last_error.as_deref().unwrap_or("暂无");
            let report = format!("请求 ID  {}\n阶段  {phase}\n耗时  {elapsed} 秒\n错误  {error}", m.id);
            line = line.child(
                row()
                    .w_full()
                    .gap(10.)
                    .px(12.)
                    .py(8.)
                    .radius(10.)
                    .fill(t.control)
                    .child(text(report.clone()).min_w(0.).grow(1.).font(t.mono_small_style()).color(t.ink).wrap())
                    .child(
                        action(t, "copy-diagnostics", "复制诊断信息", false)
                            .on_press(move |_: &mut Self, tx: &mut Tx| tx.copy(report.clone())),
                    ),
            )
        }
        Some(line)
    }
}
