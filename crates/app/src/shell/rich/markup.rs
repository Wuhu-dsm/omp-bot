//! Transform standalone document/media constructs before Rune parses Markdown.
//! Preserve code fences byte-for-byte. HTML is never executable in a transcript.
use std::borrow::Cow;

pub(super) fn fence(language: &str, content: &str) -> String {
    let max =
        content.lines().map(|s| s.trim_start().bytes().take_while(|&c| c == b'~').count()).max().unwrap_or(0);
    let delimiter = "~".repeat(3.max(max + 1));
    format!("{delimiter}{language}\n{content}\n{delimiter}")
}

fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let mut tail = tag.split_once(char::is_whitespace)?.1;
    while !tail.is_empty() {
        tail = tail.trim_start();
        let end = tail.find(|c: char| c == '=' || c.is_whitespace())?;
        let key = &tail[..end];
        tail = tail[end..].trim_start();
        let Some(after) = tail.strip_prefix('=') else { continue };
        tail = after.trim_start();
        let value;
        if let Some(quote) = tail.chars().next().filter(|c| matches!(c, '\'' | '"')) {
            let (v, after) = tail[1..].split_once(quote)?;
            value = v;
            tail = after;
        } else {
            let end = tail.find(|c: char| c.is_whitespace() || c == '>').unwrap_or(tail.len());
            value = &tail[..end];
            tail = &tail[end..];
        }
        if key.eq_ignore_ascii_case(name) {
            return Some(value);
        }
    }
    None
}

pub(in crate::shell) fn normalize(src: &str) -> Cow<'_, str> {
    if !src.contains('<') {
        return Cow::Borrowed(src);
    }
    let raw = src.trim_start_matches(['\u{feff}', '\n', '\r', ' ', '\t']);
    let head = raw.get(..raw.floor_char_boundary(raw.len().min(32))).unwrap_or_default().to_ascii_lowercase();
    if ["<!doctype html", "<html", "<head>", "<body", "<script", "<style"].iter().any(|s| head.starts_with(s)) {
        return Cow::Owned(fence("html", src));
    }
    if head.starts_with("<svg") && raw.trim_end().ends_with("</svg>") {
        return Cow::Owned(fence("svg", raw));
    }
    let mut output = String::new();
    let mut in_code = None;
    let mut offset = 0;
    let mut copied = 0;
    for part in src.split_inclusive('\n') {
        let line = part.trim();
        offset += part.len();
        if line.starts_with("```") || line.starts_with("~~~") {
            let ch = line.as_bytes()[0];
            let num = line.bytes().take_while(|&v| v == ch).count();
            match in_code {
                Some((c, n)) if c == ch && num >= n && line[num..].trim().is_empty() => in_code = None,
                None => in_code = Some((ch, num)),
                _ => {}
            }
            continue;
        }
        if in_code.is_some() {
            continue;
        }
        let iframe = line.get(..7).is_some_and(|tag| tag.eq_ignore_ascii_case("<iframe"));
        let image = line.get(..4).is_some_and(|tag| tag.eq_ignore_ascii_case("<img"));
        if !iframe && !image {
            continue;
        }
        let Some((tag, rest)) = line.split_once('>') else { continue };
        let Some(url) = attr(tag, "src") else { continue };
        if url.chars().any(char::is_control) {
            continue;
        }
        output.push_str(&src[copied..offset - part.len()]);
        copied = offset;
        if iframe {
            let title = attr(tag, "title").unwrap_or("嵌入网页");
            output.push_str(&fence("omp-iframe", &format!("{url}\n{title}")));
            output.push_str(rest.trim_start_matches("</iframe>"));
        } else {
            let title = attr(tag, "alt").unwrap_or("图片").replace(['[', ']'], "");
            let path = url.replace(' ', "%20").replace(')', "%29").replace('(', "%28");
            output.push_str(&format!("![{title}]({path}){rest}"))
        }
        if part.ends_with('\n') {
            output.push('\n')
        }
    }
    if copied == 0 {
        return Cow::Borrowed(src);
    }
    output.push_str(&src[copied..]);
    Cow::Owned(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn html_is_code_even_when_it_contains_an_iframe() {
        let raw = "<!DOCTYPE html>\n<iframe src='report.html'></iframe>\n~~~\n</html>";
        let code = normalize(raw);
        assert!(code.starts_with("~~~~html") && code.contains(raw) && !code.contains("omp-iframe"));
        let wrapped = "```html\n<img src='test.jpg'>\n```";
        assert_eq!(normalize(wrapped), wrapped);
        assert!(normalize("<iframe src=\"https://example.org\" title=\"报告\"></iframe>").contains("omp-iframe"));
        assert!(normalize("<img alt='图片' src='one.png'>").contains("![图片](one.png)"));
    }
}
