use std::path::Path;

pub const IMAGE_LIMIT: u64 = 20 * 1024 * 1024;
const TEXT_LIMIT: u64 = 5 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Text,
    Png,
    Jpeg,
    Gif,
    Webp,
}

impl Kind {
    pub fn image(self) -> bool {
        self != Self::Text
    }
    pub fn cap(self) -> u64 {
        if self.image() {
            IMAGE_LIMIT
        } else {
            TEXT_LIMIT
        }
    }
}

pub fn kind(name: &str) -> Option<Kind> {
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
    Some(match lower.rsplit_once('.')?.1 {
        "txt" | "md" | "markdown" | "rst" | "csv" | "tsv" | "js" | "ts" | "tsx" | "css"
        | "html" | "py" | "rs" | "cpp" | "c" | "java" => Kind::Text,
        "png" => Kind::Png,
        "jpg" | "jpeg" => Kind::Jpeg,
        "gif" => Kind::Gif,
        "webp" => Kind::Webp,
        _ => return None,
    })
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::{
        fs::{File, OpenOptions},
        io,
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
        path::{Component, PathBuf, Prefix},
    };
    use windows_sys::Win32::Storage::FileSystem::*;

    #[derive(Clone, PartialEq, Eq)]
    pub struct Stamp {
        volume: u32,
        index: u64,
        pub size: u64,
        change: i64,
        sequence: Option<i64>,
    }

    impl Stamp {
        #[allow(dead_code)] // The Rune picker shares the read policy but never creates copies.
        pub fn same_file(&self, other: &Self) -> bool {
            self.volume == other.volume && self.index == other.index
        }
    }

    /// Hold each directory without delete sharing until the caller is finished with the path.
    pub fn directories(path: &Path) -> io::Result<Vec<File>> {
        let deny = || io::Error::from(io::ErrorKind::PermissionDenied);
        let mut parts = path.components();
        let Some(Component::Prefix(drive)) = parts.next() else {
            return Err(deny());
        };
        if !matches!(drive.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
            || parts.next() != Some(Component::RootDir)
        {
            return Err(deny());
        }
        let mut prefix = PathBuf::from(drive.as_os_str());
        prefix.push(r"\");
        let mut guards = Vec::new();
        for part in parts {
            let Component::Normal(part) = part else {
                return Err(deny());
            };
            if part.to_string_lossy().contains(':') {
                return Err(deny());
            }
            prefix.push(part);
            let file = OpenOptions::new()
                .access_mode(FILE_READ_ATTRIBUTES)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
                .share_mode(FILE_SHARE_READ)
                .open(&prefix)?;
            let mut info = BY_HANDLE_FILE_INFORMATION::default();
            if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
                || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
                || info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
            {
                return Err(deny());
            }
            guards.push(file);
        }
        Ok(guards)
    }

    pub fn regular(path: &Path) -> io::Result<(File, Stamp)> {
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .share_mode(FILE_SHARE_READ)
            .open(path)?;
        let identity = stamp(&file)?;
        Ok((file, identity))
    }

    // NTFS 同一次时钟跳动内的等长覆盖可能保留相同的 ChangeTime。
    fn change_sequence(file: &File) -> Option<i64> {
        use windows_sys::Win32::System::{
            IO::DeviceIoControl,
            Ioctl::{FSCTL_READ_FILE_USN_DATA, READ_FILE_USN_DATA, USN_RECORD_V2},
        };
        let request = READ_FILE_USN_DATA { MinMajorVersion: 2, MaxMajorVersion: 2 };
        let mut record = USN_RECORD_V2::default();
        let mut bytes = 0;
        let ok = unsafe { DeviceIoControl(
            file.as_raw_handle(), FSCTL_READ_FILE_USN_DATA,
            (&request as *const READ_FILE_USN_DATA).cast(), size_of_val(&request) as u32,
            (&mut record as *mut USN_RECORD_V2).cast(), size_of_val(&record) as u32,
            &mut bytes, std::ptr::null_mut(),
        ) };
        (ok != 0 && record.MajorVersion == 2 && record.Usn != 0).then_some(record.Usn)
    }

    pub fn stamp(file: &File) -> io::Result<Stamp> {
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
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        let size = (u64::from(info.nFileSizeHigh) << 32) | u64::from(info.nFileSizeLow);
        let index = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
        Ok(Stamp {
            volume: info.dwVolumeSerialNumber,
            index,
            size,
            change: basic.ChangeTime,
            sequence: change_sequence(file),
        })
    }
}

#[cfg(windows)]
#[allow(unused_imports)]
pub use native::{Stamp, directories, regular, stamp};
