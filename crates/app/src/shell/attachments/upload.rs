use super::*;

fn media_type(path: &Path) -> Result<Option<&'static str>, Failure> {
    Ok(Some(match path.extension().unwrap_or_default().to_string_lossy().to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" | "avif" | "tif" | "tiff" | "bmp" | "mp4" | "mov" | "mkv" | "mp3" | "wav" => {
            return Err(Failure::new("不支持此媒体", "请改用 PNG、JPEG、GIF 或 WebP 图片。"));
        }
        _ => return Ok(None),
    }))
}

fn read_path(path: &Path) -> Result<Content, Failure> {
    let unreadable = |_| Failure::new("无法读取", "请检查文件是否存在并允许读取。");
    let meta = path.metadata().map_err(unreadable)?;
    if !meta.is_file() {
        return Err(Failure::new("请选择文件", "无法添加文件夹。"));
    }
    let Some(media) = media_type(path)? else {
        if path.to_string_lossy().contains(['"', '\n', '\r']) {
            return Err(Failure::new("路径含不可引用字符", "请重命名文件后添加。"));
        }
        return Ok(Content::File(format!("@\"{}\"", path.to_string_lossy().replace('\\', "/"))));
    };
    if meta.len() > MAX_IMAGE as u64 {
        return Err(Failure::large(meta.len()));
    }
    use std::io::Read;
    let mut data = Vec::new();
    std::fs::File::open(path)
        .and_then(|file| file.take((MAX_IMAGE + 1) as u64).read_to_end(&mut data))
        .map_err(unreadable)?;
    if data.len() > MAX_IMAGE {
        return Err(Failure::large(data.len() as u64));
    }
    Ok(Content::Photo(media.into(), data.into()))
}

impl OmpAppShell {
    pub(in crate::shell) fn select_files(&mut self, tx: &mut Tx) {
        if self.input_locked() {
            return;
        }
        let sid = self.active_session_id.clone();
        tx.open_files(
            FileDialogOptions { title: "添加文件或图片".into(), ..Default::default() }.add_to_recent(false),
            move |s: &mut Self, res, tx| {
                if let Ok(Some(paths)) = res
                    && s.active_session_id == sid
                {
                    s.import_files(sid, &paths, tx)
                }
                return_input(tx)
            },
        );
    }

    pub(in crate::shell) fn import_files(&mut self, owner: String, paths: &[PathBuf], tx: &mut Tx) {
        if self.input_locked() || paths.is_empty() {
            return;
        }
        self.attachments.hovering = false;
        let accept = owner != self.active_session_id || self.accepts_image();
        let mut files = Vec::new();
        let mut ids = Vec::new();
        // Reserve slots at the caret before any background I/O. A slow decoder
        // must not reorder this batch or insert into a later selection.
        for path in paths.iter().take(32) {
            if !accept && matches!(media_type(path), Ok(Some(_))) {
                self.show_panel(Panel::Vision, tx);
                continue;
            }
            let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
            ids.push(self.attach(&owner, name, Asset::Pending));
            files.push(path.clone());
        }
        if paths.len() > 32 {
            self.attach(
                &owner,
                format!("另有 {} 项", paths.len() - 32),
                Asset::Failed(Failure::new("超过 32 项", "请分批添加。")),
            );
        }
        let Some(last) = ids.last() else { return };
        tx.scroll_into_view_in("attachment-list", format!("attachment-{last}"));
        let waker = self.waker.clone();
        let (tx, rx) = mpsc::channel();
        self.attachments.waiting.push(ReadBatch { owner, ids, rx });
        std::thread::spawn(move || {
            let out = files.iter().map(|f| read_path(f)).collect();
            if tx.send(out).is_ok()
                && let Some(w) = waker
            {
                w()
            }
        });
    }

    pub(super) fn accepts_image(&self) -> bool {
        let (_, model, _) = self.per_turn(&self.active_composer().text);
        model.and_then(|m| self.preferences.vision.get(&m).copied()).or(self.conversation.vision) != Some(false)
    }

    pub(super) fn paste_photo(&mut self, owner: &str, bytes: &[u8], tx: &mut Tx) {
        if owner == self.active_session_id && !self.accepts_image() {
            self.show_panel(Panel::Vision, tx);
            return;
        }
        let value = if bytes.len() > MAX_IMAGE {
            Err(Failure::large(bytes.len() as u64))
        } else {
            Ok(Content::Photo("image/png".into(), bytes.into()))
        };
        let id = self.attach(owner, "剪贴板.png".into(), Asset::Pending);
        self.finish_read(&id, value);
    }

    fn finish_read(&mut self, id: &str, result: Result<Content, Failure>) {
        let Some(item) = self.attachments.entries.get_mut(id) else { return };
        item.data = match result {
            Ok(Content::File(path)) => Asset::Reference(path),
            Ok(Content::Photo(mime, bytes)) => {
                let img = self.assets.load_media(bytes.clone());
                self.attachments.decoding.insert(id.to_owned());
                Asset::Photo(PromptImage { name: item.name.clone(), mime, bytes }, img)
            }
            Err(reason) => Asset::Failed(reason),
        };
    }

    pub(in crate::shell) fn poll_attachments(&mut self) -> bool {
        let mut loads = Vec::new();
        self.attachments.waiting.retain_mut(|batch| {
            let items = match batch.rx.try_recv() {
                Ok(items) => items,
                Err(mpsc::TryRecvError::Empty) => return true,
                Err(mpsc::TryRecvError::Disconnected) => Vec::new(),
            };
            let mut items = items.into_iter();
            for id in batch.ids.drain(..) {
                loads
                    .push((id, items.next().unwrap_or_else(|| Err(Failure::new("读取中断", "请重新添加文件。")))));
            }
            false
        });
        let mut dirty = !loads.is_empty();
        for (id, result) in loads {
            self.finish_read(&id, result);
        }
        let a = &mut self.attachments;
        a.decoding.retain(|id| {
            let Some(item) = a.entries.get_mut(id) else { return false };
            let Asset::Photo(_, image) = &item.data else { return false };
            if image.error().is_some() {
                item.data = Asset::Failed(Failure::new("图片无法解码", "请重新导出图片后添加。"));
            } else if !image.is_ready() {
                return true;
            }
            dirty = true;
            false
        });
        dirty
    }
}
