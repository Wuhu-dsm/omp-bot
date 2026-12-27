mod figures;
use rune::{El, Key, KeyEvent, ScrollSpec, Tx, col, row, spacer, text};
use rune_edit::TextEdit;

use super::{OmpAppShell, tokens::ShellTokens, widgets::*};

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum Panel {
    #[default]
    None,
    Shortcuts,
    History,
    Sessions,
    Reading,
    Links,
    Usage,
    Context,
    Image,
    Vision,
    Secret,
    Capsule,
    Reference,
    Topics,
    Inject,
    Takeover,
}

#[derive(Default)]
pub(super) struct Panels {
    pub kind: Panel,
    pub filter: TextEdit,
    pub selected: usize,
    pub return_to_aside: bool,
    request: Option<String>,
    figures: serde_json::Value,
    category: Option<usize>,
    hovered: Option<usize>,
}

const SHORTCUTS: &[(&str, &str)] = &[
    ("发送 / 换行", "Enter / Shift+Enter"),
    ("换行", "Ctrl+J"),
    ("移动一个词 / 选择", "Ctrl+← → / 加 Shift"),
    ("向前 / 向后查找字符", "Ctrl+] / Ctrl+Alt+]"),
    ("删除前一个词 / 删至行首", "Ctrl+W / Ctrl+U"),
    ("粘回 / 循环粘回", "Ctrl+Y / Alt+Y"),
    ("撤销 / 重做", "Ctrl+Z / Ctrl+Shift+Z"),
    ("原样粘贴", "Ctrl+Shift+V"),
    ("提示历史 / 还原", "Ctrl+R / Esc"),
    ("展开或收起侧栏 / 切换会话", "Ctrl+B / Ctrl+K"),
    ("搜索正文 / 链接", "Alt+/ / Alt+O"),
    ("展开或收起思考", "Ctrl+T"),
    ("重试 / 中断", "F5 或 Alt+R / Esc"),
    ("快捷键帮助", "F1"),
];

impl OmpAppShell {
    pub(crate) fn show_panel(&mut self, kind: Panel, tx: &mut Tx) {
        self.panels = Panels { kind, ..Panels::default() };
        if matches!(kind, Panel::Context | Panel::Usage) {
            self.request_figures(kind)
        }
        if kind == Panel::History {
            self.fetch_history()
        }
        tx.focus_when_shown(
            match kind {
                Panel::Reading => "reader-search",
                Panel::Takeover => "cancel-takeover",
                Panel::History => "history-search",
                Panel::Sessions => "session-search",
                _ => "dialog-close",
            },
            false,
        );
    }

    pub(crate) fn close_panel(&mut self, tx: &mut Tx) {
        if self.panels.kind == Panel::Reading {
            self.end_search(tx)
        }
        if self.panels.kind == Panel::Links {
            self.clear_link_hints()
        }
        let mut origin = self.panels.return_to_aside.then(|| "aside-input".to_owned());
        if self.panels.kind == Panel::Secret {
            self.drop_secret();
        }
        if self.panels.kind == Panel::Image {
            self.attachments.preview.clear();
            tx.set_color_scheme(self.color_scheme());
            origin = self.attachments.return_to.take().or(origin);
        }
        self.panels = Panels::default();
        if let Some(key) = origin { tx.focus_when_shown(key, false) } else { return_input(tx) }
    }

    fn options(&self) -> Vec<(String, String)> {
        let q = self.panels.filter.text.trim().to_lowercase();
        if self.panels.kind == Panel::Sessions {
            self.session_items
                .iter()
                .filter(|s| s.summary.title.to_lowercase().contains(&q))
                .map(|s| (s.summary.session_id.clone(), s.summary.title.clone()))
                .collect()
        } else {
            self.user_prompts()
                .filter(|s| s.to_lowercase().contains(&q))
                .take(100)
                .map(|s| (String::new(), s.to_owned()))
                .collect()
        }
    }

    fn user_prompts(&self) -> impl Iterator<Item = &str> {
        self.active_turns
            .iter()
            .rev()
            .filter(|t| t.role == "user")
            .map(|t| t.preview_text.as_str())
            .filter(|t| !t.is_empty())
    }

    pub(super) fn prompts(&self) -> Vec<String> {
        self.user_prompts().take(500).map(str::to_owned).collect()
    }

    fn choose_option(&mut self, index: usize, tx: &mut Tx) {
        let Some((id, body)) = self.options().get(index).cloned() else { return };
        if self.panels.kind == Panel::Sessions {
            if let Some(item) = self.session_items.iter().find(|s| s.summary.session_id == id) {
                let root = item.summary.root_id.clone();
                self.select_sidebar_session(&root, &id)
            }
        } else if self.panels.kind == Panel::History && !self.input_locked() {
            let edit = self.active_composer_mut();
            edit.replace_text_recorded(body);
            edit.set_caret(edit.text.len());
        }
        self.close_panel(tx)
    }

    pub(super) fn panel_key(&mut self, e: &KeyEvent, tx: &mut Tx) -> bool {
        let p = self.panels.kind;
        if p != Panel::None {
            if self.panels.filter.is_composing() {
                return false;
            }
            if e.key == Key::Escape {
                self.close_panel(tx);
                return true;
            }
            if p == Panel::Reading {
                return self.search_key(e, tx);
            }
            if matches!(p, Panel::History | Panel::Sessions) {
                match e.key {
                    Key::Up | Key::Down => {
                        let n = self.options().len().max(1);
                        let off = if e.key == Key::Up { n - 1 } else { 1 };
                        self.panels.selected = (self.panels.selected + off) % n;
                        tx.scroll_into_view(format!("choice-{}", self.panels.selected));
                        return true;
                    }
                    Key::Enter => {
                        self.choose_option(self.panels.selected, tx);
                        return true;
                    }
                    _ => {}
                }
            }
            return false;
        }
        if e.mods.alt && letter(e, '/') {
            self.open_search(tx);
            return true;
        }
        let primary = e.mods.cmd || e.mods.ctrl;
        let next = if e.key == Key::Function(1) {
            Panel::Shortcuts
        } else if primary && !e.mods.alt && letter(e, 'r') && !self.input_locked() {
            Panel::History
        } else if primary && !e.mods.alt && letter(e, 'k') {
            Panel::Sessions
        } else if e.mods.alt && letter(e, 'l') {
            self.turn_version = self.turn_version.wrapping_add(1);
            tx.set_color_scheme(self.color_scheme());
            tx.settle_keep_scroll();
            return true;
        } else {
            return false;
        };
        self.show_panel(next, tx);
        true
    }

    fn takeover_panel(&self, t: &ShellTokens) -> El {
        let session_id = self.active_session_id.clone();
        let gate = self.windows.get(&self.active_window_id).cloned();
        let controls = row().w_full().gap(8.).items_center()
            .child(spacer())
            .child(action(t, "cancel-takeover", "取消", false).on_press(Self::close_panel))
            .child(action(t, "confirm-takeover", "确认接管", true)
                .disabled(self.needs_reconcile || !self.read_only)
                .on_press(move |s: &mut Self, tx: &mut Tx| {
                    if !s.read_only || s.needs_reconcile || s.panels.kind != Panel::Takeover
                        || session_id != s.active_session_id || gate.is_none()
                        || gate.as_ref() != s.windows.get(&s.active_window_id)
                    {
                        return;
                    }
                    s.close_panel(tx);
                    let cmd = omp_protocol::SupervisorCommand::ReopenForEdit {
                        session_id: session_id.clone(), root_id: s.active_root_id.clone(),
                    };
                    if let Err(e) = s.boundary.send_command(cmd) {
                        s.last_error = Some(e);
                    }
                }));
        let body = col().w_full().gap(14.)
            .child(text("将重新检查会话文件。如果其他进程仍在写入，会话将保持只读。草稿会保留，接管后不会自动发送。")
                .font(t.label_style()).color(t.secondary).w_full().wrap())
            .child(controls);
        dialog(t, "takeover-dialog", "在此窗口接管编辑？", 468., body)
    }

    pub(super) fn panel_view(&self, t: &ShellTokens, height: f32) -> Option<El> {
        let panel = self.panels.kind;
        let list = || {
            col().w_full().min_h(0.).max_h((height - 205.).clamp(100., 420.)).gap(3.).scroll(ScrollSpec::default())
        };
        let (key, title, body) = match panel {
            Panel::None => return None,
            Panel::Takeover => return Some(self.takeover_panel(t)),
            Panel::Topics => return Some(self.topics_panel(t, height)),
            Panel::Inject => return Some(self.inject_panel(t, height)),
            Panel::Image | Panel::Vision | Panel::Secret | Panel::Capsule | Panel::Reference => {
                return self.attachment_panel(t, height);
            }
            Panel::Links => return Some(self.link_panel(t, height)),
            Panel::Reading => return Some(self.search_view(t, height)),
            Panel::Shortcuts => {
                let mut body = list();
                for &(desc, keys) in SHORTCUTS {
                    body = body.child(pair(t, desc, keys))
                }
                ("shortcut-help", "快捷键", body)
            }
            Panel::History | Panel::Sessions => {
                let (name, title) = if panel == Panel::Sessions {
                    ("session-search", "切换会话")
                } else {
                    ("history-search", "提示历史")
                };
                let input = field(t, name, &self.panels.filter, "输入关键词筛选")
                    .autofocus()
                    .on_edit(|s: &mut Self| &mut s.panels.filter)
                    .on_input_change(|s: &mut Self, _| s.panels.selected = 0);
                let mut results = list().key("choices");
                let options = self.options();
                if options.is_empty() {
                    results = results.child(text("没有匹配项").font(t.label_style()).color(t.muted).py(20.))
                }
                for (i, (_, label)) in options.into_iter().enumerate() {
                    let selected = i == self.panels.selected;
                    results = results.child(
                        button(t, format!("choice-{i}"), &label)
                            .w_full()
                            .h(32.)
                            .px(9.)
                            .fill(if selected { t.picked } else { rune::Color::TRANSPARENT })
                            .a11y_selected(selected)
                            .on_press(move |s: &mut Self, tx: &mut Tx| s.choose_option(i, tx))
                            .child(
                                text(label.replace('\n', " "))
                                    .font(t.label_style())
                                    .color(t.ink)
                                    .w_full()
                                    .truncate(),
                            ),
                    );
                }
                ("input-history", title, col().w_full().gap(8.).child(input).child(results))
            }
            Panel::Context | Panel::Usage => return Some(self.figures(t, height)),
        };
        Some(dialog(t, key, title, 476., body))
    }
}

fn pair(t: &ShellTokens, label: &str, val: &str) -> El {
    row()
        .w_full()
        .h(28.)
        .shrink_by(0.)
        .items_center()
        .gap(8.)
        .child(text(label).font(t.label_style()).color(t.secondary).shrink().truncate())
        .child(spacer())
        .child(text(val).font(t.mono_style()).color(t.ink).shrink_by(0.))
}
