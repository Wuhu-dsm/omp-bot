//! `omp-bot` 与 `rune-window` 之间有界 JSONL IPC 信封与校验工具。
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::io::{self, BufRead, Write};

pub const PROTOCOL_VERSION: u32 = 1;
pub const MAX_IPC_LINE_BYTES: usize = 8 * 1024 * 1024;

/// 校验窗口 ID：仅允许非空 ASCII 字母、数字与 `-`（上限 64 字节）。
pub fn valid_window_id(window: &str) -> bool {
    !window.is_empty()
        && window.len() <= 64
        && window
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// 读取单条有界行，剥离末尾 `\r?\n`；超限返回 `InvalidData`，正常 EOF 返回 `Ok(None)`。
pub fn read_bounded_line(reader: &mut impl BufRead, limit: usize) -> io::Result<Option<String>> {
    let mut buf = Vec::new();
    let mut saw_any = false;
    // 允许最多 1 字节的末尾 `\r`，在剥离 `\r` 后再按 `limit` 精确判定。
    let raw_limit = limit.saturating_add(1);
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            if !saw_any {
                return Ok(None);
            }
            break;
        }
        saw_any = true;
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            if buf.len().saturating_add(pos) > raw_limit {
                reader.consume(pos + 1);
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "IPC 消息超过长度上限",
                ));
            }
            buf.extend_from_slice(&available[..pos]);
            reader.consume(pos + 1);
            break;
        }
        let len = available.len();
        if buf.len().saturating_add(len) > raw_limit {
            reader.consume(len);
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "IPC 消息超过长度上限",
            ));
        }
        buf.extend_from_slice(available);
        reader.consume(len);
    }
    if buf.last() == Some(&b'\r') {
        buf.pop();
    }
    if buf.len() > limit {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "IPC 消息超过长度上限",
        ));
    }
    let line = String::from_utf8(buf)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "IPC 消息不是有效 UTF-8"))?;
    Ok(Some(line))
}

/// 将单条消息原子序列化为一行 JSONL 并立即 flush。
pub fn write_json_line(out: &mut impl Write, msg: &impl Serialize) -> io::Result<()> {
    let mut buf = serde_json::to_vec(msg)?;
    buf.push(b'\n');
    out.write_all(&buf)?;
    out.flush()
}

/// 宿主发送给 `rune-window` 的强类型信封。开放式 TSP 节点和动作载荷保留 `Value`。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
pub enum HostToUi {
    Bind {
        window: String,
        binding: Value,
        sf: String,
        s: u64,
        sync_draft: bool,
        nodes: Vec<Value>,
        suspended: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        effects: Option<Vec<Value>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        image_blobs: Option<Vec<Value>>,
        #[serde(flatten)]
        extra: Map<String, Value>,
    },
    Patch {
        window: String,
        binding: Value,
        sf: String,
        s: u64,
        from: u64,
        sync_draft: bool,
        ops: Vec<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        image_blobs: Option<Vec<Value>>,
        #[serde(flatten)]
        extra: Map<String, Value>,
    },
    Reset {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        window: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        binding: Option<Value>,
        #[serde(flatten)]
        extra: Map<String, Value>,
    },
    Ack {
        binding: Value,
        accepted: bool,
        keep: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        edit: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        result: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        next: Option<Value>,
        #[serde(flatten)]
        extra: Map<String, Value>,
    },
    Notice {
        text: String,
        readonly: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        setup: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rev: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        port: Option<u16>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        recover: Option<String>,
    },
    Setup {
        page: String,
        rev: u64,
        names: Vec<String>,
        #[serde(rename = "canLogin", default, skip_serializing_if = "Option::is_none")]
        can_login: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        selected: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<usize>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        steps: Option<usize>,
    },
    Agents {
        binding: Value,
        entries: Vec<Value>,
    },
    AgentAck {
        binding: Value,
        accepted: bool,
        #[serde(flatten)]
        extra: Map<String, Value>,
    },
    FilesResult {
        binding: Value,
        sf: Value,
        request: Value,
        accepted: bool,
        entries: Vec<Value>,
        errors: Vec<Value>,
    },
    FilesError {
        binding: Value,
        sf: Value,
        name: String,
        reason: String,
    },
    Quit,
}

impl HostToUi {
    pub fn notice(text: impl Into<String>, readonly: bool) -> Self {
        Self::Notice {
            text: text.into(),
            readonly,
            setup: None,
            rev: None,
            port: None,
            model: None,
            recover: None,
        }
    }

    pub fn ack(binding: Value, accepted: bool, keep: bool) -> Self {
        Self::Ack {
            binding,
            accepted,
            keep,
            edit: None,
            text: None,
            result: None,
            next: None,
            extra: Map::new(),
        }
    }

    pub fn quit() -> Self {
        Self::Quit
    }
}

/// `rune-window` 发送给宿主的强类型信封。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum UiToHost {
    Closed {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        window: Option<String>,
    },
    Intent {
        window: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        binding: Option<Value>,
        event: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        files: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        file_slots: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        composer: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        seq: Option<u64>,
        #[serde(flatten)]
        extra: Map<String, Value>,
    },
    Applied {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        window: Option<String>,
        #[serde(flatten)]
        extra: Map<String, Value>,
    },
    Loaded {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        window: Option<String>,
        #[serde(flatten)]
        extra: Map<String, Value>,
    },
    Error {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        window: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
        #[serde(flatten)]
        extra: Map<String, Value>,
    },
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Cursor;

    #[test]
    fn valid_window_id_accepts_alnum_dash_and_rejects_bad_chars() {
        assert!(valid_window_id("main"));
        assert!(valid_window_id("second-1"));
        assert!(!valid_window_id(""));
        assert!(!valid_window_id("main;evil"));
        assert!(!valid_window_id("main/sub"));
        assert!(!valid_window_id("main "));
        assert!(!valid_window_id(&"a".repeat(65)));
    }

    #[test]
    fn read_bounded_line_enforces_limit_strips_crlf_and_handles_eof() {
        let mut cursor = Cursor::new(b"hello\r\nworld\n".to_vec());
        assert_eq!(read_bounded_line(&mut cursor, 5).unwrap().as_deref(), Some("hello"));
        assert_eq!(read_bounded_line(&mut cursor, 5).unwrap().as_deref(), Some("world"));
        assert_eq!(read_bounded_line(&mut cursor, 5).unwrap(), None);

        let mut oversize = Cursor::new(b"123456\n".to_vec());
        assert_eq!(
            read_bounded_line(&mut oversize, 5).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );

        let mut no_nl = Cursor::new(b"abc".to_vec());
        assert_eq!(read_bounded_line(&mut no_nl, 3).unwrap().as_deref(), Some("abc"));
        assert_eq!(read_bounded_line(&mut no_nl, 3).unwrap(), None);
    }

    #[test]
    fn host_to_ui_round_trips_existing_wire_json() {
        for sample in [
            json!({"op":"bind","window":"main","binding":{"root":"r"},"sf":"s","s":1,"sync_draft":false,"nodes":[{"id":"a"}],"suspended":false,"effects":[["focus","a"]],"model":"m"}),
            json!({"op":"patch","window":"second","binding":{"root":"r"},"sf":"s","s":2,"from":1,"sync_draft":true,"ops":[["del","a"]],"image_blobs":[{"id":"b"}]}),
            json!({"op":"reset","window":"main"}),
            json!({"op":"ack","binding":{"root":"r"},"accepted":true,"keep":false,"edit":true,"text":"hi","result":{"ok":true}}),
            json!({"op":"notice","text":"提示","readonly":true,"setup":true,"rev":0,"port":7863,"model":"m"}),
            json!({"op":"setup","page":"updates","rev":2,"names":["auto","notify"],"selected":"notify","step":2,"steps":3}),
            json!({"op":"setup","page":"ready","rev":3,"names":[],"canLogin":true}),
            json!({"op":"agents","binding":{"root":"r"},"entries":[{"id":"t1","status":"idle"}]}),
            json!({"op":"agent-ack","binding":{"root":"r"},"accepted":true}),
            json!({"op":"files-result","binding":{"root":"r"},"sf":"s","request":1,"accepted":true,"entries":[],"errors":[]}),
            json!({"op":"files-error","binding":{"root":"r"},"sf":"s","name":"a.png","reason":"bad"}),
            json!({"op":"quit"}),
        ] {
            let typed: HostToUi = serde_json::from_value(sample.clone()).expect(&sample.to_string());
            let mut line = Vec::new();
            write_json_line(&mut line, &typed).unwrap();
            assert!(line.ends_with(b"\n"));
            let back: Value = serde_json::from_slice(&line).unwrap();
            assert_eq!(back, sample);
        }
    }

    #[test]
    fn ui_to_host_round_trips_and_preserves_unexpected_fields() {
        for sample in [
            json!({"kind":"closed","window":"main"}),
            json!({"kind":"intent","window":"second","binding":{"root":"r"},"event":{"ev":"send","text":"hi"},"files":["a.txt"],"level":"high"}),
            json!({"kind":"applied","window":"main","tag":1,"draft":""}),
            json!({"kind":"loaded","window":"main","tag":2,"resources":[]}),
            json!({"kind":"error","window":"main","message":"不支持该验证操作"}),
        ] {
            let typed: UiToHost = serde_json::from_value(sample.clone()).expect(&sample.to_string());
            let back = serde_json::to_value(&typed).unwrap();
            assert_eq!(back, sample);
        }
    }
}
