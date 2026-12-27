//! Decode only images in mounted rows. Close, switch and eviction drop their receivers.
use crate::shell::{
    OmpAppShell,
    reader::resources::{Roots, extension, read_bytes},
};
use rune::{Image, ImageCache, Waker};
use std::{
    cell::RefCell,
    collections::{HashMap, VecDeque, hash_map::DefaultHasher},
    hash::{Hash, Hasher},
    rc::Rc,
    sync::{Arc, mpsc},
};

enum Photo {
    Loading(mpsc::Receiver<Option<(bool, Vec<u8>)>>),
    Pixels(Image, bool),
    Failed,
}

#[derive(Default)]
struct Bank {
    order: VecDeque<u64>,
    items: HashMap<u64, Photo>,
}

#[derive(Default, Clone)]
pub(in crate::shell) struct Media(Rc<RefCell<Bank>>);

#[derive(Clone)]
pub(super) struct Decoder {
    bank: Media,
    roots: Roots,
    waker: Option<Waker>,
    cache: Rc<ImageCache>,
}

fn data_image(raw: &str, roots: &Roots) -> Option<(bool, Vec<u8>)> {
    const LIMIT: usize = 20 * 1024 * 1024;
    if raw.starts_with("data:image/") {
        let (kind, src) = raw.split_once(',')?;
        if !matches!(
            kind,
            "data:image/png;base64"
                | "data:image/jpeg;base64"
                | "data:image/webp;base64"
                | "data:image/gif;base64"
                | "data:image/svg+xml;base64"
        ) || src.len() > LIMIT.div_ceil(3) * 4
        {
            return None;
        }
        let data = omp_protocol::decode_base64(src).ok()?;
        return (data.len() <= LIMIT).then_some((kind.starts_with("data:image/svg"), data));
    }
    let ext = extension(raw).to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpeg" | "jpg" | "gif" | "webp" | "svg") {
        return None;
    }
    let path = roots.resolve(raw).ok()?;
    read_bytes(&path, LIMIT).ok().map(|bytes| (ext == "svg", bytes))
}

impl Decoder {
    pub(super) fn new(s: &OmpAppShell) -> Self {
        Self {
            bank: s.rich.media.clone(),
            roots: s.resource_roots(),
            waker: s.waker.clone(),
            cache: s.assets.media_cache(),
        }
    }

    pub(super) fn svg(&self, source: &str) -> Option<Image> {
        self.get(source, true, None)
    }
    pub(super) fn image(&self, source: &str) -> Option<Image> {
        self.get(source, false, None)
    }

    // Only a structured image block can resolve an SDK blob. Never interpret a
    // Markdown target, local file URL or HTML attribute as a private attachment.
    pub(super) fn gallery_image(
        &self,
        shell: &OmpAppShell,
        block: &omp_protocol::RenderBlock,
    ) -> (Option<Image>, bool) {
        let body = shell.block_bodies.get(&block.block_id).map(String::as_str);
        let stored = block.body_blob_id.as_deref().filter(|s|s.starts_with("blob:sha256:"));
        let src = body.or(stored).unwrap_or(&block.summary);
        let (src, reader) = match (body, stored) {
            (None, Some(key)) => (key, Some(shell.supervisor_handle())),
            _ => (src, None)
        };
        let id = self.fingerprint(src, false, reader.is_some());
        let img = self.get(src, false, reader);
        let failed = matches!(self.bank.0.borrow().items.get(&id), Some(Photo::Failed))
            || img.as_ref().is_some_and(|img| img.error().is_some());
        (img.filter(|img|img.is_ready() && !failed), failed)
    }

    fn fingerprint(&self, source: &str, svg: bool, stored: bool) -> u64 {
        let mut hash = DefaultHasher::new();
        (source, svg, stored, &self.roots.cwd, &self.roots.local).hash(&mut hash);
        hash.finish()
    }

    fn get(&self, source: &str, svg: bool, reader: Option<crate::shell::SharedBoundary>) -> Option<Image> {
        if source.len() > 29 * 1024 * 1024 || svg && source.len() > 2 * 1024 * 1024 {
            return None;
        }
        let id = self.fingerprint(source, svg, reader.is_some());
        let bank = &mut *self.bank.0.borrow_mut();
        if let Some(media) = bank.items.get(&id) {
            return match media {
                Photo::Pixels(img, _) => Some(img.clone()),
                _ => None,
            };
        }
        if bank.items.values().filter(|v| matches!(v, Photo::Loading(_))).count() >= 8 {
            return None;
        }
        if bank.order.len() >= 48
            && let Some(old) = bank.order.pop_front()
        {
            bank.items.remove(&old);
        }
        bank.order.push_back(id);
        if svg {
            let img = self.cache.svg(Arc::<[u8]>::from(source.as_bytes()), 768., 1.5);
            bank.items.insert(id, Photo::Pixels(img.clone(), false));
            return Some(img);
        }
        let (tx, rx) = mpsc::channel();
        bank.items.insert(id, Photo::Loading(rx));
        let (text, roots, wake) = (source.to_owned(), self.roots.clone(), self.waker.clone());
        std::thread::spawn(move || {
            let photo = match reader {
                Some(reader) => reader.read_stored_photo(&text).map(|bytes| (false, bytes)),
                None => data_image(&text, &roots),
            };
            if tx.send(photo).is_ok()
                && let Some(w) = wake
            {
                w()
            }
        });
        None
    }
}

impl Media {
    pub(super) fn poll(&self, cache: &ImageCache) -> bool {
        let mut changed = false;
        for item in self.0.borrow_mut().items.values_mut() {
            match item {
                Photo::Loading(rx) => match rx.try_recv() {
                    Ok(result) => {
                        *item = match result {
                            Some((true, bytes)) => Photo::Pixels(cache.svg(bytes, 768., 1.5), false),
                            Some((false, bytes)) => Photo::Pixels(cache.load(bytes), false),
                            None => Photo::Failed,
                        };
                        changed = true
                    }
                    Err(mpsc::TryRecvError::Disconnected) => {
                        *item = Photo::Failed;
                        changed = true
                    }
                    _ => {}
                },
                Photo::Pixels(img, ready) if !*ready && (img.is_ready() || img.error().is_some()) => {
                    *ready = true;
                    changed = true
                }
                _ => {}
            }
        }
        changed
    }
}
