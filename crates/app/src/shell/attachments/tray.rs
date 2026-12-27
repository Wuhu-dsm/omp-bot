//! One tile per editor pill, including failures. A failed read keeps the
//! original serial and position and never supplies message text or bytes.
use super::*;
use crate::shell::{composer::ComposerAttachments, tokens::ShellTokens};
use rune::{Color, El, PillStyle, SurfaceFit, TextStyle, col, el, icon, row, spacer, text};
use rune_kit::glyphs;

impl Entry {
    fn pill(&self, t: &ShellTokens, hot: bool) -> PillStyle {
        let (glyph, ink) = match self.data {
            Asset::Failed(_) => (&symbols::WARNING, t.err),
            Asset::Photo(..) => (&symbols::IMAGE, t.accent),
            _ => (&symbols::FILE_TEXT, t.accent),
        };
        let style = PillStyle::new().fg(ink).bg(Color::TRANSPARENT).radius(6.).pad_x(3.).margin_x(1.);
        // Rune dispatches inline pill presses on the text span. Keep the pasted
        // excerpt's number at its original caret hit position.
        let style = if matches!(self.data, Asset::Text(_)) { style } else { style.icon(glyph) };
        if hot { style.bg(ink.alpha(0.12)).ring(ink, 1.) } else { style }
    }

    fn content(&self, t: &ShellTokens, busy: bool) -> (El, String) {
        let n = self.serial;
        let mut face = el().size(36., 36.).center().shrink_by(0.).fill(t.hover).radius(7.);
        let mut mark = None;
        let mut tint = t.secondary;
        let mut hint = String::new();
        let title = self.name.rsplit(['/', '\\']).next().unwrap_or(&self.name);
        let detail = match &self.data {
            Asset::Failed(failure) => {
                face = face.child(icon(&symbols::WARNING, 15.).color(t.err));
                tint = t.err;
                hint = format!(" · {}", failure.advice);
                format!("#{n} · {}", failure.reason)
            }
            Asset::Pending => {
                face = face.child(icon(&symbols::IMAGE, 15.).color(t.secondary));
                format!("#{n} · 正在读取")
            }
            Asset::Photo(..) if busy => {
                face = face.child(icon(&symbols::IMAGE, 15.).color(t.secondary));
                format!("#{n} · 正在读取")
            }
            Asset::Photo(_, image) => {
                face = face.pixels_fit(image.pixels(), SurfaceFit::Fit);
                mark = Some(&symbols::IMAGE);
                image.size().map(|[w, h]| format!("{w} × {h}")).unwrap_or_else(|| "图片".into())
            }
            Asset::Text(body) => {
                let excerpt = body
                    .lines()
                    .take(4)
                    .map(|line| line.chars().take(10).collect::<String>())
                    .collect::<Vec<_>>()
                    .join("\n");
                face = face
                    .clip_soft(0.)
                    .child(text(excerpt).font(TextStyle::new(6., 400.).mono().lh(7.)).color(t.secondary));
                mark = Some(&symbols::FILE_TEXT);
                format!("+{} 行", body.lines().count())
            }
            Asset::Reference(value) => {
                face = face.child(icon(&glyphs::FILE_TEXT, 26.).color(t.secondary));
                let kind = if value.starts_with("@s:") { "密钥引用" } else { "文件" };
                format!("#{n} · {kind}")
            }
        };
        let heading = if let Some(glyph) = mark {
            row()
                .gap(5.)
                .items_center()
                .child(icon(glyph, 14.).color(t.accent))
                .child(text(format!("#{n}")).font(TextStyle::new(12., 600.).lh(16.)).color(t.accent))
        } else {
            text(title.to_owned()).font(TextStyle::new(13., 500.).lh(16.)).color(t.ink).min_w(0.).truncate()
        };
        let label = if mark.is_some() {
            format!("#{n} · {title} · {detail}")
        } else {
            format!("{title} · {detail}{hint}")
        };
        let copy = col()
            .min_w(0.)
            .shrink()
            .child(heading)
            .child(text(detail).font(TextStyle::new(12., 400.).lh(16.)).color(tint).min_w(0.).truncate());
        (row().min_w(0.).shrink().gap(8.).items_center().child(face).child(copy), label)
    }
}

impl OmpAppShell {
    pub(in crate::shell) fn interactive_pills(
        input: El,
        t: &ShellTokens,
        styles: HashMap<String, PillStyle>,
    ) -> El {
        input
            .pill_colors(t.picked, Some(t.accent))
            .pill_style(move |id| styles.get(id).copied().unwrap_or_default())
            .on_pill_press(|s: &mut Self, id, _, tx| {
                let Some(entry) = s.attachments.entries.get(id) else { return false };
                if matches!(entry.data, Asset::Failed(_)) {
                    let prefix = if entry.owner == s.active_session_id { "" } else { "aside-" };
                    tx.scroll_into_view_in(
                        "attachment-list",
                        format!("{prefix}attachment-error-{}", entry.serial),
                    );
                    tx.focus_when_shown(format!("{prefix}locate-attachment-{}", entry.serial), false);
                } else if matches!(entry.data, Asset::Pending) || s.attachments.decoding.contains(id) {
                    return false;
                } else {
                    s.inspect_attachment(id, tx);
                }
                true
            })
    }

    fn locate_failed(&mut self, id: &str, tx: &mut Tx) {
        let Some(entry) = self.attachments.entries.get(id) else { return };
        let owner = entry.owner.clone();
        let edit = self.draft_for(&owner);
        let pos = edit.pills().find_map(|(r, k)| (k == id).then_some(r));
        if let Some(r) = pos {
            edit.set_selection(r.start, r.end);
        }
        self.focus_owner(&owner, tx)
    }

    fn focus_owner(&self, owner: &str, tx: &mut Tx) {
        if owner == self.active_session_id { return_input(tx) } else { tx.focus_when_shown("aside-input", false) }
    }

    fn attachment_tile(&self, t: &ShellTokens, id: &str, item: &Entry, index: usize, compact: bool) -> El {
        let prefix = if item.owner == self.active_session_id { "" } else { "aside-" };
        let n = item.serial;
        let failed = matches!(item.data, Asset::Failed(_));
        let busy = self.attachments.decoding.contains(id) || matches!(item.data, Asset::Pending);
        let (content, label) = item.content(t, busy);
        let (hot, open, remove, owner) = (id.to_owned(), id.to_owned(), id.to_owned(), item.owner.clone());
        let (action, close) = if failed {
            (format!("{prefix}locate-attachment-{n}"), format!("{prefix}remove-attachment-error-{n}"))
        } else {
            let kind = if busy { "loading" } else { "preview" };
            (format!("{prefix}attachment-{kind}-{index}"), format!("{prefix}remove-attachment-{index}"))
        };
        let face = button(t, action.clone(), &label)
            .disabled(busy)
            .h(42.)
            .shrink()
            .min_w(0.)
            .pl(3.)
            .pr(10.)
            .radius(10.)
            .child(content)
            .on_press(
                move |s: &mut Self, tx: &mut Tx| {
                    if failed {
                        s.locate_failed(&open, tx)
                    } else {
                        s.inspect_attachment(&open, tx);
                        if s.panels.kind == Panel::Image {
                            s.attachments.return_to = Some(action.clone());
                        }
                    }
                },
            );
        let dismiss = button(t, close, &format!("移除附件 {n}"))
            .pin(None, Some(-5.), Some(-5.), None)
            .size(20., 20.)
            .radius(10.)
            .fill(t.popover)
            .border(1., t.border)
            .group_opacity(0., 1.)
            .child(icon(&glyphs::CLOSE, 11.).color(t.secondary))
            .on_press(move |s: &mut Self, tx: &mut Tx| {
                s.replace_attachment(&remove, "");
                s.focus_owner(&owner, tx)
            });
        let mut tile = row()
            .key(format!("attachment-{id}"))
            .hover_group()
            .shrink_by(0.)
            .max_w(if compact { 178. } else { 235. })
            .h(44.)
            .items_center()
            .px(1.)
            .radius(11.)
            .fill(t.control)
            .border(1., t.border)
            .hover_border(t.accent.alpha(0.41))
            .on_hover_change(move |s: &mut Self, inside, _| {
                if inside || s.attachments.hot.as_ref() == Some(&hot) {
                    s.attachments.hot = inside.then(|| hot.clone())
                }
            });
        if matches!(item.data, Asset::Photo(..)) {
            tile = tile.min_w(110.);
        }
        if failed {
            tile = tile.key(format!("{prefix}attachment-error-{n}")).role("group").label(&label)
        }
        tile.child(face).child(dismiss)
    }

    pub(in crate::shell) fn attachment_tray(&self, key: &str, t: &ShellTokens) -> ComposerAttachments {
        let main = key == self.active_session_id;
        let compact = !main || self.last_viewport_width.get() <= 490.;
        let mut dock = ComposerAttachments::default();
        let mut failed = Vec::new();
        let mut valid = 0;
        let mut tray = row()
            .key("attachment-list")
            .w_full()
            .min_w(0.)
            .h(56.)
            .px(6.)
            .items_center()
            .gap(if compact { 6. } else { 9. })
            .scroll_x()
            .scroll_x_wheel(true);
        if let Some(d) = self.drafts.get(key) {
            let mut error_bytes = 0;
            for (r, id) in d.pills() {
                let Some(item) = self.attachments.entries.get(id) else { continue };
                let hot = self.attachments.hot.as_deref() == Some(id);
                dock.styles.insert(id.to_owned(), item.pill(t, hot));
                tray = tray.child(self.attachment_tile(t, id, item, valid, compact));
                if matches!(item.data, Asset::Failed(_)) {
                    error_bytes += r.len();
                    failed.push(id.to_owned());
                } else {
                    valid += 1;
                }
            }
            dock.failed_only = !failed.is_empty() && valid == 0 && error_bytes == d.text.trim().len();
        }
        if !dock.styles.is_empty() {
            dock.tiles = Some(tray)
        }
        if !failed.is_empty() {
            let owner = key.to_string();
            let prefix = if main { "" } else { "aside-" };
            let guide = row()
                .key("attachment-warning")
                .w_full()
                .max_w(800.)
                .h(44.)
                .px(15.)
                .radius(16.)
                .gap(7.)
                .items_center()
                .fill(t.surface_card)
                .border(1., t.glass_border)
                .box_shadow(t.subtle_shadow())
                .child(icon(&symbols::WARNING, 14.).color(t.warn).shrink_by(0.))
                .child(text("失败的附件不会发送").font(t.label_style()).color(t.ink).min_w(0.).truncate())
                .child(spacer())
                .child(
                    button(t, format!("{prefix}dismiss-attachment-error"), "移除失败项")
                        .px(5.)
                        .child(text("移除失败项").font(t.label_style()).color(t.secondary))
                        .on_press(move |s: &mut Self, tx: &mut Tx| {
                            for id in failed.iter().rev() {
                                s.replace_attachment(id, "");
                            }
                            s.focus_owner(&owner, tx)
                        }),
                );
            dock.guide = Some(if t.high_contrast {
                guide.fill(t.stock)
            } else {
                guide.backdrop_blur(rune::BackdropBlur::new(20.))
            });
        }
        if main && self.attachments.hovering {
            dock.guide = Some(
                row()
                    .key("attachment-drop-target")
                    .h(52.)
                    .w_full()
                    .center()
                    .radius(12.)
                    .border(1.5, t.accent)
                    .fill(t.picked)
                    .child(text("松开以添加文件和图片").font(t.label_style()).color(t.accent)),
            );
        }
        dock
    }
}
