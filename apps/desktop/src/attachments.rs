//! 选择授权来自挂载的工作区清单或 Rune 的系统选文件、拖放、剪贴板。正文只含编号。
use base64::{Engine, engine::general_purpose::STANDARD};
use omp_protocol::policy::{Kind, Stamp, directories, kind, regular, stamp};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{File, OpenOptions},
    io::{self, Cursor, Read, Write},
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_DISPOSITION_INFO, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_SHARE_READ,
    FileDispositionInfo, SetFileInformationByHandle,
};

const IMPORT: &str = "omp-import-";
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
pub(crate) struct Files {
    visible: BTreeMap<String, Stamp>,
    imported: BTreeMap<String, Stamp>,
    needs_check: BTreeSet<String>,
    staging: Option<PathBuf>,
    held: Option<Verified>,
}

impl Drop for Files {
    fn drop(&mut self) {
        self.release();
        let Some(root) = &self.staging else {
            return;
        };
        let Ok(_guards) = directories(root) else {
            return;
        };
        for (name, expected) in &self.imported {
            // Delete by verified handle, never by a name that might now denote another file.
            const DELETE_ACCESS: u32 = 0x0001_0000;
            let Ok(file) = OpenOptions::new()
                .access_mode(DELETE_ACCESS | FILE_READ_ATTRIBUTES)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
                .share_mode(FILE_SHARE_READ)
                .open(root.join(name))
            else {
                continue;
            };
            if stamp(&file).is_ok_and(|current| &current == expected) {
                let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
                unsafe {
                    SetFileInformationByHandle(
                        file.as_raw_handle(),
                        FileDispositionInfo,
                        (&disposition as *const FILE_DISPOSITION_INFO).cast(),
                        size_of_val(&disposition) as u32,
                    );
                }
            }
        }
    }
}

/// Keep verified files and their parents open while forwarding born-from-selection references.
pub(crate) struct Verified {
    refs: String,
    names: Vec<String>,
    _files: Vec<File>,
}

impl Verified {
    pub(crate) fn refs(&self) -> &str {
        &self.refs
    }

    /// Replace only the captured Rune Pill ranges whose IDs appear in the verified selection.
    pub(crate) fn render(&self, text: &str, slots: &Value) -> Option<String> {
        let mut body = String::with_capacity(text.len() + self.refs.len());
        let mut used = BTreeSet::new();
        let mut cursor = 0;
        if !slots.is_null() {
            for slot in slots.as_array()? {
                let start = usize::try_from(slot["start"].as_u64()?).ok()?;
                let end = usize::try_from(slot["end"].as_u64()?).ok()?;
                let id = slot["id"].as_str()?;
                let label = text.get(start..end)?.strip_prefix('#')?;
                if label.is_empty()
                    || !label.bytes().all(|b| b.is_ascii_digit())
                    || !self.names.iter().any(|name| name == id)
                    || !used.insert(id)
                {
                    return None;
                }
                body.push_str(text.get(cursor..start)?);
                if body.chars().next_back().is_some_and(|c| !c.is_whitespace()) {
                    body.push(' ');
                }
                reference(&mut body, id);
                if text[end..]
                    .chars()
                    .next()
                    .is_some_and(|c| !c.is_whitespace())
                {
                    body.push(' ');
                }
                cursor = end;
            }
        }
        body.push_str(&text[cursor..]);
        // Legacy workspace selections do not carry Rune ranges.
        for name in &self.names {
            if !used.contains(name.as_str()) {
                if !body.is_empty() {
                    body.push('\n');
                }
                reference(&mut body, name);
            }
        }
        Some(body)
    }
}

fn reference(out: &mut String, name: &str) {
    out.push_str("@\"");
    out.push_str(name);
    out.push('"');
}

#[derive(Debug)]
pub(crate) struct Rejected {
    pub name: String,
    pub reason: &'static str,
}

impl Rejected {
    fn new(name: &str, reason: &'static str) -> Self {
        Self {
            name: name.into(),
            reason,
        }
    }
}

fn decode(kind: Kind, bytes: &[u8]) -> bool {
    let format = match kind {
        Kind::Text => return std::str::from_utf8(bytes).is_ok() && !bytes.contains(&0),
        Kind::Png => image::ImageFormat::Png,
        Kind::Jpeg => image::ImageFormat::Jpeg,
        Kind::Gif => image::ImageFormat::Gif,
        Kind::Webp => image::ImageFormat::WebP,
    };
    if image::guess_format(bytes).ok() != Some(format) {
        return false;
    }
    let mut reader = image::ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().is_ok()
}

fn bytes(file: &File, kind: Kind, stamp: &Stamp) -> Option<Vec<u8>> {
    if stamp.size > kind.cap() {
        return None;
    }
    let mut result = Vec::with_capacity(stamp.size as usize);
    file.take(kind.cap() + 1).read_to_end(&mut result).ok()?;
    (result.len() as u64 == stamp.size && decode(kind, &result)).then_some(result)
}

fn file_entry(id: &str, name: &str, kind: Kind, data: &[u8]) -> Value {
    let mut entry = json!({"id":id,"name":name,"size":data.len(),"image":kind.image()});
    if !kind.image() {
        entry["lines"] = data.split_inclusive(|&b| b == b'\n').count().into();
    }
    entry
}

fn unavailable(kind: Kind) -> &'static str {
    if kind.image() {
        "图片无法解码，请检查文件或另存为 PNG。"
    } else {
        "不是可读取的 UTF-8 文本。"
    }
}

/// 核验工具所示的单个目标。仅当路径确实不存在时允许新建，无法检查的已有文件一律拒绝。
pub(crate) fn write_target(home: &Path, name: &str) -> bool {
    if name.is_empty()
        || name.starts_with('.')
        || name.to_ascii_lowercase().starts_with(IMPORT)
        || name.ends_with(['.', ' '])
        || name.contains(['/', '\\', ':', '<', '>', '"', '|', '?', '*'])
        || name.chars().any(char::is_control)
    {
        return false;
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix)
            .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n))
    }) {
        return false;
    }
    let root = home.join("workspace");
    let Ok(_guards) = directories(&root) else {
        return false;
    };
    let path = root.join(name);
    match path.symlink_metadata() {
        Ok(_) => regular(&path).is_ok(),
        Err(e) => e.kind() == io::ErrorKind::NotFound,
    }
}

impl Files {
    pub(crate) fn scan(&mut self, home: &Path, pictures: bool) -> io::Result<Vec<String>> {
        let root = home.join("workspace");
        let _guards = directories(&root)?;
        let mut rows: Vec<_> = root
            .read_dir()?
            .filter_map(|entry| {
                let name = entry.ok()?.file_name().into_string().ok()?;
                if name.to_ascii_lowercase().starts_with(IMPORT) {
                    return None;
                }
                let kind = kind(&name)?;
                let (_, stamp) = regular(&root.join(&name)).ok()?;
                // Keep the captured identity even across scans where the file isn't mounted.
                self.visible.entry(name.clone()).or_insert(stamp);
                (pictures || !kind.image()).then_some(name)
            })
            .collect();
        rows.sort_unstable();
        Ok(rows)
    }

    pub(crate) fn change_root(&mut self) {
        *self = Self::default();
    }

    pub(crate) fn require_recheck(&mut self) {
        self.release();
        self.needs_check
            .extend(self.visible.keys().chain(self.imported.keys()).cloned());
    }

    fn entry(&self, name: &str) -> Option<&Stamp> {
        self.visible.get(name).or_else(|| self.imported.get(name))
    }

    /// Explicitly recheck one listed workspace item. This does not authorize arbitrary paths.
    pub(crate) fn inspect_file(
        &mut self,
        home: &Path,
        pictures: bool,
        name: &str,
    ) -> Result<Value, Rejected> {
        if self.entry(name).is_none() {
            return Err(Rejected::new(name, "文件不在已挂载的工作区列表。"));
        }
        let kind = kind(name).ok_or_else(|| Rejected::new(name, "不支持此文件类型。"))?;
        if kind.image() && !pictures {
            return Err(Rejected::new(name, "当前模型不支持图片。"));
        }
        let root = home.join("workspace");
        let _guards = directories(&root).map_err(|_| Rejected::new(name, "工作区已不可用。"))?;
        let (file, stamp) = regular(&root.join(name))
            .map_err(|_| Rejected::new(name, "文件已不可用或不是普通文件。"))?;
        if stamp.size > kind.cap() {
            return Err(too_large(name, kind));
        }
        let data =
            bytes(&file, kind, &stamp).ok_or_else(|| Rejected::new(name, unavailable(kind)))?;
        if let Some(previous) = self.imported.get(name) {
            if *previous != stamp {
                return Err(Rejected::new(name, "导入的副本已变化，请重新导入原文件。"));
            }
        } else {
            self.visible.insert(name.into(), stamp);
        }
        self.needs_check.remove(name);
        let mut entry = file_entry(name, name, kind, &data);
        if kind.image() {
            entry["data"] = Value::String(STANDARD.encode(data));
        }
        Ok(entry)
    }

    /// A selected OS file is imported by value. Its path never crosses this boundary.
    pub(crate) fn import_file(
        &mut self,
        home: &Path,
        pictures: bool,
        name: &str,
        encoded: &str,
    ) -> Result<Value, Rejected> {
        let kind = kind(name).ok_or_else(|| Rejected::new(name, "不支持此文件类型。"))?;
        if kind.image() && !pictures {
            return Err(Rejected::new(name, "当前模型不支持图片。"));
        }
        if encoded.len() as u64 > kind.cap().div_ceil(3) * 4 {
            return Err(too_large(name, kind));
        }
        let data = STANDARD
            .decode(encoded)
            .map_err(|_| Rejected::new(name, unavailable(kind)))?;
        if data.len() as u64 > kind.cap() {
            return Err(too_large(name, kind));
        }
        if !decode(kind, &data) {
            return Err(Rejected::new(name, unavailable(kind)));
        }
        let root = home.join("workspace");
        let _guards = directories(&root).map_err(|_| Rejected::new(name, "工作区已不可用。"))?;
        let seq = SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let ext = name.rsplit_once('.').unwrap().1;
        let id = format!("{IMPORT}{now:x}-{seq:x}.{ext}");
        let path = root.join(&id);
        let store = || -> io::Result<Stamp> {
            let mut file = OpenOptions::new()
                .write(true)
                .share_mode(FILE_SHARE_READ)
                .create_new(true)
                .open(&path)?;
            file.write_all(&data)?;
            file.sync_all()?;
            let written = stamp(&file)?;
            drop(file);
            let (mut file, after_close) = regular(&path)?;
            if !written.same_file(&after_close) || after_close.size != data.len() as u64 {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            let mut buffer = [0; 16 * 1024];
            for chunk in data.chunks(buffer.len()) {
                let checked = &mut buffer[..chunk.len()];
                file.read_exact(checked)?;
                if checked != chunk {
                    return Err(io::ErrorKind::PermissionDenied.into());
                }
            }
            Ok(after_close)
        };
        let stamp = store().map_err(|_| Rejected::new(name, "无法保存导入的副本。"))?;
        self.staging = Some(root);
        let entry = file_entry(&id, name, kind, &data);
        self.imported.insert(id, stamp);
        Ok(entry)
    }

    /// Recheck in explicit attachment order. One invalid item stops the whole send.
    pub(crate) fn select_verified(
        &self,
        home: &Path,
        pictures: bool,
        files: &Value,
    ) -> Result<Verified, Rejected> {
        let items = files
            .as_array()
            .ok_or_else(|| Rejected::new("", "无效的附件选择。"))?;
        let root = home.join("workspace");
        let mut guards = directories(&root).map_err(|_| Rejected::new("", "工作区已不可用。"))?;
        let mut refs = String::new();
        let mut names = Vec::with_capacity(items.len());
        let mut seen = BTreeSet::new();
        for item in items {
            let name = item
                .as_str()
                .ok_or_else(|| Rejected::new("", "无效的附件选择。"))?;
            let Some(previous) = self.entry(name).filter(|_| seen.insert(name)) else {
                return Err(Rejected::new(name, "附件未得到授权，请重新选择。"));
            };
            if self.needs_check.contains(name) {
                return Err(Rejected::new(name, "连接已重建，请重新核验附件。"));
            }
            let kind = kind(name).ok_or_else(|| Rejected::new(name, "不支持此文件类型。"))?;
            if kind.image() && !pictures {
                return Err(Rejected::new(name, "当前模型不支持图片。"));
            }
            let (file, stamp) = regular(&root.join(name))
                .map_err(|_| Rejected::new(name, "文件已不可用或不是普通文件。"))?;
            if stamp.size > kind.cap() {
                return Err(too_large(name, kind));
            }
            if previous != &stamp {
                return Err(Rejected::new(name, "文件已变化，请重新核验。"));
            }
            if kind.image() && bytes(&file, kind, &stamp).is_none() {
                return Err(Rejected::new(name, unavailable(kind)));
            }
            if !refs.is_empty() {
                refs.push(' ');
            }
            reference(&mut refs, name);
            names.push(name.to_owned());
            guards.push(file);
        }
        Ok(Verified {
            refs,
            names,
            _files: guards,
        })
    }

    pub(crate) fn hold(&mut self, verified: Verified) {
        self.held = Some(verified);
    }
    pub(crate) fn release(&mut self) {
        self.held = None;
    }
}

fn too_large(name: &str, kind: Kind) -> Rejected {
    Rejected::new(
        name,
        if kind.image() {
            "图片超过 20 MiB。"
        } else {
            "文本文件超过 5 MiB。"
        },
    )
}
