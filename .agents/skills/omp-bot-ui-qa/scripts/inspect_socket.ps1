# Rune --inspect-socket (JSON-RPC 2.0 v2) + Loopback SSE + SQL/Log/SLA helpers for ui_probe.ps1

Set-StrictMode -Version Latest
$script:InspectNextId = 1
$script:EggWatch = $null

function Connect-InspectSocket {
    param(
        [Parameter(Mandatory = $true)][string]$PipePath,
        [int]$TimeoutMs = 15000
    )
    if ($PipePath -notmatch '^\\\\\.\\pipe\\(.+)$') {
        throw "Invalid Windows pipe path (expected \\.\pipe\<name>): $PipePath"
    }
    $pipeLeaf = $Matches[1]
    $deadline = (Get-Date).AddMilliseconds($TimeoutMs)
    while ((Get-Date) -lt $deadline) {
        $pipe = $null
        try {
            $pipe = New-Object System.IO.Pipes.NamedPipeClientStream(".", $pipeLeaf, [System.IO.Pipes.PipeDirection]::InOut)
            $pipe.Connect(250)
            $enc = New-Object System.Text.UTF8Encoding($false)
            $writer = New-Object System.IO.StreamWriter($pipe, $enc, 4096, $true)
            $writer.AutoFlush = $true
            $reader = New-Object System.IO.StreamReader($pipe, $enc, $false, 4096, $true)
            return [pscustomobject]@{ Pipe = $pipe; Writer = $writer; Reader = $reader; PipePath = $PipePath }
        } catch {
            if ($null -ne $pipe) { try { $pipe.Dispose() } catch {} }
            Start-Sleep -Milliseconds 80
        }
    }
    throw "Timed out connecting to inspect pipe $PipePath within ${TimeoutMs}ms"
}

function Close-InspectSocket {
    param($Client)
    if ($null -eq $Client) { return }
    try { $Client.Writer.Dispose() } catch {}
    try { $Client.Reader.Dispose() } catch {}
    try { $Client.Pipe.Dispose() } catch {}
}

function Invoke-InspectRpc {
    param(
        [Parameter(Mandatory = $true)]$Client,
        [Parameter(Mandatory = $true)][string]$Method,
        [hashtable]$Params = @{}
    )
    $id = $script:InspectNextId++
    $req = @{ jsonrpc = "2.0"; id = $id; method = $Method; params = $Params }
    $Client.Writer.WriteLine(($req | ConvertTo-Json -Depth 12 -Compress))
    $line = $Client.Reader.ReadLine()
    if ([string]::IsNullOrWhiteSpace($line)) { throw "Inspect pipe closed while awaiting reply for $Method (id=$id)" }
    $resp = $line | ConvertFrom-Json
    if ($null -ne $resp.PSObject.Properties["error"] -and $null -ne $resp.error) {
        $code = $resp.error.code
        $msg = $resp.error.message
        $err = [System.InvalidOperationException]::new("Inspect RPC '$Method' failed ($code): $msg")
        if ($code -eq -32007 -and $null -ne $resp.error.PSObject.Properties["data"]) {
            $err.Data["staleFrame"] = $resp.error.data.frame
        }
        throw $err
    }
    return $resp.result
}

function Invoke-InspectActionWithRetry {
    param(
        [Parameter(Mandatory = $true)]$Client,
        [Parameter(Mandatory = $true)][string]$Key,
        [string]$Action = "click",
        [double]$TimeoutSec = 10.0,
        [bool]$AwaitFrame = $true
    )
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    while ($true) {
        $target = Invoke-InspectRpc -Client $Client -Method "find" -Params @{ key = $Key }
        $rev = [uint64]$target.revision
        try {
            return Invoke-InspectRpc -Client $Client -Method "action" -Params @{
                revision = $rev; key = $Key; action = $Action; awaitFrame = $AwaitFrame; timeout = $TimeoutSec
            }
        } catch {
            # Rune rejects a stale revision before dispatch. Never retry an action with an unknown outcome.
            $frame = $_.Exception.Data["staleFrame"]
            $left = [Math]::Min($TimeoutSec, 2.0) - $timer.Elapsed.TotalSeconds
            if ($null -eq $frame -or $left -le 0) { throw }
            [void](Invoke-InspectRpc -Client $Client -Method "wait" -Params @{ frame = ([uint64]$frame + 1); timeout = $left })
        }
    }
}

function Start-LoopbackSseServer {
    param(
        [Parameter(Mandatory = $true)][string]$TmpRoot,
        [Parameter(Mandatory = $true)][string]$AgentDir
    )
    $srvScript = @'
import http.server, json, os, sys, threading, time
port_file, deny_file, allow_file = sys.argv[1], sys.argv[2], sys.argv[3]
lock = threading.Lock()
seq_box = [0]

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
    def do_GET(self):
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
        if not is_main:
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
with open(port_file, "w", encoding="utf-8") as f:
    f.write(str(srv.server_address[1]))
srv.serve_forever()
'@
    $pyFile = Join-Path $TmpRoot "loopback_sse_srv.py"
    $portFile = Join-Path $TmpRoot "loopback_port.txt"
    $denyFile = Join-Path $TmpRoot "sentinel_deny.txt"
    $allowFile = Join-Path $TmpRoot "sentinel_allow.txt"
    Set-Content -Path $pyFile -Value $srvScript -Encoding UTF8

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "py"
    $psi.Arguments = "-3 -X utf8 `"$pyFile`" `"$portFile`" `"$denyFile`" `"$allowFile`""
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    if ($null -eq $p) { throw "Failed to start Loopback SSE Python server" }

    $deadline = (Get-Date).AddSeconds(5)
    while (-not (Test-Path $portFile) -and (Get-Date) -lt $deadline) {
        if ($p.HasExited) { throw "Loopback SSE server exited early ($($p.ExitCode))" }
        Start-Sleep -Milliseconds 40
    }
    if (-not (Test-Path $portFile)) { throw "Loopback SSE server failed to write port file" }
    $port = [int](Get-Content -Path $portFile -Raw).Trim()
    $yml = @"
providers:
  loopback:
    baseUrl: http://127.0.0.1:$port/v1
    api: openai-completions
    auth: none
    models:
      - id: loopback-model
        name: Loopback Model
        reasoning: true
        input: [text]
        contextWindow: 128000
        maxTokens: 4096
"@
    Set-Content -Path (Join-Path $AgentDir "models.yml") -Value $yml -Encoding UTF8
    Set-Content -Path (Join-Path $AgentDir "config.yml") -Value "tools:`n  approvalMode: always-ask`n" -Encoding UTF8
    Write-Host "[LOOPBACK] SSE listening on http://127.0.0.1:$port/v1"
    return [pscustomobject]@{ Process = $p; Port = $port; DenyFile = $denyFile; AllowFile = $allowFile }
}

function Stop-LoopbackSseServer {
    param($Srv)
    if ($null -eq $Srv -or $null -eq $Srv.Process) { return }
    try {
        if (-not $Srv.Process.HasExited) { $Srv.Process.Kill(); [void]$Srv.Process.WaitForExit(2000) }
        if (-not $Srv.Process.HasExited) { throw "Loopback did not exit" }
    } finally { $Srv.Process.Dispose() }
}

function Invoke-QaHelper([ValidateSet("plan", "identity", "sql", "convert")][string]$Method, [string[]]$Values) {
    $result = & py -3 -B -I -X utf8 -c "import sys; sys.path.insert(0,sys.argv[1]); import qa_flow; getattr(qa_flow,sys.argv[2])(*sys.argv[3:])" $PSScriptRoot $Method @Values
    if ($LASTEXITCODE -ne 0) { throw "QA $Method failed (exit $LASTEXITCODE)" }
    return $result
}

function Assert-MtpSqlState {
    param(
        [Parameter(Mandatory = $true)][string]$HomeDir,
        [int]$MinSessions = 1,
        [int]$MinEntries = 0,
        [int]$MinBlocks = 0,
        [ValidateSet("health","baseline","restore","resume","reopen","new")][string]$Check = "health"
    )
    $dbPath = Join-Path $HomeDir "mtp.db"
    if (-not (Test-Path $dbPath)) { throw "mtp.db not found at $dbPath" }
    $result = Invoke-QaHelper sql @($dbPath, "$MinSessions", "$MinEntries", "$MinBlocks", $Check)
    Write-Host $result
}

function Assert-CleanWorkerLogs {
    param(
        [Parameter(Mandatory = $true)][string]$HomeDir,
        [AllowEmptyCollection()][string[]]$StderrFiles = @()
    )
    $badPatterns = @("panicked at", "RUST_BACKTRACE", "FATAL", "UnhandledPromiseRejection", "SIGSEGV")
    foreach ($f in $StderrFiles) {
        if ($f -and (Test-Path $f)) {
            $txt = Get-Content -Path $f -Raw -ErrorAction SilentlyContinue
            if (-not [string]::IsNullOrWhiteSpace($txt)) {
                foreach ($pat in $badPatterns) {
                    if ($txt -match [regex]::Escape($pat)) { throw "Fatal marker '$pat' in application stderr" }
                }
            }
        }
    }
    $wlog = Join-Path $HomeDir "logs\worker.log"
    $localSlowPattern = '\[(?:[^\]\r\n]*\s)?slow-rpc\]\s+method=(open_session|evict_cold|probe_auth|check_auth|configure_auth|abort_turn|resolve_approval|shutdown)\b'
    if (Test-Path $wlog) {
        $lines = @(Get-Content -Path $wlog -ErrorAction SilentlyContinue)
        foreach ($ln in $lines) {
            foreach ($pat in $badPatterns) {
                if ($ln -match [regex]::Escape($pat)) { throw "Fatal marker '$pat' in worker.log" }
            }
            if ($ln -match $localSlowPattern) {
                throw "Local control RPC exceeded slow-rpc threshold in worker.log"
            }
        }
        Write-Host "[LOG] worker.log clean ($($lines.Count) line(s), 0 local slow-rpc)"
    } else {
        Write-Host "[LOG] worker.log absent (0 stderr/slow-RPC entries)"
    }
    $ompLogDir = Join-Path $HomeDir ".omp\logs"
    if (Test-Path $ompLogDir) {
        $ompBad = @("Session lease request timed out", "Cannot find module", "Usage: bun runtime/omp-worker")
        foreach ($f in (Get-ChildItem -Path $ompLogDir -Filter "*.log" -File -ErrorAction SilentlyContinue)) {
            $txt = Get-Content -Path $f.FullName -Raw -ErrorAction SilentlyContinue
            if (-not [string]::IsNullOrWhiteSpace($txt)) {
                foreach ($pat in $ompBad) {
                    if ($txt -match [regex]::Escape($pat)) { throw "OMP log anomaly '$pat' found in $($f.Name)" }
                }
            }
        }
        Write-Host "[LOG] .omp/logs clean (0 lease timeout / module dispatch errors)"
    }
}

function Get-LandmarkEvents {
    param($Client, [string]$Landmark)
    # Project the prototype's landmark UV into the undocked Rune canvas.
    $scene = Invoke-InspectRpc -Client $Client -Method "find" -Params @{ key = "scenery-backdrop" }
    if ($scene.total -ne 1) { throw "Expected a single idle scenery-backdrop for $Landmark" }
    $left, $top, $w, $h = $scene.match.rect
    if ($w -le 0 -or $h -le 0) { throw "Empty scenery bounds for $Landmark" }
    $u, $v = switch ($Landmark) {
        "toussaint"    { 0.790, 0.350 }
        "commonwealth" { 0.786, 0.355 }
        "wulin"        { 0.824, 0.405 }
        "unity"        { 0.802, 0.301 }
        default { throw "Unknown scenery landmark: $Landmark" }
    }
    $sx = [Math]::Min(1.0, $w / $h * 941 / 1672)
    $sy = [Math]::Min(1.0, $h / $w * 1672 / 941)
    $ox = if ($Landmark -eq "unity") {
        $beam = 0.79 + 0.12 * [Math]::Min(1.0, [Math]::Max(0.0, ($sx - 0.67) / 0.19))
        [Math]::Min(1.0 - $sx, [Math]::Max(0.0, $u - $beam * $sx))
    } else {
        [Math]::Max((1.0 - $sx) / 2, [Math]::Min(1.0 - $sx, $u - 0.84 * $sx))
    }
    $x = $left + $w * ($u - $ox) / $sx
    $y = $top + $h * ($v - (1.0 - $sy) * 0.46) / $sy
    Write-Host ("[INSPECT] landmark {0} at ({1:F1}, {2:F1})" -f $Landmark, $x, $y)
    @{ type = "move"; x = $x; y = $y }
    @{ t = 0.08; type = "tap"; x = $x; y = $y }
}

function Invoke-InspectFlowStep {
    param(
        [Parameter(Mandatory = $true)]$Step,
        [AllowNull()]$Client = $null,
        [Parameter(Mandatory = $true)][string]$TmpRoot,
        [Parameter(Mandatory = $true)][string]$RawDir,
        [Parameter(Mandatory = $true)][string]$ResolvedOut,
        [Parameter(Mandatory = $true)]$Shots,
        [AllowEmptyCollection()][string[]]$StderrFiles = @(),
        $LoopbackSrv
    )
    $action = [string]$Step.action
    if ($action -like "inspect_*" -and $null -eq $Client) {
        throw "Step '$action' requires -UseInspectSocket (inspect client is not connected)"
    }
    switch ($action) {
        "inspect_hello" {
            $res = Invoke-InspectRpc -Client $Client -Method "hello" -Params @{}
            if ($res.protocol -ne "rune-inspect" -or [int]$res.version -lt 2) { throw "Unexpected inspect hello: $($res | ConvertTo-Json -Compress)" }
            Write-Host "[INSPECT] hello protocol=$($res.protocol) v$($res.version) window=$($res.defaultWindow)"
        }
        "inspect_wait" {
            $p = @{}
            if ($null -ne $Step.PSObject.Properties["key"] -and $Step.key) { $p["key"] = [string]$Step.key }
            if ($null -ne $Step.PSObject.Properties["text"] -and $Step.text) { $p["text"] = [string]$Step.text }
            if ($null -ne $Step.PSObject.Properties["idle"] -and [bool]$Step.idle) { $p["idle"] = $true }
            if ($null -ne $Step.PSObject.Properties["frame"]) { $p["frame"] = [uint64]$Step.frame }
            $timeout = if ($null -ne $Step.PSObject.Properties["timeout"]) { [double]$Step.timeout } else { 15.0 }
            $p["timeout"] = $timeout
            $sw = [System.Diagnostics.Stopwatch]::StartNew()
            $res = Invoke-InspectRpc -Client $Client -Method "wait" -Params $p
            $sw.Stop()
            if ($p["key"] -eq "scenery-egg-active") { $script:EggWatch = [System.Diagnostics.Stopwatch]::StartNew() }
            if ($null -ne $Step.PSObject.Properties["max_ms"] -and $sw.ElapsedMilliseconds -gt [int]$Step.max_ms) {
                throw "SLA exceeded on inspect_wait ($($sw.ElapsedMilliseconds)ms > $($Step.max_ms)ms)"
            }
            Write-Host "[INSPECT] wait matched frame=$($res.frame) in $($sw.ElapsedMilliseconds)ms"
        }
        "inspect_action" {
            $act = if ($null -ne $Step.PSObject.Properties["op"]) { [string]$Step.op } else { "click" }
            $targetKey = if ($null -ne $Step.PSObject.Properties["key"] -and $Step.key) { [string]$Step.key } else { "" }
            if ($targetKey -eq "" -and $null -ne $Step.PSObject.Properties["find"]) {
                $fp = @{}
                foreach ($fld in @("key", "role", "text", "label", "within")) {
                    if ($null -ne $Step.find.PSObject.Properties[$fld] -and $Step.find.$fld) { $fp[$fld] = [string]$Step.find.$fld }
                }
                if ($null -ne $Step.find.PSObject.Properties["nth"]) { $fp["nth"] = [int]$Step.find.nth }
                $fres = Invoke-InspectRpc -Client $Client -Method "find" -Params $fp
                if (-not $fres.matched -or -not $fres.match.key) {
                    throw "inspect_action find did not resolve a unique key: $($fres | ConvertTo-Json -Compress)"
                }
                $targetKey = [string]$fres.match.key
            }
            if ($targetKey -eq "") { throw "inspect_action requires 'key' or 'find'" }
            $sw = [System.Diagnostics.Stopwatch]::StartNew()
            $res = Invoke-InspectActionWithRetry -Client $Client -Key $targetKey -Action $act
            $sw.Stop()
            if ($null -ne $Step.PSObject.Properties["max_ms"] -and $sw.ElapsedMilliseconds -gt [int]$Step.max_ms) {
                throw "SLA exceeded on inspect_action($targetKey) ($($sw.ElapsedMilliseconds)ms > $($Step.max_ms)ms)"
            }
            Write-Host "[INSPECT] action $act key=$targetKey rev=$($res.newRevision) in $($sw.ElapsedMilliseconds)ms"
        }
        "inspect_input" {
            $evList = @()
            if ($null -ne $Step.PSObject.Properties["events"]) { $evList = @($Step.events) }
            elseif ($null -ne $Step.PSObject.Properties["event"]) { $evList = @($Step.event) }
            elseif ($null -ne $Step.PSObject.Properties["landmark"]) { $evList = @(Get-LandmarkEvents $Client $Step.landmark) }
            $awaitF = if ($null -ne $Step.PSObject.Properties["awaitFrame"]) { [bool]$Step.awaitFrame } else { $true }
            $paced = $null -ne $Step.PSObject.Properties["landmark"]
            $res = Invoke-InspectRpc -Client $Client -Method "input" -Params @{ events = $evList; awaitFrame = $awaitF; paced = $paced }
            Write-Host "[INSPECT] input dispatched=$($res.dispatched) frame=$($res.frame)"
        }
        "inspect_find" {
            $p = @{}
            foreach ($fld in @("key", "role", "text", "label", "within")) {
                if ($null -ne $Step.PSObject.Properties[$fld] -and $Step.$fld) { $p[$fld] = [string]$Step.$fld }
            }
            $res = Invoke-InspectRpc -Client $Client -Method "find" -Params $p
            if ($null -ne $Step.PSObject.Properties["expect_matched"] -and ([bool]$Step.expect_matched -ne [bool]$res.matched)) {
                throw "inspect_find matched=$($res.matched) != expected $($Step.expect_matched)"
            }
            if ($null -ne $Step.PSObject.Properties["min_total"] -and [int]$res.total -lt [int]$Step.min_total) {
                throw "inspect_find total=$($res.total) < $($Step.min_total)"
            }
            Write-Host "[INSPECT] find total=$($res.total) matched=$($res.matched)"
        }
        "inspect_a11y" {
            $res = Invoke-InspectRpc -Client $Client -Method "a11y.audit" -Params @{}
            Write-Host "[INSPECT] a11y.audit issues=$($res.count)"
        }
        "inspect_resize" {
            $res = Invoke-InspectRpc -Client $Client -Method "window.resize" -Params @{
                width = [double]$Step.width; height = [double]$Step.height; awaitFrame = $true
            }
            Write-Host "[INSPECT] resize $($res.width)x$($res.height) frame=$($res.frame)"
        }
        "inspect_snap" {
            # Anchor consecutive animation samples to the first confirmed active frame.
            if ($null -ne $Step.PSObject.Properties["egg_ms"]) {
                $at = [int]$Step.egg_ms
                if ($null -eq $script:EggWatch -or $at -lt 0 -or $at -gt 6500) { throw "Invalid egg sample at ${at}ms" }
                $delay = $at - $script:EggWatch.ElapsedMilliseconds
                if ($delay -gt 0) { Start-Sleep -Milliseconds $delay }
                Write-Host "[INSPECT] egg sample +$($script:EggWatch.ElapsedMilliseconds)ms"
            }
            $rel = [string]$Step.file
            if ([string]::IsNullOrWhiteSpace($rel) -or [IO.Path]::IsPathRooted($rel)) { throw "Shot path must be relative: $rel" }
            if (-not $rel.ToLower().EndsWith(".webp")) { $rel = "$rel.webp" }
            $dstWebp = [IO.Path]::GetFullPath((Join-Path $ResolvedOut $rel))
            if (-not $dstWebp.StartsWith($ResolvedOut.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
                throw "Shot path escapes OutDir: $rel"
            }
            $parent = Split-Path -Parent $dstWebp
            if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
            $rawPng = Join-Path $RawDir ("{0:D3}-{1}.png" -f $Shots.Count, [IO.Path]::GetFileNameWithoutExtension($dstWebp))
            if ($null -ne $Step.PSObject.Properties["queue"] -and $Step.queue) {
                # Notify without blocking the next keyframe on PNG encoding. The final snap waits for the writer.
                $Client.Writer.WriteLine((@{ jsonrpc = "2.0"; method = "snap"; params = @{ path = $rawPng } } | ConvertTo-Json -Compress))
            } else { $null = Invoke-InspectRpc -Client $Client -Method "snap" -Params @{ path = $rawPng } }
            $Shots.Add([pscustomobject]@{ src = $rawPng; dst = $dstWebp })
            Write-Host "[CAP-SNAP] queued $dstWebp"
        }
        "assert_mtp_sql" {
            $ms = if ($null -ne $Step.PSObject.Properties["min_sessions"]) { [int]$Step.min_sessions } else { 1 }
            $me = if ($null -ne $Step.PSObject.Properties["min_entries"]) { [int]$Step.min_entries } else { 0 }
            $mb = if ($null -ne $Step.PSObject.Properties["min_blocks"]) { [int]$Step.min_blocks } else { 0 }
            $check = if ($null -ne $Step.PSObject.Properties["check"]) { [string]$Step.check } else { "health" }
            Assert-MtpSqlState -HomeDir $TmpRoot -MinSessions $ms -MinEntries $me -MinBlocks $mb -Check $check
        }
        "assert_clean_logs" {
            Assert-CleanWorkerLogs -HomeDir $TmpRoot -StderrFiles $StderrFiles
        }
        "assert_sentinel" {
            if ($null -eq $LoopbackSrv) { throw "assert_sentinel requires -LoopbackLlm" }
            $target = if ([string]$Step.which -eq "deny") { $LoopbackSrv.DenyFile } else { $LoopbackSrv.AllowFile }
            $exists = Test-Path $target
            $want = [bool]$Step.exists
            if ($exists -ne $want) { throw "Sentinel '$($Step.which)' exists=$exists != expected $want ($target)" }
            if ($want) {
                $lines = @(Get-Content -LiteralPath $target -Encoding UTF8)
                if ($lines.Count -ne 1 -or $lines[0] -cne (Split-Path -Leaf $TmpRoot)) { throw "Expected one matching sentinel line, got $($lines.Count)" }
            }
            Write-Host "[ASSERT] sentinel $($Step.which) exists=$exists"
        }
        default { return $false }
    }
    return $true
}
