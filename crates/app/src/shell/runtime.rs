//! Rune polling, input precedence and view entry points.
use super::*;

impl OmpAppShell {
    pub fn poll_tick(&mut self, time_secs: f64) -> bool {
        self.frame_time_ms = (time_secs.max(0.0) * 1000.0).round() as u64;
        let now_ms = self.now_ms();
        let mut dirty = self.poll_supervisor();
        // Only sample on existing polls. Reading procwatch in view() made the status text
        // change during unrelated pointer-only commits and cost a syscall per rebuild.
        if self.frame_time_ms >= self.next_memory_sample_ms {
            self.next_memory_sample_ms = self.frame_time_ms.saturating_add(1_000);
            let rss = Self::memory_rss_bytes();
            dirty |= (self.client_rss_bytes >> 20) != (rss >> 20);
            self.client_rss_bytes = rss;
        }
        dirty |= self.poll_history();
        dirty |= self.poll_attachments();
        dirty |= self.poll_media();
        dirty |= self.poll_queue_images();
        dirty |= self.scenery.tick(time_secs);
        if let Some(card) = &self.pending_approval {
            let now_ready = card.allow_ready(now_ms);
            if self.approval_guard_rendered_ready != now_ready || !now_ready {
                self.approval_guard_rendered_ready = now_ready;
                dirty = true;
            }
        } else {
            self.approval_guard_rendered_ready = false;
        }
        dirty
    }

    pub fn poll_supervisor(&mut self) -> bool {
        let changed = drain_notifications(self);
        if changed {
            self.leave_scenery_if_blocked();
        }
        self.ui_state.flush_if_due(self.now_ms());
        changed
    }

    pub fn handle_global_key(&mut self, ev: &KeyEvent, tx: &mut Tx) -> bool {
        if self.active_composer().is_composing()
            || self.welcome.auth_key_edit.is_composing()
            || self.aside_composing()
            || self.panels.filter.is_composing()
            || self.completion.filter.is_composing()
        {
            return false;
        }
        if !self.scenery.zen
            && !self.scenery.cinema()
            && !self.welcome.auth_prompt_open
            && !self.landscape_picker_open
        {
            if self.attachment_key(ev, tx) {
                return true;
            }
            if self.aside_key(ev, tx) {
                return true;
            }
            if self.panels.kind == panels::Panel::None && self.completion_key(ev, tx) {
                return true;
            }
            if self.reader_key(ev, tx) || self.panel_key(ev, tx) {
                return true;
            }
            if self.panels.kind != panels::Panel::None {
                return false;
            }
            if self.approval_key(ev, tx) {
                return true;
            }
            if self.delivery_key(ev, tx) {
                return true;
            }
            if tx.focused() == Some("composer-input") && !self.input_locked() && self.edit_key(ev) {
                return true;
            }
        }
        match match_shell_shortcut(ev, self.active_composer().is_composing()) {
            Some(ShellShortcut::ToggleSidebar) => {
                self.toggle_sidebar();
                true
            }
            Some(ShellShortcut::ToggleThinking) => {
                self.toggle_thinking_collapsed();
                true
            }
            Some(ShellShortcut::Escape) if self.landscape_picker_open => {
                self.landscape_picker_open = false;
                true
            }
            Some(ShellShortcut::Escape) if self.welcome.auth_prompt_open => {
                self.cancel_auth_prompt();
                true
            }
            Some(ShellShortcut::Escape) if self.scenery.zen || self.scenery.cinema() || self.scenery.drawer => {
                self.scene_key(ev, tx)
            }
            Some(ShellShortcut::Escape) if self.is_streaming => {
                self.abort_active_turn();
                true
            }
            _ => self.scene_key(ev, tx),
        }
    }

    pub fn view_entry(state: &Self, cx: &mut Cx<Self>) -> El {
        // Rune refreshes these preferences when Windows sends a settings change.
        // Never persist a system override as a change to this workspace's theme.
        state.high_contrast.set(cx.system_increased_contrast());
        state.reduced_transparency.set(cx.system_reduced_transparency());
        state.reduced_motion.set(cx.is_reduced_motion() || cx.system_reduced_motion());
        let tok = state.tokens();
        cx.focus_ring(2.0, 3.0, tok.accent);
        // The image viewer also covers the drag strip, even in a light workspace.
        cx.caption_color(if state.panels.kind == panels::Panel::Image { rune::Color::WHITE } else { tok.ink });
        cx.press_cursor(Cursor::Pointer);
        cx.disabled_cursor(Cursor::NotAllowed);
        state
            .build_shell_view_with_viewport(
                cx.env().scale,
                cx.window_focused(),
                cx.window_width(),
                cx.window_height(),
                cx.chrome_insets().trailing,
            )
            .children(state.completion_layer(&tok, || cx.caret("composer-input")))
    }

    pub fn build_shell_view(&self) -> El {
        self.build_shell_view_with_env(1.0, true)
    }
    pub fn build_shell_view_with_env(&self, scale: f32, focused: bool) -> El {
        self.build_shell_view_with_viewport(scale, focused, 1280.0, 820.0, 0.0)
    }
}
