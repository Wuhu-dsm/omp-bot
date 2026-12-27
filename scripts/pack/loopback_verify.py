"""Embedded stdlib Loopback SSE self-test for portable Catboy bundles."""
from __future__ import annotations

from collections.abc import Callable, Iterable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import tempfile
import threading
import time

from auth_inject import validate_default_model, verify_auth_db
from worker_bundle import worker_command

AMBIENT_PROVIDER_ENV_KEYS = (
    "OPENAI_API_KEY", "OPENAI_API_BASE", "OPENAI_BASE_URL",
    "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_BASE_URL",
    "GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT",
    "GROQ_API_KEY", "MISTRAL_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "DEEPSEEK_API_KEY",
    "CEREBRAS_API_KEY", "TOGETHER_API_KEY", "FIREWORKS_API_KEY", "PERPLEXITY_API_KEY",
    "GITHUB_TOKEN", "COPILOT_GITHUB_TOKEN", "GH_TOKEN",
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_BEARER_TOKEN_BEDROCK",
    "AZURE_OPENAI_API_KEY", "MINIMAX_API_KEY", "MOONSHOT_API_KEY", "ZAI_API_KEY",
    "OMP_BOT_API_KEY", "CODEX_API_KEY",
)


class LoopbackSseServer:
    """Minimal deterministic OpenAI-compatible SSE server on 127.0.0.1."""

    def __init__(self, stream: Callable[[dict], Iterable[str]] | None = None) -> None:
        self._lock = threading.Lock()
        self._turn_seq = 0
        self._stop_event = threading.Event()
        parent = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                return

            def _send_json(self, code: int, obj: dict[str, object]) -> None:
                raw = json.dumps(obj).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(raw)
                self.wfile.flush()

            def _write_sse(self, obj: dict[str, object] | str) -> bool:
                line = f"data: {obj if isinstance(obj, str) else json.dumps(obj)}\n\n".encode("utf-8")
                try:
                    self.wfile.write(line)
                    self.wfile.flush()
                    return True
                except OSError:
                    return False

            def do_GET(self) -> None:  # noqa: N802
                if self.path.endswith("/models"):
                    self._send_json(200, {
                        "object": "list",
                        "data": [{"id": "loopback-model", "object": "model"}],
                    })
                    return
                self._send_json(404, {"error": "not found"})

            def do_POST(self) -> None:  # noqa: N802
                if not self.path.endswith("/chat/completions"):
                    self._send_json(404, {"error": "not found"})
                    return
                length = int(self.headers.get("Content-Length") or "0")
                raw_body = self.rfile.read(length) if length > 0 else b"{}"
                parsed = json.loads(raw_body.decode("utf-8", errors="replace"))
                want_stream = bool(parsed.get("stream", False))
                tools = parsed.get("tools")
                is_main = isinstance(tools, list) and len(tools) > 0

                if not is_main:
                    if want_stream:
                        self.send_response(200)
                        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                        self.send_header("Cache-Control", "no-cache")
                        self.send_header("Connection", "close")
                        self.end_headers()
                        self._write_sse({
                            "id": "helper-1", "object": "chat.completion.chunk", "model": "loopback-model",
                            "choices": [{"index": 0, "delta": {"role": "assistant", "content": "Pack Verify Title"}, "finish_reason": "stop"}],
                            "usage": {"prompt_tokens": 8, "completion_tokens": 4, "total_tokens": 12},
                        })
                        self._write_sse("[DONE]")
                    else:
                        self._send_json(200, {
                            "id": "helper-1", "object": "chat.completion", "model": "loopback-model",
                            "choices": [{"index": 0, "message": {"role": "assistant", "content": "Pack Verify Title"}, "finish_reason": "stop"}],
                            "usage": {"prompt_tokens": 8, "completion_tokens": 4, "total_tokens": 12},
                        })
                    return

                with parent._lock:
                    parent._turn_seq += 1
                    seq = parent._turn_seq
                msgs = parsed.get("messages") or []
                last_txt = json.dumps(msgs[-1], ensure_ascii=False) if msgs else ""
                is_slow = "__SLOW_ABORT__" in last_txt

                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "close")
                self.end_headers()

                cid = f"chatcmpl-pack-{seq}"
                if stream is not None:
                    # The portable benchmark holds real, concurrent SDK turns at the SSE boundary.
                    for part in stream(parsed):
                        if not self._write_sse({
                            "id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                            "choices": [{"index": 0, "delta": {"content": part}, "finish_reason": None}],
                        }):
                            return
                    self._write_sse({
                        "id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 48, "completion_tokens": 24, "total_tokens": 72},
                    })
                    self._write_sse("[DONE]")
                    return
                if is_slow:
                    self._write_sse({
                        "id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                        "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": f"Slow stream reasoning #{seq}."}, "finish_reason": None}],
                    })
                    self._write_sse({
                        "id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                        "choices": [{"index": 0, "delta": {"content": "Slow stream started for abort self-test..."}, "finish_reason": None}],
                    })
                    waited = 0.0
                    while waited < 8.0 and not parent._stop_event.is_set():
                        time.sleep(0.05)
                        waited += 0.05
                        if not self._write_sse({
                            "id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                            "choices": [{"index": 0, "delta": {}, "finish_reason": None}],
                        }):
                            return
                    self._write_sse({
                        "id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 16, "completion_tokens": 8, "total_tokens": 24},
                    })
                    self._write_sse("[DONE]")
                    return

                reasoning = f"Packaged self-test turn #{seq}: validating isolated loopback response."
                body = (
                    f"Packaged worker turn #{seq} verified cleanly. "
                    f"Distinct payload marker={seq * 7919} ensures zero thinking-loop collisions "
                    f"and proves multi-turn history preservation in the packaged worker."
                )
                self._write_sse({
                    "id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                    "choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": reasoning}, "finish_reason": None}],
                })
                self._write_sse({
                    "id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                    "choices": [{"index": 0, "delta": {"content": body}, "finish_reason": None}],
                })
                self._write_sse({
                    "id": cid, "object": "chat.completion.chunk", "model": "loopback-model",
                    "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 24, "completion_tokens": 28, "total_tokens": 52},
                })
                self._write_sse("[DONE]")

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        self.port = self._server.server_address[1]
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def __enter__(self) -> LoopbackSseServer:
        self._thread.start()
        return self

    def __exit__(self, *args: object) -> None:
        self._stop_event.set()
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=2.0)

    def write_models_yml(self, agent_dir: Path) -> None:
        yml = (
            "providers:\n"
            "  loopback:\n"
            f"    baseUrl: http://127.0.0.1:{self.port}/v1\n"
            "    api: openai-completions\n"
            "    auth: none\n"
            "    models:\n"
            "      - id: loopback-model\n"
            "        name: Loopback Model\n"
            "        reasoning: true\n"
            "        input: [text]\n"
            "        contextWindow: 128000\n"
            "        maxTokens: 4096\n"
        )
        (agent_dir / "models.yml").write_text(yml, encoding="utf-8")


def _isolated_env(tmp_root: Path, pkg_dir: Path, agent_dir: Path, default_model: str | None, expect_auth: bool) -> dict[str, str]:
    env = os.environ.copy()
    scrub_set = set(AMBIENT_PROVIDER_ENV_KEYS)
    for k in list(env):
        up = k.upper()
        if up in scrub_set or up.endswith(("_API_KEY", "_AUTH_TOKEN", "_OAUTH_TOKEN", "_API_BASE", "_BASE_URL")):
            env.pop(k, None)
    env.update({
        "HOME": str(tmp_root), "USERPROFILE": str(tmp_root), "OMP_BOT_HOME": str(tmp_root),
        "PI_CODING_AGENT_DIR": str(agent_dir), "OMP_DAEMON_DIR": str(tmp_root / "daemon"),
        "TEMP": str(tmp_root / "tmp"), "TMP": str(tmp_root / "tmp"), "TMPDIR": str(tmp_root / "tmp"),
        "PI_NATIVES_DIR": str(pkg_dir / "runtime" / "native"),
        "BUN_INSTALL_CACHE_DIR": str(tmp_root / "modules"),
        "BUN_RUNTIME_TRANSPILER_CACHE_PATH": str(tmp_root / "transpile"),
        "BUN_CONFIG_REGISTRY": "http://127.0.0.1:1/", "npm_config_registry": "http://127.0.0.1:1/",
    })
    if expect_auth and default_model:
        env["OMP_DEFAULT_MODEL"] = default_model
    else:
        env.pop("OMP_DEFAULT_MODEL", None)
    return env


def run_packaged_loopback_self_test(
    pkg_dir: Path,
    *,
    expect_auth: bool,
    expected_providers: tuple[str, ...],
    default_model: str | None,
) -> dict[str, object]:
    providers = verify_auth_db(pkg_dir, expect_auth=expect_auth, expected_providers=expected_providers)
    auth_db = pkg_dir / "data" / "agent" / "auth.db"
    expected_provider = validate_default_model(default_model, providers) if expect_auth else None

    with tempfile.TemporaryDirectory(prefix="omp-pack-verify-") as tmp, LoopbackSseServer() as sse:
        tmp_root = Path(tmp)
        agent_dir = tmp_root / "agent"
        probe_dir = tmp_root / "agent_probe"
        agent_dir.mkdir(parents=True, exist_ok=True)
        probe_dir.mkdir(parents=True, exist_ok=True)
        for sub in ("sessions", "daemon", "tmp", "workspace"):
            (tmp_root / sub).mkdir(parents=True, exist_ok=True)
        if expect_auth:
            shutil.copy2(auth_db, agent_dir / "auth.db")
            shutil.copy2(auth_db, probe_dir / "auth.db")
        # Write models.yml BEFORE starting the worker so ModelsConfigFile never caches "not-found" on agent_dir,
        # while probe_auth inspects probe_dir (without models.yml) so --no-auth remains unconfigured.
        sse.write_models_yml(agent_dir)

        env = _isolated_env(tmp_root, pkg_dir, agent_dir, default_model, expect_auth)
        proc = subprocess.Popen(
            worker_command(pkg_dir),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf-8", bufsize=1,
            cwd=str(tmp_root / "workspace"), env=env,
        )
        out_q: queue.Queue[dict[str, object] | None] = queue.Queue()

        def _reader() -> None:
            assert proc.stdout is not None
            for ln in proc.stdout:
                s = ln.strip()
                if s.startswith("{"):
                    try:
                        out_q.put(json.loads(s))
                    except json.JSONDecodeError:
                        pass
            out_q.put(None)

        reader_t = threading.Thread(target=_reader, daemon=True)
        reader_t.start()

        def send_rpc(rid: int, method: str, params: dict[str, object]) -> None:
            assert proc.stdin is not None
            proc.stdin.write(json.dumps({"id": rid, "method": method, "params": params}) + "\n")
            proc.stdin.flush()

        def wait_msg(
            pred,
            label: str,
            timeout_s: float = 15.0,
            fail_on_error_ids: tuple[int, ...] = (),
        ) -> tuple[dict[str, object], list[dict[str, object]]]:
            seen: list[dict[str, object]] = []
            deadline = time.monotonic() + timeout_s
            while time.monotonic() < deadline:
                rem = max(0.05, deadline - time.monotonic())
                try:
                    msg = out_q.get(timeout=min(0.25, rem))
                except queue.Empty:
                    if proc.poll() is not None:
                        raise RuntimeError(f"bundled worker exited early ({proc.returncode}) waiting for {label}")
                    continue
                if msg is None:
                    raise RuntimeError(f"bundled worker stdout closed while waiting for {label}")
                seen.append(msg)
                if fail_on_error_ids and msg.get("id") in fail_on_error_ids and msg.get("error"):
                    raise RuntimeError(f"send_prompt/RPC error (id={msg.get('id')}): {msg.get('error')}")
                if pred(msg):
                    return msg, seen
            raise RuntimeError(f"timed out after {timeout_s:.1f}s waiting for {label}")

        try:
            send_rpc(1, "probe_auth", {"agentDir": str(probe_dir), "authFile": str(probe_dir / "auth.db")})
            probe_msg, _ = wait_msg(lambda m: m.get("id") == 1, "probe_auth", fail_on_error_ids=(1,))
            probe_res = probe_msg.get("result") or {}
            if expect_auth and (not probe_res.get("configured") or probe_res.get("provider") != expected_provider):
                raise RuntimeError(f"bundled probe_auth did not resolve {expected_provider}: {probe_msg}")
            if not expect_auth and probe_res.get("configured"):
                raise RuntimeError(f"bundled --no-auth probe_auth unexpectedly configured: {probe_msg}")

            open_t0 = time.monotonic()
            send_rpc(2, "open_session", {
                "sessionId": "pack-verify-1", "cwd": str(tmp_root / "workspace"),
                "agentDir": str(agent_dir), "sessionDir": str(tmp_root / "sessions"),
                "authFile": str(agent_dir / "auth.db"), "mode": "full_repo", "readOnly": False,
                "startMeta": {
                    "source": "desktop", "channel_id": "local", "thread_id": "pack-verify-1",
                    "requester": "package-verify", "policy_profile": "default",
                },
            })
            open_msg, _ = wait_msg(lambda m: m.get("id") == 2, "open_session", fail_on_error_ids=(2,))
            open_s = time.monotonic() - open_t0
            open_res = open_msg.get("result") or {}
            if open_res.get("temperature") != "hot" or not open_res.get("sessionFile"):
                raise RuntimeError(f"bundled open_session did not boot hot session: {open_msg}")
            if open_s >= 4.0:
                raise RuntimeError(f"bundled open_session took {open_s:.2f}s (>= 4.0s; possible lease-worker stall)")
            open_auth = open_res.get("auth") or {}
            if expect_auth and (not open_auth.get("configured") or open_auth.get("provider") != expected_provider):
                raise RuntimeError(f"bundled open_session auth mismatch: {open_msg}")

            def run_turn(rid: int, req_id: str, text: str) -> tuple[str, float]:
                t0 = time.monotonic()
                send_rpc(rid, "send_prompt", {
                    "sessionId": "pack-verify-1", "requestId": req_id,
                    "text": text, "modelOverride": "loopback/loopback-model",
                })
                done_msg, evs = wait_msg(
                    lambda m: m.get("event") == "turn_completed" and (m.get("payload") or {}).get("requestId") == req_id,
                    f"turn_completed({req_id})",
                    fail_on_error_ids=(rid,),
                )
                elapsed = time.monotonic() - t0
                payload = done_msg.get("payload") or {}
                if payload.get("aborted") or payload.get("error"):
                    raise RuntimeError(f"turn {req_id} failed: {done_msg}")
                asst_ids = [
                    (m.get("payload") or {}).get("entryId")
                    for m in evs
                    if m.get("event") == "entry_committed" and (m.get("payload") or {}).get("role") == "assistant"
                ]
                if not asst_ids or not asst_ids[-1]:
                    raise RuntimeError(f"turn {req_id} missing assistant entry_committed")
                return str(asst_ids[-1]), elapsed

            t1_entry, t1_s = run_turn(3, "pack-t1", "Turn 1 loopback check")
            if t1_s >= 3.0:
                raise RuntimeError(f"Turn 1 took {t1_s:.2f}s (>= 3.0s)")
            # Cross lease-client STALL_MIN_MS (1.0s) so any broken bundled lease-worker triggers a visible retry stall.
            time.sleep(1.1)
            t2_entry, t2_s = run_turn(4, "pack-t2", "Turn 2 follow-up check")
            if t2_entry == t1_entry:
                raise RuntimeError(f"Turn 2 overwrote Turn 1 entryId ({t1_entry})")
            if t2_s >= 3.0:
                raise RuntimeError(f"Turn 2 took {t2_s:.2f}s (>= 3.0s; possible lease-worker retry stall)")

            send_rpc(5, "get_session_history", {"sessionId": "pack-verify-1", "limit": 20})
            hist_msg, _ = wait_msg(lambda m: m.get("id") == 5, "get_session_history", fail_on_error_ids=(5,))
            hist_entries = (hist_msg.get("result") or {}).get("entries") or []
            if len(hist_entries) < 4:
                raise RuntimeError(f"expected >= 4 entries after 2 turns, got {len(hist_entries)}: {hist_msg}")

            send_rpc(6, "send_prompt", {
                "sessionId": "pack-verify-1", "requestId": "pack-t3-abort",
                "text": "Start __SLOW_ABORT__ stream", "modelOverride": "loopback/loopback-model",
            })
            wait_msg(
                lambda m: m.get("event") == "live_delta" and (m.get("payload") or {}).get("requestId") == "pack-t3-abort",
                "slow stream live_delta",
                fail_on_error_ids=(6,),
            )
            abort_t0 = time.monotonic()
            send_rpc(7, "abort_turn", {"sessionId": "pack-verify-1", "reason": "pack-self-test"})
            abort_done, _ = wait_msg(
                lambda m: m.get("event") == "turn_completed" and (m.get("payload") or {}).get("requestId") == "pack-t3-abort",
                "abort turn_completed",
                timeout_s=5.0,
                fail_on_error_ids=(6, 7),
            )
            abort_s = time.monotonic() - abort_t0
            if not (abort_done.get("payload") or {}).get("aborted") or abort_s >= 1.5:
                raise RuntimeError(f"slow-stream abort failed ({abort_s:.2f}s): {abort_done}")

            evict_t0 = time.monotonic()
            send_rpc(8, "evict_cold", {"sessionId": "pack-verify-1"})
            evict_msg, _ = wait_msg(lambda m: m.get("id") == 8, "evict_cold", fail_on_error_ids=(8,))
            evict_s = time.monotonic() - evict_t0
            if (evict_msg.get("result") or {}).get("ok") is not True:
                raise RuntimeError(f"bundled evict_cold failed: {evict_msg}")
            if evict_s >= 2.0:
                raise RuntimeError(f"bundled evict_cold took {evict_s:.2f}s (>= 2.0s)")

            # A private predictor is lazy, even on the welcome page. Exit with an
            # unanswered offer to exercise rejection, persistence and lease release.
            send_rpc(10, "composer_probe", {
                "sessionId": "pack-welcome", "requestId": "word", "cwd": str(tmp_root / "workspace"),
                "agentDir": str(agent_dir), "action": {"kind": "predict", "text": "pleas", "sentence": False},
            })
            word, _ = wait_msg(lambda m: m.get("id") == 10, "predict", fail_on_error_ids=(10,))
            offer = word.get("result") or {}
            if offer.get("suffix") != "e" or not offer.get("id"):
                raise RuntimeError("bundled offline word prediction failed")
            send_rpc(9, "shutdown", {})
            shut_msg, _ = wait_msg(lambda m: m.get("id") == 9, "shutdown", fail_on_error_ids=(9,))
            if (shut_msg.get("result") or {}).get("ok") is not True:
                raise RuntimeError(f"bundled shutdown failed: {shut_msg}")
            rc = proc.wait(timeout=10)
            if rc != 0:
                stderr_txt = proc.stderr.read() if proc.stderr else ""
                raise RuntimeError(f"bundled worker exited with {rc}: {stderr_txt.strip()}")

            logs = "\n".join(lf.read_text(encoding="utf-8", errors="replace")
                             for lf in (tmp_root / ".omp/logs").glob("*.log"))
            snapshot = agent_dir / "predict/ngram/ngram.snapshot"
            if not snapshot.is_file() or not snapshot.stat().st_size:
                raise RuntimeError("bundled predictor closed before persisting its feedback")
            for marker in ("feedback dropped", "lease release failed", "persist failed"):
                if f"text-predict: {marker}" in logs:
                    raise RuntimeError(f"bundled predictor logged {marker}")
            lease_timeouts = logs.count("Session lease request timed out")
            if lease_timeouts > 0:
                raise RuntimeError(f"bundled worker logged {lease_timeouts} session lease timeout(s) in .omp/logs")

            return {
                "providers_in_auth_db": providers,
                "probe_auth": probe_res,
                "open_session": {"temperature": open_res.get("temperature"), "auth": open_auth, "elapsed_s": round(open_s, 3)},
                "loopback_self_test": {
                    "turn1_entry_id": t1_entry, "turn1_s": round(t1_s, 3),
                    "turn2_entry_id": t2_entry, "turn2_s": round(t2_s, 3),
                    "abort_s": round(abort_s, 3), "evict_s": round(evict_s, 3),
                    "lease_timeouts": lease_timeouts, "prediction_persisted": True,
                    "history_entries": len(hist_entries),
                },
            }
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5)
            reader_t.join(timeout=1.0)
