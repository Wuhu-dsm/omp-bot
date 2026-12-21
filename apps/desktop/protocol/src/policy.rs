//! 附件类型允许清单、敏感文件名策略与 Windows 句柄核验。
pub const IMAGE_LIMIT: u64 = 20 * 1024 * 1024;
pub const TEXT_LIMIT: u64 = 5 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

fn is_sensitive(lower: &str, stem: &str, ext: &str) -> bool {
    if lower.contains("密钥") || lower.contains("密码") {
        return true;
    }
    if matches!(ext, "env" | "pem" | "key" | "p12" | "pfx") {
        return true;
    }
    if matches!(
        lower,
        "config.toml"
            | "config.yml"
            | "config.yaml"
            | "config.json"
            | "config.ini"
            | "config.cfg"
            | "token.json"
            | "auth.json"
            | "tokens.txt"
            | "private.key"
            | "private.pem"
            | "private.txt"
    ) {
        return true;
    }
    if [
        "private_key",
        "private-key",
        "private.key",
        "private.pem",
        "id_rsa",
        "id_ed25519",
        "id_ecdsa",
        "api_key",
        "api-key",
        "apikey",
        "_token",
        "token_",
        "-token",
        "token-",
    ]
    .iter()
    .any(|pattern| lower.contains(pattern))
    {
        return true;
    }
    stem.split(|c: char| matches!(c, '.' | '_' | '-' | ' '))
        .filter(|segment| !segment.is_empty())
        .any(|segment| {
            matches!(
                segment,
                "env"
                    | "config"
                    | "secret"
                    | "secrets"
                    | "passwd"
                    | "password"
                    | "passwords"
                    | "credential"
                    | "credentials"
                    | "token"
                    | "tokens"
            ) || (segment.starts_with("secret") && segment != "secretary")
        })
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
    let (stem, ext) = lower.rsplit_once('.')?;
    if is_sensitive(&lower, stem, ext) {
        return None;
    }
    Some(match ext {
        "txt" | "md" | "markdown" | "rst" | "csv" | "tsv" | "js" | "ts" | "tsx" | "css"
        | "html" | "py" | "rs" | "cpp" | "c" | "java" => Kind::Text,
        "png" => Kind::Png,
        "jpg" | "jpeg" => Kind::Jpeg,
        "gif" => Kind::Gif,
        "webp" => Kind::Webp,
        _ => return None,
    })
}

#[cfg(all(windows, feature = "windows-policy"))]
mod native {
    use std::{
        fs::{File, OpenOptions},
        io,
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
        path::{Component, Path, PathBuf, Prefix},
    };
    use windows_sys::Win32::Storage::FileSystem::*;

    #[derive(Clone, Debug, PartialEq, Eq)]
    pub struct Stamp {
        volume: u32,
        index: u64,
        pub size: u64,
        change: i64,
        sequence: Option<i64>,
    }

    impl Stamp {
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
        let request = READ_FILE_USN_DATA {
            MinMajorVersion: 2,
            MaxMajorVersion: 2,
        };
        let mut record = USN_RECORD_V2::default();
        let mut bytes = 0;
        let ok = unsafe {
            DeviceIoControl(
                file.as_raw_handle(),
                FSCTL_READ_FILE_USN_DATA,
                (&request as *const READ_FILE_USN_DATA).cast(),
                size_of_val(&request) as u32,
                (&mut record as *mut USN_RECORD_V2).cast(),
                size_of_val(&record) as u32,
                &mut bytes,
                std::ptr::null_mut(),
            )
        };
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

#[cfg(all(windows, feature = "windows-policy"))]
pub use native::{Stamp, directories, regular, stamp};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_benign_filenames_that_contain_sensitive_substrings() {
        for name in [
            "configure.md",
            "tokenizer.py",
            "reconfigure.ts",
            "reconfigured.rs",
            "monkey_patch.py",
            "secretary.md",
            "ok 文本.md",
            "a.png",
            "changed.txt",
        ] {
            assert!(kind(name).is_some(), "expected allow for {name}");
        }
    }

    #[test]
    fn blocks_sensitive_filenames_and_extensions() {
        for name in [
            ".env",
            ".env.local",
            "app.env",
            "prod.env.txt",
            "secret.txt",
            "secret1.txt",
            "my_secret.md",
            "client-secret.txt",
            "secrets.txt",
            "config.toml",
            "config.yml",
            "config.yaml",
            "config.json",
            "config.ini",
            "config.cfg",
            "config_notes.md",
            "passwd.txt",
            "password.md",
            "db_passwords.txt",
            "credential.txt",
            "aws_credentials.md",
            "private_key.txt",
            "private.key",
            "private.pem",
            "private.txt",
            "id_rsa.txt",
            "id_ed25519.txt",
            "id_ecdsa.txt",
            "api_key.txt",
            "apikey.md",
            "token.json",
            "auth.json",
            "tokens.txt",
            "auth_token.txt",
            "token_prod.txt",
            "access-token.md",
            "cert.pem",
            "server.key",
            "bundle.p12",
            "cert.pfx",
            "导出密钥.txt",
            "账号密码.md",
        ] {
            assert!(kind(name).is_none(), "expected block for {name}");
        }
    }
}
