//! Shared URL and local-file boundary for native documents, embedded media and HTML.
//! A document has one proven root. Relative links and static subresources stay inside it.
use rune_url::{Url, percent_decode_str};
use std::{
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

#[derive(Clone, Default)]
pub(crate) struct Roots {
    pub cwd: PathBuf,
    pub local: Option<PathBuf>,
}

pub(crate) fn external(raw: &str) -> Option<String> {
    if raw.chars().any(char::is_control) {
        return None;
    }
    let u = Url::parse(raw).ok()?;
    (matches!(u.scheme(), "http" | "https")
        && u.host_str().is_some()
        && u.username().is_empty()
        && u.password().is_none())
    .then(|| u.as_str().to_owned())
}

pub(crate) fn extension(raw: &str) -> &str {
    Path::new(raw.split(['?', '#']).next().unwrap_or_default())
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
}

pub(crate) fn allowed_link(raw: &str) -> bool {
    if raw.is_empty() || raw.chars().any(char::is_control) {
        return false;
    }
    if raw.starts_with("local://") || external(raw).is_some() {
        return true;
    }
    (raw.starts_with("file:///") || !raw.contains(':') || Path::new(raw).is_absolute())
        && !raw.starts_with("//")
        && !raw.starts_with("\\\\")
        && !extension(raw).is_empty()
}

/// Resolve relative references against the tab's document, not the workspace.
/// Preserve the local:// namespace. Roots::resolve still performs the actual
/// path checks, including traversal checks on the original, unnormalised path.
pub(crate) fn relative_to<'a>(document: &str, target: &'a str) -> std::borrow::Cow<'a, str> {
    use std::borrow::Cow;
    if target.contains(':') || target.starts_with(['/', '\\']) {
        return Cow::Borrowed(target);
    }
    let raw = document.split(['?', '#']).next().unwrap_or_default();
    if let Some(last) = raw.rfind(['/', '\\']) {
        return Cow::Owned(format!("{}{target}", &raw[..=last]));
    }
    Cow::Borrowed(target)
}

pub(crate) fn is_html(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("html") || s.eq_ignore_ascii_case("htm"))
}

fn public_path(path: &Path) -> bool {
    path.components().all(|c| match c {
        Component::CurDir | Component::RootDir => true,
        Component::Normal(name) => {
            let name = name.to_string_lossy().to_lowercase();
            let base = name.split('.').next().unwrap_or("");
            !name.ends_with(['.', ' '])
                && !name.contains([':', '\0', '\\'])
                && !name.chars().any(char::is_control)
                && !name.starts_with(".env")
                && !name.starts_with("auth.db")
                && !name.starts_with(".omp")
                && !matches!(
                    name.as_str(),
                    ".git"
                        | ".ssh"
                        | ".codex"
                        | ".aws"
                        | ".gnupg"
                        | ".config"
                        | ".npmrc"
                        | ".netrc"
                        | "desktop-notes"
                        | "credentials"
                        | "credentials.json"
                        | "id_rsa"
                        | "id_ed25519"
                        | "auth.json"
                        | "desktop.ini"
                )
                && !matches!(base, "con" | "prn" | "nul" | "aux" | "conin$" | "conout$")
                && !((base.starts_with("com") || base.starts_with("lpt"))
                    && base.len() == 4
                    && base.as_bytes()[3].is_ascii_digit())
                && ![".pem", ".pfx", ".key", ".p12", ".db", ".sqlite", ".sqlite3"]
                    .iter()
                    .any(|ext| name.ends_with(ext))
        }
        Component::Prefix(p) => {
            matches!(p.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_))
        }
        Component::ParentDir => false,
    })
}

fn normal(raw: &str) -> Result<PathBuf, String> {
    let name = raw.split(['?', '#']).next().unwrap_or_default();
    let decoded = percent_decode_str(name).decode_utf8().map_err(|_| "无效路径编码")?;
    if decoded.starts_with("//")
        || decoded.starts_with("\\\\")
        || decoded.contains('\0')
        || decoded.replace('\\', "/").split('/').any(|s| s == "..")
    {
        return Err("无法打开此路径".into());
    }
    let path = PathBuf::from(decoded.as_ref());
    if !public_path(&path) {
        return Err("此资源不可预览".into());
    }
    Ok(path)
}

pub(crate) fn inside(root: &Path, relative: &Path) -> Option<PathBuf> {
    if !root.is_absolute() || relative.is_absolute() || !public_path(relative) || !public_path(root) {
        return None;
    }
    let root = fs::canonicalize(root).ok()?;
    if !public_path(&root) {
        return None;
    }
    let candidate = root.join(relative);
    let mut cursor = root.clone();
    for part in relative.components() {
        if !matches!(part, Component::Normal(_) | Component::CurDir) {
            return None;
        }
        cursor.push(part);
        let m = fs::symlink_metadata(&cursor).ok()?;
        if m.is_symlink() {
            return None;
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if m.file_attributes() & 0x400 != 0 {
                return None;
            }
        }
    }
    let real = fs::canonicalize(candidate).ok()?;
    (real.starts_with(&root) && public_path(&real) && real.is_file()).then_some(real)
}

pub(crate) fn static_path(root: &Path, raw: &str) -> Option<PathBuf> {
    let path = normal(raw).ok()?;
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    if !matches!(
        extension.as_str(),
        "css"
            | "js"
            | "mjs"
            | "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "svg"
            | "ico"
            | "webp"
            | "avif"
            | "woff"
            | "woff2"
            | "ttf"
            | "otf"
    ) {
        return None;
    }
    inside(root, &path)
}

impl Roots {
    pub fn resolve(&self, raw: &str) -> Result<PathBuf, String> {
        let (root, path) = if let Some(local) = raw.strip_prefix("local://") {
            let root = self.local.as_deref().ok_or("无法定位会话附件目录")?;
            (root, normal(local)?)
        } else {
            let path = if raw.starts_with("file:///") {
                let encoded = raw.strip_prefix("file:///").ok_or("无效文件链接")?;
                if encoded.starts_with(['/', '\\']) {
                    return Err("无效文件链接".into());
                }
                normal(encoded)?;
                let path = Url::parse(raw).ok().and_then(|u| u.to_file_path().ok()).ok_or("无效文件链接")?;
                if !public_path(&path) {
                    return Err("此资源不可预览".into());
                }
                path
            } else {
                normal(raw)?
            };
            (self.cwd.as_path(), path)
        };
        let relative =
            if path.is_absolute() { path.strip_prefix(root).map_err(|_| "链接超出工作区")? } else { &path };
        inside(root, relative).ok_or_else(|| "文件不存在或超出可读取范围".into())
    }
}

pub(crate) fn read_bytes(path: &Path, limit: usize) -> Result<Vec<u8>, String> {
    let file = fs::File::open(path).map_err(|_| "无法读取文件")?;
    let meta = file.metadata().map_err(|_| "无法读取文件信息")?;
    if !meta.is_file() || meta.len() > limit as u64 {
        return Err("文件过大或格式不支持".into());
    }
    let mut buf = Vec::with_capacity(meta.len() as usize);
    file.take(limit as u64 + 1).read_to_end(&mut buf).map_err(|_| "读取失败")?;
    if buf.len() > limit {
        return Err("文件过大".into());
    }
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn m2_webview_resource_boundary() {
        let root = std::env::temp_dir().join(format!(
            "reader-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(root.join("assets")).unwrap();
        for item in [
            "assets/图 标.svg",
            "index.html",
            "auth.db",
            "auth.db.js",
            ".env.js",
            "secret.txt",
            "main.js",
            "x.css",
            "a.woff2",
        ] {
            fs::write(root.join(item), "data").unwrap();
        }
        let roots = Roots { cwd: root.clone(), local: Some(root.clone()) };
        assert!(roots.resolve("local://index.html#header").is_ok());
        let uri = Url::from_file_path(root.join("index.html")).unwrap();
        assert!(roots.resolve(uri.as_str()).is_ok(), "{uri}");
        for p in ["assets/图%20标.svg", "main.js?cache=true", "x.css", "a.woff2"] {
            assert!(static_path(&root, p).is_some(), "{p}");
        }
        for p in [
            "../main.js",
            "assets/..%2fmain.js",
            "%2e%2e%5cmain.js",
            "auth.db",
            "auth.db.js",
            ".env.js",
            "secret.txt",
            "http://host/main.js",
            "\\\\host\\doc\\file.js",
            "main.js:stream.js",
            "main.js%00",
            "index.html",
        ] {
            assert!(static_path(&root, p).is_none(), "{p}");
        }
        for p in [
            "file:///C:/Windows/x.html",
            "local://../main.js",
            "local://auth.db",
            "javascript:noop()",
            "data:text/html,trick",
            "http://u:p@host/path",
            "http://user@host/",
            "https://host/\r\n",
        ] {
            assert!(roots.resolve(p).is_err() && external(p).is_none(), "{p}");
        }
        assert!(external("https://example.org/a?q=b").is_some());
        fs::remove_dir_all(root).unwrap();
    }
}

// Keep the top-level document on an isolated, non-resolving origin. A local
// request never falls through to the network, including a missing resource.
pub(crate) const DOCUMENT: &str = "https://catboy-preview.invalid/document.html";
const ORIGIN: &str = "https://catboy-preview.invalid/";
pub(crate) fn local_response(file: &Path, url: &str, method: &str) -> Option<(Vec<u8>, String)> {
    if method != "GET" {
        return None;
    }
    let root = file.parent()?;
    let (path, mime) = if url == DOCUMENT {
        let checked = inside(root, Path::new(file.file_name()?))?;
        if checked != file || !is_html(file) {
            return None;
        }
        (checked, "text/html; charset=utf-8")
    } else {
        let path = static_path(root, url.strip_prefix(ORIGIN)?)?;
        let mime = match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "css" => "text/css; charset=utf-8",
            "mjs" | "js" => "text/javascript; charset=utf-8",
            "svg" => "image/svg+xml",
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "ico" => "image/x-icon",
            "webp" => "image/webp",
            "avif" => "image/avif",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "ttf" => "font/ttf",
            "otf" => "font/otf",
            _ => return None,
        };
        (path, mime)
    };
    let mut headers = format!(
        "Content-Type: {mime}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n"
    );
    if is_html(&path) {
        headers.push_str(&format!(
            "Content-Security-Policy: sandbox allow-scripts; default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline' {ORIGIN}; style-src 'unsafe-inline' {ORIGIN}; img-src data: {ORIGIN}; font-src data: {ORIGIN}\r\n"
        ));
    } else {
        // A sandboxed page has an opaque origin, including for local webfonts.
        headers.push_str("Access-Control-Allow-Origin: null\r\n");
    }
    Some((read_bytes(&path, 20 * 1024 * 1024).ok()?, headers))
}

#[cfg(test)]
mod sandbox_tests {
    use super::*;
    #[test]
    fn m2_webview_responds_only_to_its_document_and_static_get() {
        let dir = std::env::temp_dir().join(format!("m2-doc-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        for name in [
            "doc.html",
            "report.js",
            "report.css",
            "report.png",
            "report.woff2",
            "other.html",
            "auth.db",
            ".env.dev.js",
        ] {
            fs::write(dir.join(name), name).unwrap();
        }
        let doc = dir.join("doc.html").canonicalize().unwrap();
        let (data, headers) = local_response(&doc, DOCUMENT, "GET").unwrap();
        assert_eq!(data, b"doc.html");
        assert!(headers.contains("sandbox allow-scripts;") && headers.contains("default-src 'none'"));
        for name in ["report.css", "report.js", "report.png", "report.woff2"] {
            let url = format!("{ORIGIN}{name}?v=1");
            assert_eq!(local_response(&doc, &url, "GET").unwrap().0, name.as_bytes());
            assert!(local_response(&doc, &url, "POST").is_none());
        }
        for name in ["../doc.html", "other.html", ".env.dev.js", "auth.db", "%2e%2e%2freport.css"] {
            assert!(local_response(&doc, &format!("{ORIGIN}{name}"), "GET").is_none());
        }
        for url in [
            "file:///etc/file.js",
            "https://outside.test/report.css",
            "https://catboy-preview.invalid.other/report.js",
        ] {
            assert!(local_response(&doc, url, "GET").is_none());
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
