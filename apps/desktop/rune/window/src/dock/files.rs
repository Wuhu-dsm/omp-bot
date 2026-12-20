//! 工作区仅由宿主列举与读取。草稿的附件条只记住用户明确点选的相对路径。
use super::{actionable, mix, tween};
use crate::{
    State, controls,
    skin::{font, glyph, palette},
};
use rune::{El, Tx, col, el, row, text};

pub(crate) fn can_attach(s: &State, path: &str) -> bool {
    controls::active(s)
        && !controls::stopping(s)
        && !s.show_approval
        && !s.draft.is_composing()
        && s.ui.model_picker.is_none()
        && !path.is_empty()
        && !s.ui.attachments.iter().any(|file| file == path)
        && s.ui.files.iter().any(|file| file == path)
}

pub(crate) fn attach(s: &mut State, path: &str, tx: &mut Tx) -> bool {
    if !can_attach(s, path) {
        return false;
    }
    s.ui.attachments.push(path.into());
    super::dismiss(s, tx);
    tx.focus("editor", false);
    tx.scroll_into_view_in(
        "attachments",
        format!("attachment-{}", s.ui.attachments.len() - 1),
    );
    true
}

#[cfg(feature = "native")]
use crate::live::surface::draft_chips;

#[cfg(not(feature = "native"))]
fn draft_chips(_: &State) -> &[(String, String)] {
    &[]
}

pub(super) fn empty(s: &State) -> bool {
    s.ui.attachments.is_empty() && draft_chips(s).is_empty()
}

pub(super) fn strip(s: &State) -> El {
    let p = palette(s.ui.dark);
    let mut list = row()
        .key("attachments")
        .w_full()
        .h(47.)
        .scroll_x()
        .scroll_x_wheel(true)
        .gap(8.)
        .pl(2.)
        .pr(4.)
        .pt(5.)
        .pb(2.);
    // 原生标记和显式选择的本地文件共用外观。只有本地文件可移除或传给宿主。
    let files = s.ui.attachments.iter().map(|name| (name, None));
    let native = draft_chips(s)
        .iter()
        .map(|(name, detail)| (name, Some(detail.as_str())));
    for (index, (name, detail)) in files.chain(native).enumerate() {
        let icon = el()
            .size(28., 28.)
            .radius(6.)
            .center()
            .fill(mix(p.popover, p.violet, 0.15))
            .child(glyph("file-text", 16., mix(p.ink, p.violet, 0.53)));
        let available = detail.is_some() || s.ui.files.contains(name);
        let description = col()
            .grow(1.)
            .min_w(0.)
            .gap(1.)
            .child(
                text(name.clone())
                    .font(font(12., 560.).lh(15.))
                    .truncate()
                    .color(p.ink),
            )
            .child(
                text(detail.unwrap_or(if available {
                    "工作区文件"
                } else {
                    "文件已不可用"
                }))
                .font(font(11., 400.).lh(14.))
                .color(if available { p.secondary } else { p.pink }),
            );
        let mut item = row()
            .size(164., 40.)
            .key(format!("attachment-{index}"))
            .gap(7.)
            .pl(6.)
            .pr(12.)
            .center_y()
            .radius(8.)
            .border(1., p.line)
            .fill(p.control)
            .help(name.clone())
            .hover_group()
            .hover_motion(tween(s, 0.16), tween(s, 0.16))
            .child(icon)
            .child(description);
        if !s.read_only && detail.is_none() {
            let remove = el()
                .key(format!("remove-attachment-{index}"))
                .label(format!("移除 {name}"))
                .absolute(152., -4.)
                .size(16., 16.)
                .radius(8.)
                .center()
                .fill(if s.ui.dark {
                    mix(p.popover, p.ink, 0.08)
                } else {
                    p.popover
                })
                .border(1., p.border)
                .hover_fill(p.ink)
                .group_opacity(0., 1.)
                .hover_group_pointer()
                .child(glyph("close", 10., p.ink).group_color(p.popover));
            item = item.child(super::bound_press(
                actionable(s, remove, true).preserve_focus_on_press(true),
                name,
                move |s, tx, path| {
                    if !s.read_only
                        && !s.draft.is_composing()
                        && s.ui.attachments.get(index).is_some_and(|item| item == path)
                    {
                        s.ui.attachments.remove(index);
                        tx.focus("editor", false);
                    }
                },
            ));
        }
        list = list.child(item);
    }
    col()
        .w_full()
        .pb(8.)
        .child(list)
        .child(el().w_full().h(1.).mt(8.).fill(p.line))
}
