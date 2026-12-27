use super::*;

impl OmpAppShell {
    pub(super) fn adjust_level(&mut self, up: bool) {
        let c = &mut self.completion;
        let Some(item) = c.items.get(c.selected) else { return };
        let n = item.levels.len();
        if n == 0 {
            return;
        }
        let i = c.level.unwrap_or(0);
        c.level = Some(if up { (i + 1).min(n - 1) } else { i.saturating_sub(1) });
    }

    pub(in crate::shell) fn completion_key(&mut self, e: &KeyEvent, tx: &mut Tx) -> bool {
        if self.input_locked() {
            self.close_completion();
            return false;
        }
        if e.mods.alt && letter(e, 'p') {
            self.open_models(tx);
            return true;
        }
        let c = &self.completion;
        if c.kind == Kind::Closed {
            if c.ghost.is_some() && tx.focused() == Some("composer-input") {
                let accept = matches!(e.key, Key::Tab | Key::Right)
                    && !e.mods.shift
                    && !e.mods.alt
                    && !e.mods.cmd
                    && !e.mods.ctrl;
                self.finish_ghost(accept, e.key == Key::Tab);
                return accept || e.key == Key::Escape;
            }
            return false;
        }
        if c.kind != Kind::Model
            && (c.stamp != Stamp::at(self.active_composer())
                || tx.focused() != Some("composer-input") && !c.model_picker())
        {
            self.close_completion();
            return false;
        }
        if self.panels.filter.is_composing() || c.filter.is_composing() {
            return false;
        }
        match e.key {
            Key::Escape => {
                self.close_completion();
                return_input(tx)
            }
            Key::Tab if c.kind == Kind::Reference => {
                self.change_scope((c.scope + if e.mods.shift { 6 } else { 1 }) % 7, tx)
            }
            Key::Up | Key::Down | Key::PageUp | Key::PageDown => {
                let visible = c.visible();
                let n = visible.len();
                if n == 0 {
                    return true;
                }
                let step = if matches!(e.key, Key::PageUp | Key::PageDown) { 10.min(n - 1) } else { 1 };
                let off = if matches!(e.key, Key::Up | Key::PageUp) { n - step } else { step };
                let pos = visible.iter().position(|&i| i == c.selected).unwrap_or(0);
                let i = visible[(pos + off) % n];
                self.completion.selected = i;
                self.completion.level = None;
                tx.scroll_into_view_in("completion-list", format!("completion-item-{i}"));
            }
            Key::Left | Key::Right if e.mods.shift && c.scope == 1 => self.adjust_level(e.key == Key::Right),
            Key::Left if c.kind == Kind::Command && c.query.contains(' ') => {
                let d = self.active_composer_mut();
                if let Some(pos) = d.text.find(' ') {
                    d.set_selection(pos, d.focus);
                    d.insert("");
                }
                self.composer_changed()
            }
            Key::Enter
                if c.kind == Kind::Command && c.query.contains(' ') && c.items.is_empty() && c.error.is_none() =>
            {
                if !self.unavailable(self.active_composer().text.trim()) {
                    self.close_completion();
                    self.submit_ui(tx)
                }
            }
            Key::Enter | Key::Tab => {
                if c.error.is_some() {
                    self.lookup_completion()
                } else {
                    self.pick(c.selected, e.key == Key::Enter, tx)
                }
            }
            _ => return false,
        }
        true
    }
}
