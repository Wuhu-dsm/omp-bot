"""Ephemeral HTTP fixtures for the independent Windows QA journeys. No external traffic."""
from pathlib import Path
import base64
import hashlib
import http.server
import json
import os
import shutil
import sys
import threading
import time

port_file, deny_file, allow_file = sys.argv[1], sys.argv[2], sys.argv[3]
lock = threading.Lock()
seq_box = [0]
root = Path(port_file).parent
project = root / "project"
m2 = sys.argv[4:] == ["m2"]

# Only the final user message can select a scene. Never log the prompt, headers or image bytes.
scenes = {
    "城市观测记录": "rich", "查看城市报告": "links", "整理观测数据": "hold",
    "待发原稿": "unmodified", "保留清单": "edited", "核对照片": "photo",
    "取消输出": "abort", "询问色温": "aside", "追问色温": "follow",
    "核对五处风景": "gallery",
}
answers = {
    "rich": """## 夜间测量

|位置|读数|
|---|---:|
|屋顶|21|

```chart
[8,13,21]
```

```mermaid
graph LR
A[Measure] --> B[Review]
```

$$x^2 + y^2 = z^2$$

```rust
let observation = ("rooftop", 21, [8, 13, 21], "sunrise and sunset", "spectral measurements", "long code sample", "retained-end");
```

```diff
- observations = 13
+ observations = 21
```

```ansi
\x1b[32m读数正常\x1b[0m
```

```html
<p>保留源码</p>
```

<iframe src="m2.html"></iframe>

城市场景已核对""",
    "hold": "主回复已经完成",
    "edited": "收到修改后的清单",
    "photo": "已核对这张照片",
    "unmodified": "原稿不应送达",
    "abort": "错误地等待了完整输出",
    "aside": "傍晚使用暖色照明",
    "follow": "色温建议为三千开尔文",
    "gallery": "五处风景均已核对",
}


def trace(kind, **values):
    with lock, (root / "observations.jsonl").open("a", encoding="utf-8") as log:
        print(json.dumps({"kind": kind, **values}), file=log)


def prepare_project(port):
    project.mkdir()
    assets = Path(__file__).resolve().parents[4] / "crates/app/assets"
    shutil.copyfile(assets / "catboy-app.png", project / "photo.png")
    for index, scene in enumerate(("lunar", "mushroom", "rooftops", "neon", "frontier"), 1):
        shutil.copyfile(assets / "previews" / f"{scene}.webp", project / f"gallery-{index}.webp")
    (project / "broken.png").write_bytes(b"not a PNG")
    with (project / "oversize.png").open("wb") as large:
        large.truncate(20 * 1024 * 1024 + 1)
    (project / "中文 路径.md").write_text("# 路径测试\n", encoding="utf-8")
    (project / "m2.md").write_text("# 屋顶观测手册\n\n## 设备\n\n天文望远镜已校准。\n", encoding="utf-8")
    (project / "m2.html").write_text("""<!doctype html><html lang="zh-CN"><meta charset="UTF-8">
<title>城市观测</title><link rel="stylesheet" href="m2.css">
<style>body{padding:24px;font:19px system-ui}img{width:96px}</style>
<img src="photo.png" alt="城市观测图标"><h2>夜间观测报告</h2><p id="status">资源未加载</p>
<script>window.inlineReady=true</script><script src="m2.js"></script></html>""", encoding="utf-8")
    (project / "m2.css").write_text("body{--fixture:ready;background:#e6f7ed;color:#144d37}", encoding="utf-8")
    (project / "m2.js").write_text("""addEventListener('load',()=>{
  const image=document.images[0];
  const ready=window.inlineReady && image.complete && image.naturalWidth>0 && image.naturalHeight>0 &&
    getComputedStyle(document.body).getPropertyValue('--fixture').trim()==='ready';
  if(ready) {
    document.getElementById('status').textContent='已载入脚本、样式和图片';
    if(location.hostname==='127.0.0.1') fetch('/m2-ready');
  }
})""", encoding="utf-8")
    answers["links"] = f"""```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 60"><rect width="160" height="60" rx="8" fill="#18344f"/><circle cx="110" cy="25" r="16" fill="#ffdf97"/></svg>
```

[观测手册](m2.md) · [查看详情](m2.html) · [会话附件](local://m2.md) · [会话网页](local://m2.html) · [在线报告](http://127.0.0.1:{port}/m2.html)

报告链接已生成"""


def request_scene(payload):
    messages = payload.get("messages") or []
    if not messages or messages[-1].get("role") != "user":
        return None
    content = messages[-1].get("content", "")
    parts = content if isinstance(content, list) else [{"text": content}]
    text = "\n".join(p.get("text", "") for p in parts)
    # Side questions can be sent without a tool list. Title and other helpers are not turns.
    if not payload.get("tools") and not payload.get("stream"):
        return None
    scene = next((name for marker, name in scenes.items() if marker in text), None)
    if scene is None:
        return None
    images = [p["image_url"]["url"] for p in parts if p.get("type") == "image_url"]
    image_hashes = []
    prefix = "data:image/webp;base64," if scene == "gallery" else "data:image/"
    for url in images:
        if not url.startswith(prefix) or ";base64," not in url:
            image_hashes.append("unexpected image transport")
        else:
            image_hashes.append(hashlib.sha256(base64.b64decode(url.split(",", 1)[1])).hexdigest())
    if scene == "gallery":
        if text.count("核对五处风景") != 1 or any(token in text for token in ("broken.png", "[6]", "\ufffc")):
            trace("unexpected", scene=scene)
    trace("request", scene=scene, images=image_hashes)
    return scene


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, fmt, *args): pass
    def _send_json(self, code, obj):
        raw = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(raw); self.wfile.flush()
    def _sse(self, obj):
        line = f"data: {obj if isinstance(obj, str) else json.dumps(obj)}\n\n".encode("utf-8")
        try: self.wfile.write(line); self.wfile.flush(); return True
        except OSError: return False

    def _asset(self):
        assets = {"/m2.html": "text/html", "/m2.js": "text/javascript",
                  "/m2.css": "text/css", "/photo.png": "image/png", "/m2-ready": "text/plain"}
        if not m2 or self.path not in assets:
            return False
        secret = any(k in self.headers for k in ("Authorization", "Cookie", "Proxy-Authorization"))
        trace("asset", path=self.path, credentials=secret)
        data = (project / self.path[1:]).read_bytes() if self.path != "/m2-ready" else b"ok"
        self.send_response(200)
        self.send_header("Content-Type", assets[self.path])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)
        return True

    def _scene(self, cid, scene):
        def send(delta, final=False):
            event = {"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                     "choices": [{"index": 0, "delta": delta, "finish_reason": "stop" if final else None}]}
            if final:
                event["usage"] = {"prompt_tokens": 30, "completion_tokens": 42, "total_tokens": 72}
            return self._sse(event)

        send({"role": "assistant", "reasoning_content": "逐项核对观测结果"})
        if scene in {"rich", "hold", "abort"}:
            lead = {"rich": "整理测量记录", "hold": "等待汇总全部测量", "abort": "准备长篇解说"}[scene]
            send({"content": lead + "\n\n"})
            # Wait on a real UI or SQL observation, never on an assumed rendering duration.
            deadline = time.monotonic() + 90
            while not (root / (scene + ".release")).exists():
                if time.monotonic() > deadline:
                    trace("timeout", scene=scene)
                    return
                time.sleep(0.1)
                if not send({}):
                    trace("cancelled", scene=scene)
                    return
        send({"content": answers[scene]})
        send({}, final=True)
        self._sse("[DONE]")
        trace("finished", scene=scene)

    def do_GET(self):
        if self._asset():
            return
        if self.path.endswith("/models"):
            self._send_json(200, {"object": "list", "data": [{"id": "loopback-model", "object": "model"}]})
        else:
            self._send_json(404, {"error": "not found"})
    def do_POST(self):
        if not self.path.endswith("/chat/completions"):
            self._send_json(404, {"error": "not found"}); return
        n = int(self.headers.get("Content-Length") or "0")
        parsed = json.loads((self.rfile.read(n) if n > 0 else b"{}").decode("utf-8", "replace"))
        is_main = isinstance(parsed.get("tools"), list) and len(parsed["tools"]) > 0
        scene = request_scene(parsed) if m2 else None
        if not is_main and scene is None:
            self._send_json(200, {
                "id": "helper-1", "object": "chat.completion", "model": "loopback-model",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "L35 Loopback Session"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 8, "completion_tokens": 4, "total_tokens": 12},
            })
            return
        with lock:
            seq_box[0] += 1
            seq = seq_box[0]
        msgs = parsed.get("messages") or []
        last_role = (msgs[-1].get("role") if msgs else "")
        last_txt = json.dumps(msgs[-1], ensure_ascii=False) if msgs else ""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        cid = f"chatcmpl-l35-{seq}"
        if scene:
            self._scene(cid, scene)
            return
        if m2:
            trace("unexpected")
        if "[[SLOW]]" in last_txt and last_role == "user":
            self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": f"Slow stream #{seq} started."}, "finish_reason": None}]})
            self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                "choices": [{"index": 0, "delta": {"content": "Streaming slow response for <1s abort verification..."}, "finish_reason": None}]})
            waited = 0.0
            while waited < 8.0:
                time.sleep(0.05); waited += 0.05
                if not self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                    "choices": [{"index": 0, "delta": {}, "finish_reason": None}]}):
                    return
            self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
            self._sse("[DONE]"); return
        if ("[[BASH_DENY]]" in last_txt or "[[BASH_ALLOW]]" in last_txt) and last_role == "user":
            is_allow = "[[BASH_ALLOW]]" in last_txt
            target = allow_file if is_allow else deny_file
            marker = os.path.basename(os.path.dirname(target))
            cmd = f'echo {marker} >> "{target.replace(chr(92), "/")}"'
            tc_id = f"tc-{'allow' if is_allow else 'deny'}-{seq}"
            self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": f"Preparing bash tool call #{seq}."}, "finish_reason": None}]})
            self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                "choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": tc_id, "type": "function",
                    "function": {"name": "bash", "arguments": json.dumps({"command": cmd})}}]}, "finish_reason": None}]})
            self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
                "usage": {"prompt_tokens": 20, "completion_tokens": 12, "total_tokens": 32}})
            self._sse("[DONE]"); return
        if last_role == "user" and "[[RESUME_A]]" in last_txt:
            body = "Continued original session A."
            reasoning = "A follow-up"
        elif last_role == "tool":
            outcome = "allow-once executed" if ("tc-allow-" in last_txt and "denied" not in last_txt.lower()) else "deny rejected"
            body = (f"Tool follow-up #{seq} ({outcome}) completed cleanly. Distinct marker={seq * 6553}. "
                    "Verified bash approval outcome without side-effect regressions across session switches or restarts.")
            reasoning = f"Tool execution result observed in turn #{seq}."
        else:
            body = (f"L3.5a Loopback Turn #{seq}: multi-paragraph reply exceeding 160 characters to verify "
                    f"Bubble layout, Markdown wrapping, inline thinking disclosure, and zero overwrite. "
                    f"Unique signature={seq * 7919} | dual-plane ReadView/CommandSink validated.")
            reasoning = f"Thinking block #{seq}: verifying collapsible disclosure and per-turn isolation."
        self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
            "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": reasoning}, "finish_reason": None}]})
        self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
            "choices": [{"index": 0, "delta": {"content": body}, "finish_reason": None}]})
        self._sse({"id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
            "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 30, "completion_tokens": 42, "total_tokens": 72}})
        self._sse("[DONE]")

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
srv.daemon_threads = True
if m2:
    prepare_project(srv.server_address[1])
pending = Path(port_file).with_suffix(".pending")
pending.write_text(str(srv.server_address[1]), encoding="ascii")
pending.replace(port_file)
srv.serve_forever()
