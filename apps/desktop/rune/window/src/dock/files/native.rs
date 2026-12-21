use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    sync::Arc,
};

#[cfg(windows)]
#[path = "../../../../../src/attachments/policy.rs"]
mod policy;

#[cfg(windows)]
pub(crate) const IMAGE_LIMIT: usize = policy::IMAGE_LIMIT as usize;
#[cfg(not(windows))]
pub(crate) const IMAGE_LIMIT: usize = 20 * 1024 * 1024;

pub(super) enum Source {
    Known(String),
    Path(PathBuf),
    Clipboard(Vec<u8>),
}

#[derive(Clone, PartialEq)]
struct Scope {
    binding: Value,
    surface: Value,
    editor: Value,
}

impl Scope {
    fn capture(s: &State) -> Self {
        Self {
            binding: s.live.binding.clone(),
            surface: s.live.surface.clone(),
            editor: s.live.editor.clone(),
        }
    }
}

struct Sent {
    request: u64,
    image: Option<rune::Image>,
}

#[derive(Default)]
pub(super) struct Import {
    scope: Option<Scope>,
    sent: Option<Sent>,
    queue: VecDeque<Source>,
    serial: u64,
    nonvisual: bool,
    cursor: Option<(String, usize)>,
    replace: Option<std::ops::Range<usize>>,
    pub(super) errors: Vec<String>,
}

impl Import {
    pub(super) fn busy(&self) -> bool {
        self.sent.is_some() || !self.queue.is_empty()
    }
}

fn cache(view: &mut View) -> &rune::ImageCache {
    view.cache
        .get_or_insert_with(|| rune::ImageCache::new(Arc::new(|| {})))
}

fn load(view: &mut View, bytes: Vec<u8>) -> Option<rune::Image> {
    if bytes.len() > IMAGE_LIMIT {
        return None;
    }
    Some(
        cache(view).load_with_limits(
            bytes,
            rune::ImageLimits::new()
                .with_max_encoded_bytes(IMAGE_LIMIT as u64)
                .with_max_alloc(128 * 1024 * 1024)
                .with_first_frame_only(true),
        ),
    )
}

fn decode(view: &mut View, encoded: &str) -> Option<rune::Image> {
    if encoded.len() > 4 * IMAGE_LIMIT.div_ceil(3) {
        return None;
    }
    load(view, STANDARD.decode(encoded).ok()?)
}

fn report(s: &mut State, name: &str, reason: &str) {
    let errors = &mut s.ui.attachment_view.native.errors;
    if errors.len() == 32 {
        errors.remove(0);
    }
    errors.push(format!("{name}：{reason}"));
}

fn name(path: &Path) -> &str {
    path.file_name().and_then(|n| n.to_str()).unwrap_or("文件")
}

#[cfg(windows)]
fn read(path: &Path, pictures: Option<bool>) -> Result<(String, Vec<u8>), &'static str> {
    use std::io::Read;
    let kind = policy::kind(name(path))
        .ok_or("不支持此文件类型。请使用普通文本或 PNG、JPEG、GIF、WebP 图片。")?;
    if kind.image() && pictures == Some(false) {
        return Err("当前模型不支持图片。");
    }
    let _guards = policy::directories(path.parent().ok_or("路径不可用。")?)
        .map_err(|_| "不是本地普通文件。")?;
    let (file, stamp) = policy::regular(path).map_err(|_| "文件不可读或不是普通文件。")?;
    if stamp.size > kind.cap() {
        return Err(if kind.image() {
            "图片超过 20 MiB。"
        } else {
            "文本文件超过 5 MiB。"
        });
    }
    let mut bytes = Vec::with_capacity(stamp.size as usize);
    file.take(kind.cap() + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "无法读取文件。")?;
    if stamp.size != bytes.len() as u64 {
        return Err("文件在读取时变化，请重新选择。");
    }
    Ok((name(path).to_owned(), bytes))
}

#[cfg(not(windows))]
fn read(_: &Path, _: Option<bool>) -> Result<(String, Vec<u8>), &'static str> {
    Err("此版本仅在 Windows 读取系统选择的文件。")
}

pub(super) fn enqueue(s: &mut State, source: Source, tx: &mut Tx) {
    enqueue_all(s, std::iter::once(source), tx);
}

pub(crate) fn replace_on_pick(s: &mut State, range: std::ops::Range<usize>) {
    if s.ui.attachment_view.native.sent.is_some() {
        s.ui.attachment_view.native.replace = Some(range);
    }
}

fn enqueue_all(s: &mut State, sources: impl IntoIterator<Item = Source>, tx: &mut Tx) {
    if !available(s) || !s.live.is_client() || !s.live.editor.is_string() {
        return;
    }
    let scope = Scope::capture(s);
    let native = &mut s.ui.attachment_view.native;
    if !native.busy() {
        native.errors.clear();
        native.scope = Some(scope);
        native.cursor = Some((s.draft.text.clone(), s.draft.focus));
    }
    let initial = native.queue.len();
    for source in sources {
        if native.queue.len() - initial == 32 {
            report(s, "附件", "一次最多添加 32 项，请分批选择其余文件。");
            break;
        }
        native.queue.push_back(source);
    }
    advance(s, tx);
}

fn advance(s: &mut State, tx: &mut Tx) {
    let scope = Scope::capture(s);
    if s.ui.attachment_view.native.scope.as_ref() != Some(&scope) || !available(s) {
        cancel_pending(s);
        return;
    }
    if s.ui.attachment_view.native.sent.is_some() {
        return;
    }
    let mut withheld_images = false;
    while let Some(item) = s.ui.attachment_view.native.queue.pop_front() {
        let item = match item {
            Source::Path(path) => {
                if image_name(name(&path)) && s.ui.attachment_view.pictures == Some(false) {
                    withheld_images = true;
                    report(s, name(&path), "当前模型不支持图片。");
                    continue;
                }
                if path.parent() == s.ui.workspace_dir.as_deref()
                    && s.ui.files.iter().any(|item| item == name(&path))
                {
                    (name(&path).to_owned(), None)
                } else {
                    match read(&path, s.ui.attachment_view.pictures) {
                        Ok((name, bytes)) => (name, Some(bytes)),
                        Err(reason) => {
                            report(s, name(&path), reason);
                            continue;
                        }
                    }
                }
            }
            Source::Clipboard(bytes) => ("剪贴板图片.png".to_owned(), Some(bytes)),
            Source::Known(name) => (name, None),
        };
        let (name, data) = item;
        if image_name(&name) && s.ui.attachment_view.pictures == Some(false) {
            withheld_images = true;
            report(s, &name, "当前模型不支持图片。");
            continue;
        }
        if withheld_images {
            s.ui.attachment_view.native.nonvisual = true;
        }
        let encoded = data.as_ref().map(|bytes| STANDARD.encode(bytes));
        let image = if image_name(&name) {
            data.and_then(|bytes| load(&mut s.ui.attachment_view, bytes))
        } else {
            None
        };
        let native = &mut s.ui.attachment_view.native;
        native.serial += 1;
        let request = native.serial;
        native.sent = Some(Sent { request, image });
        let mut intent = json!({"kind":"intent","window":"main","binding":scope.binding,
            "event":{"ev":"desktop-files","sf":scope.surface,"id":scope.editor,"request":request,
                "items":[{"name":name}]}});
        if let Some(encoded) = encoded {
            intent["event"]["items"][0]["data"] = Value::String(encoded);
        }
        crate::live::emit(intent);
        return;
    }
    let native = &mut s.ui.attachment_view.native;
    native.cursor = None;
    native.replace = None;
    if std::mem::take(&mut native.nonvisual) || withheld_images {
        nonvisual(s, tx);
    }
}

pub(crate) fn cancel_pending(s: &mut State) {
    let view = &mut s.ui.attachment_view;
    view.native.scope = None;
    view.native.sent = None;
    view.native.queue.clear();
    view.native.cursor = None;
    view.native.replace = None;
    view.native.nonvisual = false;
    view.hover = false;
}

#[cfg(windows)]
fn dialog(owner: usize, folder: Option<PathBuf>) -> Result<Vec<PathBuf>, &'static str> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use windows_sys::Win32::UI::Controls::Dialogs::*;

    let directory = folder.map(|p| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>());
    let mut paths = vec![0u16; 32768];
    let mut open = OPENFILENAMEW {
        lStructSize: size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: owner as _,
        lpstrTitle: windows_sys::core::w!("选择要添加的文件"),
        lpstrInitialDir: directory.as_ref().map_or(std::ptr::null(), |d| d.as_ptr()),
        lpstrFile: paths.as_mut_ptr(),
        nMaxFile: paths.len() as u32,
        Flags: OFN_EXPLORER
            | OFN_ALLOWMULTISELECT
            | OFN_ENABLESIZING
            | OFN_FILEMUSTEXIST
            | OFN_PATHMUSTEXIST
            | OFN_HIDEREADONLY
            | OFN_DONTADDTORECENT
            | OFN_NOCHANGEDIR
            | OFN_NODEREFERENCELINKS,
        ..Default::default()
    };
    // 对话框返回前，目录和多选缓冲区始终有效。不让模态消息循环重入 Rune 事件处理。
    if unsafe { GetOpenFileNameW(&mut open) } == 0 {
        return match unsafe { CommDlgExtendedError() } {
            0 => Ok(Vec::new()),
            FNERR_BUFFERTOOSMALL => Err("所选路径过长，请分批选择。"),
            _ => Err("无法打开系统选文件窗口。"),
        };
    }
    let mut parts = paths
        .split(|&ch| ch == 0)
        .take_while(|part| !part.is_empty())
        .map(std::ffi::OsString::from_wide);
    let root = PathBuf::from(parts.next().ok_or("未取得所选文件。")?);
    let Some(first) = parts.next() else {
        return Ok(vec![root]);
    };
    Ok(std::iter::once(first)
        .chain(parts)
        .map(|file| root.join(file))
        .collect())
}

#[cfg(windows)]
pub(crate) fn pick(s: &mut State, tx: &mut Tx) {
    if !available(s) || !s.live.is_client() || !tx.window_visible() {
        return;
    }
    let Some((app, window)) = s.live.window.clone() else {
        return;
    };
    let Some(owner) = window.native_window() else {
        return;
    };
    let scope = Scope::capture(s);
    let folder = s.ui.workspace_dir.clone();
    super::super::dismiss(s, tx);
    let task = std::thread::Builder::new().spawn(move || {
        // 锁定版 rune-window 的 Win32 后端用 HWND 作 WindowId。保留原窗，重建后丢弃旧回执。
        let result = dialog(u64::from(owner.id()) as usize, folder);
        app.update(move |s, tx| {
            // 全屏文件框刚关闭时，Rune 仍可能把被遮挡的原窗算作不可见。
            if owner.is_visible() != Some(true)
                || owner.is_minimized() != Some(false)
                || scope != Scope::capture(s)
                || !available(s)
                || !window
                    .native_window()
                    .is_some_and(|current| Arc::ptr_eq(&current, &owner))
            {
                return;
            }
            tx.focus("editor", false);
            match result {
                Ok(paths) if !paths.is_empty() => {
                    enqueue_all(s, paths.into_iter().map(Source::Path), tx)
                }
                Ok(_) => (),
                Err(reason) => report(s, "附件", reason),
            }
        });
    });
    if task.is_err() {
        report(s, "附件", "无法启动文件选择器。");
    }
}

#[cfg(not(windows))]
pub(crate) fn pick(s: &mut State, tx: &mut Tx) {
    super::super::dismiss(s, tx);
    report(s, "附件", "此版本仅在 Windows 选择系统文件。");
}

pub(crate) fn clipboard(s: &mut State, content: &rune::ClipboardContent, tx: &mut Tx) -> bool {
    if !s.live.is_client() {
        return false;
    }
    if let Some(image) = content.image() {
        if available(s) {
            if s.ui.attachment_view.pictures == Some(false) {
                nonvisual(s, tx);
            } else if image.png().len() > IMAGE_LIMIT {
                report(s, "剪贴板图片", "图片超过 20 MiB。");
            } else {
                enqueue(s, Source::Clipboard(image.png().to_vec()), tx);
            }
        }
        return true;
    }
    if !content.files().is_empty() {
        if available(s) {
            enqueue_all(s, content.files().iter().cloned().map(Source::Path), tx);
        }
        return true;
    }
    if available(s)
        && content.text().is_empty()
        && content
            .offered_types()
            .iter()
            .any(|mime| mime.starts_with("image/"))
    {
        report(s, "剪贴板图片", "图片无法解码。请另存为 PNG 后从加号添加。");
        return true;
    }
    false
}

pub(crate) fn drop_target(s: &State, node: El) -> El {
    if !available(s) || !s.live.is_client() {
        return node;
    }
    let node = if s.ui.attachment_view.hover {
        const UPLOAD: Icon = Icon {
            name: "attachment-upload",
            view: 24.,
            body: r#"<path d="M12 16V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>"#,
        };
        let p = palette(s.ui.dark);
        node.child(
            el().key("file-drop-highlight")
                .pin(Some(3.), Some(3.), Some(3.), Some(3.))
                .radius(20.)
                .border(1.5, p.active)
                .border_dash(4., 3.)
                .inert(),
        )
        .child(
            glass(
                row().h(35.).px(12.).gap(6.).center_y(),
                s.ui.frost(),
                113.,
                18.,
                Glass::Card,
            )
            .absolute(11., -44.)
            .raise()
            .inert()
            .child(icon(&UPLOAD, 14.).color(p.secondary))
            .child(
                text("松开即可添加")
                    .font(font(13., 400.).lh(19.5))
                    .color(p.ink),
            ),
        )
    } else {
        node
    };
    node.on_drop_hover(|s: &mut State, over, _| s.ui.attachment_view.hover = over)
        .on_drop_files(|s: &mut State, paths, tx| {
            s.ui.attachment_view.hover = false;
            enqueue_all(s, paths.iter().cloned().map(Source::Path), tx);
        })
}

pub(crate) fn bind(s: &mut State, tx: &mut Tx, data: &Value) {
    let mut pictures = false;
    if let Some(enabled) = data["pictures"].as_bool() {
        let view = &mut s.ui.attachment_view;
        pictures = view.pictures == Some(true)
            && !enabled
            && s.ui.attachments.iter().any(|id| image_name(id));
        view.pictures = Some(enabled);
    }
    if data["files_recheck"] == true {
        for file in s.ui.attachment_view.files.values_mut() {
            file.invalid = Some("连接已重建。点击附件重新核验。".into());
        }
    }
    let scope = Scope::capture(s);
    if s.ui
        .attachment_view
        .native
        .scope
        .as_ref()
        .is_some_and(|prior| *prior != scope)
    {
        cancel_pending(s);
    }
    if pictures {
        nonvisual(s, tx);
    }
    if s.read_only || s.show_approval {
        s.ui.attachment_view.viewer = None;
        s.ui.attachment_view.nonvisual = false;
    }
    let view = &mut s.ui.attachment_view;
    for blob in data["image_blobs"].as_array().into_iter().flatten() {
        let (Some(id), Some(encoded)) = (blob["id"].as_str(), blob["data"].as_str()) else {
            continue;
        };
        if !view.blobs.contains_key(id)
            && let Some(image) = decode(view, encoded)
        {
            view.blobs.insert(id.to_owned(), image);
        }
    }
}

pub(crate) fn receive(s: &mut State, tx: &mut Tx, data: &Value) {
    if data["binding"] != s.live.binding || data["sf"] != s.live.surface {
        return;
    }
    if data["op"] == "files-error" {
        if let (Some(name), Some(reason)) = (data["name"].as_str(), data["reason"].as_str()) {
            if let Some(item) = s.ui.attachment_view.files.get_mut(name) {
                item.invalid = Some(reason.to_owned());
            }
            report(s, if name.is_empty() { "附件" } else { name }, reason);
        }
        return;
    }
    let native = &mut s.ui.attachment_view.native;
    if native
        .sent
        .as_ref()
        .is_none_or(|sent| data["request"].as_u64() != Some(sent.request))
    {
        return;
    }
    let sent = native.sent.take().unwrap();
    for failure in data["errors"].as_array().into_iter().flatten() {
        if let (Some(name), Some(reason)) = (failure["name"].as_str(), failure["reason"].as_str()) {
            report(s, name, reason);
        }
    }
    if data["accepted"] != true {
        report(s, "附件", "当前输入已不可用，请重新选择。");
        cancel_pending(s);
        return;
    }
    if s.draft.is_composing()
        || Scope::capture(s) != *s.ui.attachment_view.native.scope.as_ref().unwrap()
    {
        report(s, "附件", "输入位置已变化，请重新选择。");
        cancel_pending(s);
        return;
    }
    if let Some(entry) = data["entries"].as_array().and_then(|rows| rows.first())
        && let (Some(id), Some(name)) = (entry["id"].as_str(), entry["name"].as_str())
    {
        let is_image = entry["image"] == true;
        if is_image && s.ui.attachment_view.pictures == Some(false) {
            report(s, name, "当前模型不支持图片。");
            s.ui.attachment_view.native.nonvisual = true;
        } else {
            let view = &mut s.ui.attachment_view;
            let image = sent.image.or_else(|| decode(view, entry["data"].as_str()?));
            let detail = entry["size"]
                .as_u64()
                .filter(|_| image.is_none())
                .map(|size| {
                    let size = display_size(size);
                    match entry["lines"].as_u64() {
                        Some(lines) => format!("{lines} 行 · {size}"),
                        None => size,
                    }
                });
            let same_text = view
                .native
                .cursor
                .as_ref()
                .filter(|(old, _)| *old == s.draft.text);
            let caret = same_text.map_or(s.draft.text.len(), |(_, point)| *point);
            let replace = view.native.replace.take().filter(|_| same_text.is_some());
            let (old_a, old_f) = (s.draft.anchor, s.draft.focus);
            let follow = same_text.is_some() && old_a == caret && old_f == caret;
            if let Some(range) = &replace {
                s.draft.set_selection(range.start, range.end);
                s.draft.insert("");
            }
            let caret = replace.as_ref().map_or(caret, |range| range.start);
            let len = s.draft.text.len();
            s.draft.set_caret(caret);
            insert(
                s,
                id.to_owned(),
                name.to_owned(),
                detail,
                is_image,
                image,
                tx,
            );
            let inserted = s.draft.text.len().saturating_sub(len);
            s.ui.attachment_view.native.cursor = Some((s.draft.text.clone(), caret + inserted));
            if replace.is_none() && !follow {
                s.draft.set_selection(
                    old_a + if old_a > caret { inserted } else { 0 },
                    old_f + if old_f > caret { inserted } else { 0 },
                );
            }
        }
    }
    advance(s, tx);
}
