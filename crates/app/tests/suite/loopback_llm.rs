#![allow(dead_code)]

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use serde_json::{Value, json};

#[derive(Debug, Clone)]
pub enum LoopbackTurnScript {
    Text {
        reasoning: String,
        body: String,
    },
    SlowStream {
        reasoning: String,
        initial_chunk: String,
        hold_ms: u64,
    },
    ToolCall {
        tool_call_id: String,
        tool_name: String,
        arguments_json: String,
        follow_up_reasoning: String,
        follow_up_body: String,
    },
}

pub const RESUME: &str = "重启后请继续上个话题 [[RESUME_A]]";

pub const FOLLOW_UP: &str = "第二轮追问：确认历史未被覆盖";
pub const FRESH: &str = "重启后新建会话 2+2";

// Inspect the actual main request, independently of the scripted answer. Retain only verdicts.
pub fn history_check(messages: &[Value]) -> Option<(&'static str, bool)> {
    let (last, prior) = messages.split_last()?;
    if last["role"] != "user" { return None; }
    let content = last["content"].to_string();
    let prompt = [FOLLOW_UP, RESUME, FRESH].into_iter().find(|s| content.contains(s))?;
    let seen = |role: &str, marker: &str| prior.iter()
        .filter(|m| m["role"] == role && m["content"].to_string().contains(marker)).count();
    let valid = if prompt == FRESH {
        prior.iter().all(|m| !matches!(m["role"].as_str(), Some("user" | "assistant" | "tool")))
    } else {
        seen("user", "[[FIRST_A]]") == 1 && seen("assistant", "Architecture Overview") == 1
            && seen("user", "[[FIRST_B]]") == 0
    };
    Some((prompt, valid))
}

#[derive(Default)]
struct ServerScriptState {
    last_messages: Vec<Value>,
    side_queries: usize,
    saw_note: bool,
    release_main: bool,
    fail_next: bool,
    turns: VecDeque<LoopbackTurnScript>,
    pending_tool_follow_up: Option<(String, String)>,
    main_requests: usize,
    helper_requests: usize,
    prediction_requests: usize,
    history_checks: Vec<(&'static str, bool)>,
}

pub struct LoopbackLlmServer {
    port: u16,
    stop: Arc<AtomicBool>,
    state: Arc<Mutex<ServerScriptState>>,
    accept_thread: Option<JoinHandle<()>>,
}

impl LoopbackLlmServer {
    pub fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback llm listener");
        listener.set_nonblocking(true).expect("nonblocking listener");
        let port = listener.local_addr().unwrap().port();
        let stop = Arc::new(AtomicBool::new(false));
        let state = Arc::new(Mutex::new(ServerScriptState::default()));
        let seq = Arc::new(AtomicUsize::new(0));

        let stop_bg = Arc::clone(&stop);
        let state_bg = Arc::clone(&state);
        let accept_thread = thread::spawn(move || {
            while !stop_bg.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let st = Arc::clone(&state_bg);
                        let stop_conn = Arc::clone(&stop_bg);
                        let idx = seq.fetch_add(1, Ordering::Relaxed);
                        thread::spawn(move || handle_connection(stream, st, stop_conn, idx));
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });

        Self {
            port,
            stop,
            state,
            accept_thread: Some(accept_thread),
        }
    }

    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}/v1", self.port)
    }

    pub fn push_turn(&self, script: LoopbackTurnScript) {
        let mut state = self.state.lock().unwrap();
        if matches!(&script, LoopbackTurnScript::SlowStream { .. }) {
            state.release_main = false;
        }
        state.turns.push_back(script);
    }

    pub fn history_for(&self, prompt: &str) -> Vec<bool> {
        self.state.lock().unwrap().history_checks.iter()
            .filter_map(|(key, valid)| (*key == prompt).then_some(*valid)).collect()
    }

    pub fn last_messages(&self) -> Vec<Value> {
        self.state.lock().unwrap().last_messages.clone()
    }
    pub fn saw_note(&self) -> bool {
        self.state.lock().unwrap().saw_note
    }
    pub fn side_queries(&self) -> usize {
        self.state.lock().unwrap().side_queries
    }
    pub fn release_main(&self) {
        self.state.lock().unwrap().release_main = true;
    }
    pub fn fail_next(&self) {
        self.state.lock().unwrap().fail_next = true;
    }

    pub fn main_request_count(&self) -> usize {
        self.state.lock().unwrap().main_requests
    }

    pub fn prediction_requests(&self) -> usize {
        self.state.lock().unwrap().prediction_requests
    }
    pub fn helper_request_count(&self) -> usize {
        self.state.lock().unwrap().helper_requests
    }

    pub fn write_models_yml(&self, agent_dir: &Path) {
        std::fs::create_dir_all(agent_dir).expect("create agent_dir");
        let yml = format!(
            "providers:\n  loopback:\n    baseUrl: {}\n    api: openai-completions\n    auth: none\n    models:\n      - id: loopback-model\n        name: Loopback Model\n        reasoning: true\n        input: [text]\n        contextWindow: 128000\n        maxTokens: 4096\n",
            self.base_url(),
        );
        std::fs::write(agent_dir.join("models.yml"), yml).expect("write models.yml");
    }
}

impl Drop for LoopbackLlmServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(h) = self.accept_thread.take() {
            let _ = h.join();
        }
    }
}

fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, Vec<u8>)> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).ok()? == 0 {
        return None;
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_string();
    let path = parts.next()?.to_string();

    let mut content_length: usize = 0;
    let mut chunked = false;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse().unwrap_or(0);
            } else if k.eq_ignore_ascii_case("transfer-encoding")
                && v.to_ascii_lowercase().contains("chunked")
            {
                chunked = true;
            }
        }
    }

    let mut body = Vec::new();
    if chunked {
        loop {
            let mut size_line = String::new();
            if reader.read_line(&mut size_line).ok()? == 0 {
                break;
            }
            let hex = size_line.trim().split(';').next().unwrap_or("").trim();
            let len = usize::from_str_radix(hex, 16).unwrap_or(0);
            if len == 0 {
                let mut trail = String::new();
                let _ = reader.read_line(&mut trail);
                break;
            }
            let mut chunk = vec![0_u8; len];
            reader.read_exact(&mut chunk).ok()?;
            body.extend_from_slice(&chunk);
            let mut crlf = [0_u8; 2];
            let _ = reader.read_exact(&mut crlf);
        }
    } else if content_length > 0 {
        body.resize(content_length, 0);
        reader.read_exact(&mut body).ok()?;
    }

    Some((method, path, body))
}

fn send_json(stream: &mut TcpStream, status: &str, payload: &Value) {
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "{}".into());
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn write_sse_headers(stream: &mut TcpStream) -> bool {
    let hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n";
    stream.write_all(hdr.as_bytes()).is_ok() && stream.flush().is_ok()
}

fn write_sse_data(stream: &mut TcpStream, data: &Value) -> bool {
    let line = format!("data: {}\n\n", serde_json::to_string(data).unwrap_or_default());
    stream.write_all(line.as_bytes()).is_ok() && stream.flush().is_ok()
}

fn write_sse_done(stream: &mut TcpStream) {
    let _ = stream.write_all(b"data: [DONE]\n\n");
    let _ = stream.flush();
}

fn handle_connection(
    mut stream: TcpStream,
    state: Arc<Mutex<ServerScriptState>>,
    stop: Arc<AtomicBool>,
    conn_idx: usize,
) {
    let Some((method, path, body)) = read_http_request(&mut stream) else {
        return;
    };
    if method == "GET" && path.ends_with("/models") {
        send_json(
            &mut stream,
            "200 OK",
            &json!({ "object": "list", "data": [{ "id": "loopback-model", "object": "model" }] }),
        );
        return;
    }
    if method != "POST" || !path.ends_with("/chat/completions") {
        send_json(&mut stream, "404 Not Found", &json!({ "error": "not found" }));
        return;
    }

    let parsed: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    if String::from_utf8_lossy(&body).contains("PRIVATE_MEMO_ONLY") {
        state.lock().unwrap().saw_note = true;
    }
    let want_stream = parsed.get("stream").and_then(Value::as_bool).unwrap_or(false);
    let is_main = parsed
        .get("tools")
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty());

    let last = parsed["messages"].as_array().and_then(|m| m.last()).cloned().unwrap_or_default();
    let last_body = last["content"].to_string();
    // The SDK forks the main conversation, including its tools. Classify
    // the final prediction prompt first instead of counting it as a new turn.
    if last_body.contains("<composer-prediction>") {
        state.lock().unwrap().prediction_requests += 1;
        if want_stream && write_sse_headers(&mut stream) {
            emit_text_turn(&mut stream, conn_idx, "", "继续核对这次结果");
        } else if !want_stream {
            send_json(
                &mut stream,
                "200 OK",
                &json!({"id":"prediction","object":"chat.completion",
                "model":"loopback-model","choices":[{"index":0,"message":{"role":"assistant","content":"继续核对这次结果"},"finish_reason":"stop"}]}),
            );
        }
        return;
    }
    if last_body.contains("[[SIDE_") {
        let attempt = {
            let mut script = state.lock().unwrap();
            script.side_queries += 1;
            script.side_queries
        };
        let slow = last_body.contains("[[SIDE_SLOW]]");
        let answer = if slow && attempt == 2 {
            "中断后侧问重试成功"
        } else if last_body.contains("[[SIDE_B]]") {
            "侧问追答完成"
        } else {
            "侧问独立回答"
        };
        if want_stream && write_sse_headers(&mut stream) {
            if slow && attempt == 1 {
                for _ in 0..80 {
                    if stop.load(Ordering::Acquire)
                        || !write_sse_data(
                            &mut stream,
                            &json!({
                        "id":"side-1","object":"chat.completion.chunk","model":"loopback-model",
                        "choices":[{"index":0,"delta":{"content":"…"},"finish_reason":null}]}),
                        )
                    {
                        return;
                    }
                    thread::sleep(Duration::from_millis(60));
                }
            }
            emit_text_turn(&mut stream, conn_idx, "", answer);
        } else if !want_stream {
            send_json(
                &mut stream,
                "200 OK",
                &json!({"id":"side-1","object":"chat.completion",
                "model":"loopback-model","choices":[{"index":0,"message":{"role":"assistant","content":answer},"finish_reason":"stop"}]}),
            );
        }
        return;
    }
    if !is_main {
        state.lock().unwrap().helper_requests += 1;
        if want_stream {
            if !write_sse_headers(&mut stream) {
                return;
            }
            let chunk = json!({
                "id": format!("helper-{conn_idx}"),
                "object": "chat.completion.chunk",
                "model": "loopback-model",
                "choices": [{ "index": 0, "delta": { "role": "assistant", "content": "Loopback Session Title" }, "finish_reason": "stop" }],
                "usage": { "prompt_tokens": 8, "completion_tokens": 4, "total_tokens": 12 }
            });
            let _ = write_sse_data(&mut stream, &chunk);
            write_sse_done(&mut stream);
        } else {
            send_json(
                &mut stream,
                "200 OK",
                &json!({
                    "id": format!("helper-{conn_idx}"),
                    "object": "chat.completion",
                    "model": "loopback-model",
                    "choices": [{ "index": 0, "message": { "role": "assistant", "content": "Loopback Session Title" }, "finish_reason": "stop" }],
                    "usage": { "prompt_tokens": 8, "completion_tokens": 4, "total_tokens": 12 }
                }),
            );
        }
        return;
    }

    let is_tool_followup = parsed
        .get("messages")
        .and_then(Value::as_array)
        .and_then(|msgs| msgs.last())
        .and_then(|m| m.get("role"))
        .and_then(Value::as_str)
        == Some("tool");

    let script = {
        let mut st = state.lock().unwrap();
        st.main_requests += 1;
        st.last_messages.push(last);
        if std::mem::take(&mut st.fail_next) {
            drop(st);
            send_json(
                &mut stream,
                "400 Bad Request",
                &json!({"error":{"message":"本轮可手动重试","type":"invalid_request_error"}}),
            );
            return;
        }
        if let Some(valid) = parsed["messages"].as_array().and_then(|msgs| history_check(msgs)) {
            st.history_checks.push(valid);
        }
        let call_num = st.main_requests;
        if is_tool_followup {
            let (reasoning, body) = st.pending_tool_follow_up.take().unwrap_or_else(|| {
                default_unique_turn(call_num, "Tool step observed and summarized cleanly.")
            });
            LoopbackTurnScript::Text { reasoning, body }
        } else if let Some(next) = st.turns.pop_front() {
            next
        } else {
            let (reasoning, body) = default_unique_turn(call_num, "Default deterministic loopback turn.");
            LoopbackTurnScript::Text { reasoning, body }
        }
    };

    if !write_sse_headers(&mut stream) {
        return;
    }

    match script {
        LoopbackTurnScript::Text { reasoning, body } => {
            emit_text_turn(&mut stream, conn_idx, &reasoning, &body);
        }
        LoopbackTurnScript::SlowStream {
            reasoning,
            initial_chunk,
            hold_ms,
        } => {
            let id = format!("chatcmpl-slow-{conn_idx}");
            let _ = write_sse_data(
                &mut stream,
                &json!({
                    "id": &id, "object": "chat.completion.chunk", "model": "loopback-model",
                    "choices": [{ "index": 0, "delta": { "role": "assistant", "reasoning_content": reasoning }, "finish_reason": null }]
                }),
            );
            let _ = write_sse_data(
                &mut stream,
                &json!({
                    "id": &id, "object": "chat.completion.chunk", "model": "loopback-model",
                    "choices": [{ "index": 0, "delta": { "content": initial_chunk }, "finish_reason": null }]
                }),
            );
            let mut waited = 0_u64;
            while waited < hold_ms && !stop.load(Ordering::Acquire) {
                if state.lock().unwrap().release_main {
                    break;
                }
                thread::sleep(Duration::from_millis(50));
                waited += 50;
                // Heartbeat empty delta or check if aborted
                if !write_sse_data(
                    &mut stream,
                    &json!({
                        "id": &id, "object": "chat.completion.chunk", "model": "loopback-model",
                        "choices": [{ "index": 0, "delta": {}, "finish_reason": null }]
                    }),
                ) {
                    return;
                }
            }
            let _ = write_sse_data(
                &mut stream,
                &json!({
                    "id": &id, "object": "chat.completion.chunk", "model": "loopback-model",
                    "choices": [{ "index": 0, "delta": {}, "finish_reason": "stop" }],
                    "usage": { "prompt_tokens": 24, "completion_tokens": 12, "total_tokens": 36 }
                }),
            );
            write_sse_done(&mut stream);
        }
        LoopbackTurnScript::ToolCall {
            tool_call_id,
            tool_name,
            arguments_json,
            follow_up_reasoning,
            follow_up_body,
        } => {
            state.lock().unwrap().pending_tool_follow_up =
                Some((follow_up_reasoning, follow_up_body));
            let id = format!("chatcmpl-tool-{conn_idx}");
            let _ = write_sse_data(
                &mut stream,
                &json!({
                    "id": &id, "object": "chat.completion.chunk", "model": "loopback-model",
                    "choices": [{
                        "index": 0,
                        "delta": {
                            "role": "assistant",
                            "reasoning_content": format!("Preparing tool invocation `{tool_name}` ({tool_call_id}) with verified parameters."),
                            "tool_calls": [{
                                "index": 0,
                                "id": tool_call_id,
                                "type": "function",
                                "function": { "name": tool_name, "arguments": arguments_json }
                            }]
                        },
                        "finish_reason": null
                    }]
                }),
            );
            let _ = write_sse_data(
                &mut stream,
                &json!({
                    "id": &id, "object": "chat.completion.chunk", "model": "loopback-model",
                    "choices": [{ "index": 0, "delta": {}, "finish_reason": "tool_calls" }],
                    "usage": { "prompt_tokens": 32, "completion_tokens": 18, "total_tokens": 50 }
                }),
            );
            write_sse_done(&mut stream);
        }
    }
}

fn emit_text_turn(stream: &mut TcpStream, conn_idx: usize, reasoning: &str, body: &str) {
    let id = format!("chatcmpl-{conn_idx}");
    if !reasoning.is_empty() {
        let _ = write_sse_data(
            stream,
            &json!({
                "id": &id, "object": "chat.completion.chunk", "model": "loopback-model",
                "choices": [{ "index": 0, "delta": { "role": "assistant", "reasoning_content": reasoning }, "finish_reason": null }]
            }),
        );
    }
    let mid = body.char_indices().nth(body.chars().count() / 2).map_or(body.len(), |(i, _)| i);
    for (idx, part) in [&body[..mid], &body[mid..]].into_iter().enumerate() {
        if part.is_empty() {
            continue;
        }
        let delta = if idx == 0 && reasoning.is_empty() {
            json!({ "role": "assistant", "content": part })
        } else {
            json!({ "content": part })
        };
        if !write_sse_data(
            stream,
            &json!({
                "id": &id, "object": "chat.completion.chunk", "model": "loopback-model",
                "choices": [{ "index": 0, "delta": delta, "finish_reason": null }]
            }),
        ) {
            return;
        }
    }
    let _ = write_sse_data(
        stream,
        &json!({
            "id": &id, "object": "chat.completion.chunk", "model": "loopback-model",
            "choices": [{ "index": 0, "delta": {}, "finish_reason": "stop" }],
            "usage": { "prompt_tokens": 48, "completion_tokens": 64, "total_tokens": 112 }
        }),
    );
    write_sse_done(stream);
}

pub fn default_unique_turn(seq: usize, topic: &str) -> (String, String) {
    let reasoning = format!(
        "Analyzing request #{seq} regarding {topic}. Verifying workspace boundaries, checking existing state transitions, and composing a clear multi-paragraph response without redundant loops."
    );
    let body = format!(
        "### Response #{seq}: {topic}\n\n\
         First paragraph for turn #{seq}: the dual-plane supervisor routed this prompt cleanly through the isolated loopback endpoint, keeping committed SQLite entries strictly separate from transient live streaming deltas.\n\n\
         Second paragraph for turn #{seq}: all workspace state, session metadata, and tool execution guarantees remain consistent across switches and cold restarts without duplicating or overwriting prior turns."
    );
    (reasoning, body)
}
