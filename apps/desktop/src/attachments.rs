//! 只允许选择本次挂载时看到的专用工作区文件。OMP 负责真正的 @ 引用与媒体处理。
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs::{File, OpenOptions},
    io,
    os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::Path,
};
use windows_sys::Win32::Storage::FileSystem::*;

#[derive(Default)]
pub(crate) struct Files {
    visible: BTreeMap<String, Stamp>,
    held: Vec<File>,
}

#[derive(PartialEq, Eq)]
struct Stamp {
    volume: u32,
    index: u64,
    size: u64,
    change: i64,
}

fn limit(name: &str, pictures: bool) -> Option<u64> {
    if name.starts_with(['.', ' '])
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || " _-.".contains(c))
    {
        return None;
    }
    let lower = name.to_lowercase();
    if [
        "config",
        "secret",
        "passwd",
        "password",
        "token",
        "credential",
        "private",
        "id_rsa",
        "api_key",
        "apikey",
        "密钥",
        "密码",
    ]
    .iter()
    .any(|s| lower.contains(s))
    {
        return None;
    }
    match lower.rsplit_once('.')?.1 {
        "txt" | "md" | "markdown" | "rst" | "csv" | "tsv" | "js" | "ts" | "tsx" | "css"
        | "html" | "py" | "rs" | "cpp" | "c" | "java" => Some(5 * 1024 * 1024),
        "png" | "jpg" | "jpeg" | "webp" | "gif" if pictures => Some(25 * 1024 * 1024),
        _ => None,
    }
}

fn workspace(root: &Path) -> bool {
    root.symlink_metadata().is_ok_and(|meta| {
        meta.is_dir() && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
    })
}

/// 核验工具所示的单个目标。仅当路径确实不存在时允许新建，无法检查的已有文件一律拒绝。
pub(crate) fn write_target(home: &Path, name: &str) -> bool {
    if name.is_empty()
        || name.starts_with('.')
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
    if !workspace(&root) {
        return false;
    }
    match root.join(name).symlink_metadata() {
        Ok(_) => regular(&root, name).is_some(),
        Err(e) => e.kind() == io::ErrorKind::NotFound,
    }
}

fn open(root: &Path, name: &str, pictures: bool) -> Option<(File, Stamp)> {
    let cap = limit(name, pictures)?;
    regular(root, name).filter(|(_, stamp)| stamp.size <= cap)
}

/// 打开重解析点自身并拒绝硬链接。附件与审批共用同一套单文件身份检查。
fn regular(root: &Path, name: &str) -> Option<(File, Stamp)> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .share_mode(FILE_SHARE_READ)
        .open(root.join(name))
        .ok()?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    let mut basic = FILE_BASIC_INFO::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
        || unsafe {
            GetFileInformationByHandleEx(
                file.as_raw_handle(),
                FileBasicInfo,
                (&mut basic as *mut FILE_BASIC_INFO).cast(),
                size_of_val(&basic) as u32,
            )
        } == 0
        || info.nNumberOfLinks != 1
        || info.dwFileAttributes
            & (FILE_ATTRIBUTE_REPARSE_POINT
                | FILE_ATTRIBUTE_DIRECTORY
                | FILE_ATTRIBUTE_HIDDEN
                | FILE_ATTRIBUTE_SYSTEM)
            != 0
    {
        return None;
    }
    let size = ((info.nFileSizeHigh as u64) << 32) + info.nFileSizeLow as u64;
    let index = ((info.nFileIndexHigh as u64) << 32) + info.nFileIndexLow as u64;
    Some((
        file,
        Stamp {
            volume: info.dwVolumeSerialNumber,
            index,
            size,
            change: basic.ChangeTime,
        },
    ))
}

impl Files {
    pub(crate) fn scan(&mut self, home: &Path, pictures: bool) -> io::Result<Vec<String>> {
        let root = home.join("workspace");
        if !workspace(&root) {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        self.visible = root
            .read_dir()?
            .filter_map(|entry| {
                let name = entry.ok()?.file_name().into_string().ok()?;
                let (_, stamp) = open(&root, &name, pictures)?;
                Some((name, stamp))
            })
            .collect();
        Ok(self.visible.keys().cloned().collect())
    }

    /// 只有独立 files 字段能生成引用。保留只读句柄直到本轮结束，避免授权后替换文件。
    pub(crate) fn select(&mut self, home: &Path, pictures: bool, files: &Value) -> Option<String> {
        let root = home.join("workspace");
        if !workspace(&root) {
            return None;
        }
        let mut selected = Vec::new();
        let mut refs = Vec::new();
        for item in files.as_array()? {
            let name = item.as_str()?;
            let previous = self.visible.get(name)?;
            let (file, stamp) = open(&root, name, pictures)?;
            let reference = format!("@\"{name}\"");
            if &stamp != previous || refs.contains(&reference) {
                return None;
            }
            selected.push(file);
            refs.push(reference);
        }
        self.held = selected;
        Some(refs.join(" "))
    }
    pub(crate) fn known(&self, files: &Value) -> bool {
        files.as_array().is_some_and(|items| {
            items.iter().all(|v| {
                v.as_str()
                    .is_some_and(|name| self.visible.contains_key(name))
            })
        })
    }
    pub(crate) fn release(&mut self) {
        self.held.clear();
    }
}
