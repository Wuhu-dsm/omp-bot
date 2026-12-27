use super::*;
use crate::shell::tokens::ShellTokens;
use rune::{El, TextStyle, col, row, spacer, text, text_input};

impl OmpAppShell {
    pub(super) fn inspect_attachment(&mut self, id: &str, tx: &mut Tx) {
        let Some(entry) = self.attachments.entries.get(id) else { return };
        let aside = entry.owner != self.active_session_id;
        self.attachments.selected = id.into();
        match &entry.data {
            Asset::Text(body) => {
                let body = body.clone();
                self.show_panel(Panel::Capsule, tx);
                self.panels.filter = TextEdit::new(body).with_line_home_end(true);
                tx.focus_when_shown("capsule-edit", false)
            }
            Asset::Photo(..) => {
                let mut photos = Vec::new();
                let mut page = 0;
                if let Some(d) = self.drafts.get(&entry.owner) {
                    for (_, key) in d.pills() {
                        if let Some(Entry { data: Asset::Photo(p, image), .. }) = self.attachments.entries.get(key)
                        {
                            if key == id {
                                page = photos.len()
                            }
                            photos.push((p.name.clone(), image.clone()));
                        }
                    }
                }
                self.preview_images(photos, page, tx);
            }
            Asset::Reference(value) => {
                let value = value.clone();
                self.show_panel(Panel::Reference, tx);
                self.panels.filter = TextEdit::new(value);
            }
            _ => return,
        }
        self.panels.return_to_aside = aside;
    }

    fn save_capsule(&mut self, expand: bool, tx: &mut Tx) {
        let id = self.attachments.selected.clone();
        let value = std::mem::take(&mut self.panels.filter.text);
        if expand || value.is_empty() {
            self.replace_attachment(&id, &value)
        } else if let Some(item) = self.attachments.entries.get_mut(&id) {
            item.data = Asset::Text(value)
        }
        self.close_panel(tx)
    }

    pub(in crate::shell) fn attachment_panel(&self, t: &ShellTokens, height: f32) -> Option<El> {
        Some(match self.panels.kind {
            Panel::Vision => dialog(
                t,
                "vision-prompt",
                "当前模型不支持图片",
                410.,
                col()
                    .gap(15.)
                    .w_full()
                    .child(
                        text("可以保留原草稿，或选择支持图片的模型。")
                            .font(t.body_style())
                            .color(t.secondary)
                            .wrap(),
                    )
                    .child(
                        row()
                            .gap(8.)
                            .w_full()
                            .justify_end()
                            .child(action(t, "keep-draft", "保留草稿", false).on_press(Self::close_panel))
                            .child(action(t, "choose-vision", "选择模型", true).on_press(
                                |s: &mut Self, tx: &mut Tx| {
                                    s.close_panel(tx);
                                    s.open_models(tx)
                                },
                            )),
                    ),
            ),
            Panel::Reference => dialog(
                t,
                "attachment-reference",
                "文件引用",
                460.,
                text(self.panels.filter.text.clone()).font(t.body_style()).color(t.ink).wrap(),
            ),
            Panel::Secret => {
                let v = self.attachments.secret.as_ref()?.value.0.trim();
                let count = v.chars().count();
                let mask = if count > 10 {
                    let front: String = v.chars().take(3).collect();
                    let end: String = v.chars().skip(count - 3).collect();
                    format!("{front}••••••••••••{end}  ·  {count} 字符")
                } else {
                    format!("••••••  ·  {count} 字符")
                };
                let body = col()
                    .w_full()
                    .gap(12.)
                    .child(text(mask).font(TextStyle::new(15., 600.)).color(t.accent).truncate())
                    .child(
                        field(t, "secret-name", &self.panels.filter, "密钥名称，留空仅在本会话临时保护")
                            .autofocus()
                            .on_edit(|s: &mut Self| &mut s.panels.filter)
                            .on_submit(|s: &mut Self, tx: &mut Tx| s.protect(false, tx)),
                    )
                    .child(
                        row()
                            .items_center()
                            .w_full()
                            .gap(8.)
                            .flex_wrap()
                            .child(
                                action(t, "secret-plain", "不是密钥，直接贴原文", false)
                                    .help("直接贴原文 (Esc)")
                                    .on_press(|s: &mut Self, tx: &mut Tx| s.protect(true, tx)),
                            )
                            .child(spacer())
                            .child(
                                action(t, "secret-protect", "保护密钥", true)
                                    .on_press(|s: &mut Self, tx: &mut Tx| s.protect(false, tx)),
                            ),
                    );
                dialog(t, "secret-prompt", "检测到可能的密钥", 478., body)
            }
            Panel::Capsule => {
                let input = text_input(&self.panels.filter, t.composer_style())
                    .w_full()
                    .h((height - 238.).clamp(108., 410.))
                    .key("capsule-edit")
                    .label("编辑粘贴文本")
                    .autofocus()
                    .px(12.)
                    .py(12.)
                    .fill(t.stock)
                    .color(t.ink)
                    .radius(10.)
                    .caret(t.accent, t.picked)
                    .on_edit(|s: &mut Self| &mut s.panels.filter);
                dialog(
                    t,
                    "capsule-preview",
                    "粘贴文本",
                    640.,
                    col().w_full().gap(10.).child(input).child(
                        row()
                            .w_full()
                            .gap(8.)
                            .justify_end()
                            .child(
                                action(t, "capsule-expand", "展开到正文", false)
                                    .on_press(|s: &mut Self, tx: &mut Tx| s.save_capsule(true, tx)),
                            )
                            .child(
                                action(t, "capsule-save", "保存", true)
                                    .on_press(|s: &mut Self, tx: &mut Tx| s.save_capsule(false, tx)),
                            ),
                    ),
                )
            }
            Panel::Image => return self.image_viewer(t, height),
            _ => return None,
        })
    }
}
