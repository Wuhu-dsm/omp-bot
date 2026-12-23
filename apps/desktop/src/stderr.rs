//! 排空子进程 stderr 到有界脱敏环形缓冲，避免阻塞与密钥泄露。
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader},
    process::ChildStderr,
    sync::{Arc, Mutex},
    thread,
};

const MAX_TAIL_BYTES: usize = 16 * 1024;
const MAX_SUMMARY_BYTES: usize = 2 * 1024;

#[derive(Clone)]
pub(crate) struct StderrTail {
    buf: Arc<Mutex<VecDeque<u8>>>,
}

impl StderrTail {
    pub(crate) fn spawn(stderr: ChildStderr, secret: Option<String>) -> Self {
        let buf = Arc::new(Mutex::new(VecDeque::new()));
        let shared = Arc::clone(&buf);
        let secret = secret.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
        thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut line = Vec::new();
            loop {
                line.clear();
                let Ok(n) = reader.read_until(b'\n', &mut line) else {
                    break;
                };
                if n == 0 {
                    break;
                }
                if line.len() > MAX_TAIL_BYTES {
                    let drop_len = line.len() - MAX_TAIL_BYTES;
                    line.drain(..drop_len);
                }
                let text = String::from_utf8_lossy(&line);
                let clean = sanitize(&text, secret.as_deref());
                let mut ring = shared.lock().unwrap_or_else(|e| e.into_inner());
                push_bounded(&mut ring, clean.as_bytes());
            }
        });
        Self { buf }
    }

    pub(crate) fn summary(&self) -> String {
        let ring = self.buf.lock().unwrap_or_else(|e| e.into_inner());
        if ring.is_empty() {
            return String::new();
        }
        let bytes: Vec<u8> = ring.iter().copied().collect();
        let start = bytes.len().saturating_sub(MAX_SUMMARY_BYTES);
        String::from_utf8_lossy(&bytes[start..]).trim().to_owned()
    }
}

fn push_bounded(ring: &mut VecDeque<u8>, bytes: &[u8]) {
    if bytes.len() >= MAX_TAIL_BYTES {
        ring.clear();
        ring.extend(&bytes[bytes.len() - MAX_TAIL_BYTES..]);
        return;
    }
    let overflow = ring.len().saturating_add(bytes.len()).saturating_sub(MAX_TAIL_BYTES);
    if overflow > 0 {
        ring.drain(..overflow);
    }
    ring.extend(bytes);
}

fn is_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'+' | b'/' | b'=')
}

fn is_sk_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')
}

fn redact_bearer(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if i + 7 <= bytes.len()
            && bytes[i..i + 7].eq_ignore_ascii_case(b"bearer ")
            && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric())
        {
            out.push_str(&input[i..i + 7]);
            let mut j = i + 7;
            while j < bytes.len() && bytes[j] == b' ' {
                out.push(' ');
                j += 1;
            }
            let start = j;
            while j < bytes.len() && is_token_char(bytes[j]) {
                j += 1;
            }
            if j > start {
                out.push_str("[REDACTED]");
                i = j;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn redact_sk(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if i + 3 <= bytes.len()
            && &bytes[i..i + 3] == b"sk-"
            && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric())
        {
            let mut j = i + 3;
            while j < bytes.len() && is_sk_char(bytes[j]) {
                j += 1;
            }
            if j - (i + 3) >= 8 {
                out.push_str("sk-[REDACTED]");
                i = j;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub(crate) fn sanitize(input: &str, secret: Option<&str>) -> String {
    let mut text = match secret {
        Some(key) if !key.is_empty() => input.replace(key, "[REDACTED]"),
        _ => input.to_owned(),
    };
    text = redact_bearer(&text);
    text = redact_sk(&text);
    text.chars()
        .map(|c| {
            if c.is_control() && !matches!(c, '\n' | '\r' | '\t') {
                ' '
            } else {
                c
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_redacts_api_keys_bearer_and_sk_tokens() {
        let out = sanitize(
            "auth failed: Bearer eyJhbGciOiJIUzI1NiJ9.abc, key=sk-proj1234567890, raw=my-local-secret\x1b[31m ask-question-long",
            Some("my-local-secret"),
        );
        assert!(!out.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(!out.contains("sk-proj1234567890"));
        assert!(!out.contains("my-local-secret"));
        assert!(!out.contains('\x1b'));
        assert!(out.contains("Bearer [REDACTED]"));
        assert!(out.contains("sk-[REDACTED]"));
        assert!(out.contains("raw=[REDACTED]"));
        assert!(out.contains("ask-question-long"));
    }

    #[test]
    fn ring_buffer_keeps_only_the_bounded_tail() {
        let mut ring = VecDeque::new();
        let big = vec![b'a'; MAX_TAIL_BYTES + 100];
        push_bounded(&mut ring, &big);
        push_bounded(&mut ring, b"END");
        assert_eq!(ring.len(), MAX_TAIL_BYTES);
        let tail: Vec<u8> = ring.iter().copied().collect();
        assert!(tail.ends_with(b"END"));
    }
}
