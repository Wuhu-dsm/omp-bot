param(
    [Parameter(Mandatory = $true)][string]$ExePath,
    [Parameter(Mandatory = $true)][string]$FlowJson,
    [Parameter(Mandatory = $true)][string]$OutDir,
    [string]$SeedAuthFrom = "",
    [switch]$ClearEnvProviders,
    [int]$WebpQuality = 92,
    [switch]$Lossless,
    [int]$MaxWebpKB = 300,
    [int]$StartupTimeoutMs = 15000,
    [int]$CloseTimeoutMs = 5000
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class OmpUiProbeWin32 {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    public const uint PW_RENDERFULLCONTENT = 2, WM_CLOSE = 0x0010, GW_OWNER = 4;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002, MOUSEEVENTF_LEFTUP = 0x0004, MOUSEEVENTF_WHEEL = 0x0800;
    public const int SW_RESTORE = 9, DWMWA_CLOAKED = 14;
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lp);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool rep);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, int d, UIntPtr e);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr wp, IntPtr lp);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int sz);
}
"@

# DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
[void][OmpUiProbeWin32]::SetProcessDpiAwarenessContext([IntPtr](-4))

# Aligned with crates/supervisor/tests/suite/main.rs AMBIENT_API_KEY_VARS (31) + CODEX_API_KEY (1)
$AmbientProviderEnvKeys = @(
    "OPENAI_API_KEY", "OPENAI_API_BASE", "OPENAI_BASE_URL",
    "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_BASE_URL",
    "GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT",
    "GROQ_API_KEY", "MISTRAL_API_KEY", "OPENROUTER_API_KEY", "XAI_API_KEY", "DEEPSEEK_API_KEY",
    "CEREBRAS_API_KEY", "TOGETHER_API_KEY", "FIREWORKS_API_KEY", "PERPLEXITY_API_KEY",
    "GITHUB_TOKEN", "COPILOT_GITHUB_TOKEN", "GH_TOKEN",
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_BEARER_TOKEN_BEDROCK",
    "AZURE_OPENAI_API_KEY", "MINIMAX_API_KEY", "MOONSHOT_API_KEY", "ZAI_API_KEY",
    "OMP_BOT_API_KEY", "CODEX_API_KEY"
)

if (-not (Test-Path $ExePath)) { throw "ExePath not found: $ExePath" }
if (-not (Test-Path $FlowJson)) { throw "FlowJson not found: $FlowJson" }
& py -3 -c "from PIL import features; import sys; sys.exit(0 if features.check('webp') else 1)"
if ($LASTEXITCODE -ne 0) { throw "Python Pillow WebP encoder unavailable (expected py -3 with PIL.webp=True)" }

$mutex = New-Object System.Threading.Mutex($false, "Local\omp-bot-ui-qa-single-instance")
$hasMutex = $false
try { $hasMutex = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $hasMutex = $true }
if (-not $hasMutex) { $mutex.Dispose(); throw "Another ui_probe.ps1 instance is already running." }

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$flow = Get-Content -Path $FlowJson -Raw -Encoding UTF8 | ConvertFrom-Json
$resolvedExe = (Resolve-Path $ExePath).Path
$resolvedOut = [IO.Path]::GetFullPath((Resolve-Path $OutDir).Path)
$exeWorkDir = Split-Path -Parent $resolvedExe
$scriptRepoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\..\..\.."))
if (Test-Path (Join-Path $exeWorkDir "runtime\omp-worker\src\cli.ts")) { $launchCwd = $exeWorkDir }
elseif (Test-Path (Join-Path $scriptRepoRoot "runtime\omp-worker\src\cli.ts")) { $launchCwd = $scriptRepoRoot }
else { $mutex.ReleaseMutex(); $mutex.Dispose(); throw "Cannot locate runtime\omp-worker\src\cli.ts" }

$tmpRoot = Join-Path $env:TEMP ("omp-ui-qa-" + [guid]::NewGuid().ToString("N"))
$agentDir = Join-Path $tmpRoot "agent"
$sessionDir = Join-Path $tmpRoot "sessions"
$daemonDir = Join-Path $tmpRoot "daemon"
$workTempDir = Join-Path $tmpRoot "tmp"
$rawDir = Join-Path $tmpRoot "raw"
$savedEnv = @{}
$script:proc = $null; $script:hwnd = [IntPtr]::Zero; $script:everLaunched = $false
$script:spawnedProcs = @{}; $script:shots = New-Object System.Collections.Generic.List[object]
$script:flowSucceeded = $false

function Set-ScopedEnv([string]$Name, [string]$Value) {
    if (-not $savedEnv.ContainsKey($Name)) { $savedEnv[$Name] = [Environment]::GetEnvironmentVariable($Name, "Process") }
    [Environment]::SetEnvironmentVariable($Name, $Value, "Process")
}
function Restore-ScopedEnv { foreach ($k in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($k, $savedEnv[$k], "Process") } }

function Seed-ReadOnlyAuthDb([string]$SourceDb, [string]$TargetAgentDir) {
    if (-not (Test-Path $SourceDb)) { throw "SeedAuthFrom not found: $SourceDb" }
    # crates/supervisor/src/mtp_codec.rs passes cfg.agent_dir.join("auth.db") when persistent_auth=true.
    foreach ($ext in @("", "-wal", "-shm")) {
        $src = "$SourceDb$ext"
        if (Test-Path $src) { Copy-Item -Path $src -Destination (Join-Path $TargetAgentDir ("auth.db" + $ext)) -Force }
    }
}

function Find-MainWindow([int]$TargetPid) {
    $script:enumHit = [IntPtr]::Zero
    $cb = [OmpUiProbeWin32+EnumWindowsProc]{
        param([IntPtr]$h, [IntPtr]$lp)
        if (-not [OmpUiProbeWin32]::IsWindowVisible($h)) { return $true }
        if ([OmpUiProbeWin32]::GetWindow($h, [OmpUiProbeWin32]::GW_OWNER) -ne [IntPtr]::Zero) { return $true }
        $cloaked = 0
        if ([OmpUiProbeWin32]::DwmGetWindowAttribute($h, [OmpUiProbeWin32]::DWMWA_CLOAKED, [ref]$cloaked, 4) -eq 0 -and $cloaked -ne 0) { return $true }
        [uint32]$winPid = 0; [void][OmpUiProbeWin32]::GetWindowThreadProcessId($h, [ref]$winPid)
        if ($winPid -eq [uint32]$TargetPid) {
            $r = New-Object OmpUiProbeWin32+RECT
            if ([OmpUiProbeWin32]::GetWindowRect($h, [ref]$r) -and (($r.Right - $r.Left) -ge 200) -and (($r.Bottom - $r.Top) -ge 150)) {
                $script:enumHit = $h; return $false
            }
        }
        return $true
    }
    [void][OmpUiProbeWin32]::EnumWindows($cb, [IntPtr]::Zero)
    return $script:enumHit
}

function Start-OmpWindow {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $resolvedExe; $psi.WorkingDirectory = $launchCwd; $psi.UseShellExecute = $false
    $p = [System.Diagnostics.Process]::Start($psi)
    if ($null -eq $p) { throw "Failed to start $resolvedExe" }
    $script:proc = $p; $script:everLaunched = $true
    $script:spawnedProcs[$p.Id] = $p.StartTime.ToUniversalTime()
    $deadline = (Get-Date).AddMilliseconds($StartupTimeoutMs)
    while ((Get-Date) -lt $deadline) {
        if ($p.HasExited) { throw "omp-app exited early with code $($p.ExitCode)" }
        $h = Find-MainWindow -TargetPid $p.Id
        if ($h -ne [IntPtr]::Zero) { $script:hwnd = $h; return }
        Start-Sleep -Milliseconds 120
    }
    throw "Timed out waiting for visible window of PID $($p.Id)"
}

function Close-OmpWindowGraceful {
    if ($null -eq $script:proc) { return }
    $p = $script:proc
    if (-not $p.HasExited) {
        if ($script:hwnd -ne [IntPtr]::Zero) { [void][OmpUiProbeWin32]::PostMessage($script:hwnd, [OmpUiProbeWin32]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) }
        [void]$p.WaitForExit($CloseTimeoutMs)
        if (-not $p.HasExited) {
            Write-Warning "WM_CLOSE did not exit PID $($p.Id) within ${CloseTimeoutMs}ms; forcing taskkill /T /F"
            & taskkill.exe /PID $p.Id /T /F | Out-Null
            [void]$p.WaitForExit(3000)
        }
    }
    $script:proc = $null; $script:hwnd = [IntPtr]::Zero
}

function Assert-ForegroundGuard([IntPtr]$TargetHwnd) {
    $fg = [OmpUiProbeWin32]::GetForegroundWindow()
    if ($fg -ne $TargetHwnd) { throw "Foreground guard triggered ($fg != $TargetHwnd). Aborting safely." }
}
function Ensure-Foreground([IntPtr]$TargetHwnd) {
    [void][OmpUiProbeWin32]::ShowWindow($TargetHwnd, [OmpUiProbeWin32]::SW_RESTORE)
    [void][OmpUiProbeWin32]::SetForegroundWindow($TargetHwnd)
    Start-Sleep -Milliseconds 120
    Assert-ForegroundGuard -TargetHwnd $TargetHwnd
}
function Invoke-Unfocus([IntPtr]$TargetHwnd) {
    $shellHwnd = [OmpUiProbeWin32]::GetShellWindow()
    if ($shellHwnd -ne [IntPtr]::Zero) { [void][OmpUiProbeWin32]::SetForegroundWindow($shellHwnd); Start-Sleep -Milliseconds 150 }
    if ([OmpUiProbeWin32]::GetForegroundWindow() -eq $TargetHwnd) {
        $helper = New-Object System.Windows.Forms.Form
        $helper.FormBorderStyle = "None"; $helper.Size = New-Object System.Drawing.Size(1, 1)
        $helper.StartPosition = "Manual"; $helper.Location = New-Object System.Drawing.Point(-32000, -32000)
        $helper.ShowInTaskbar = $false; $helper.Show()
        [void][OmpUiProbeWin32]::SetForegroundWindow($helper.Handle)
        Start-Sleep -Milliseconds 150
        $still = ([OmpUiProbeWin32]::GetForegroundWindow() -eq $TargetHwnd)
        $helper.Close(); $helper.Dispose()
        if ($still) { throw "Failed to remove foreground focus from HWND $TargetHwnd" }
    }
}

function Resolve-ClientPoint([IntPtr]$TargetHwnd, $Step) {
    $cr = New-Object OmpUiProbeWin32+RECT
    if (-not [OmpUiProbeWin32]::GetClientRect($TargetHwnd, [ref]$cr)) { throw "GetClientRect failed" }
    $cw = $cr.Right - $cr.Left; $ch = $cr.Bottom - $cr.Top
    if ($null -ne $Step.PSObject.Properties["rx"] -and $null -ne $Step.PSObject.Properties["ry"]) {
        $cx = [int][Math]::Round([double]$Step.rx * $cw); $cy = [int][Math]::Round([double]$Step.ry * $ch)
    } else { $cx = [int]$Step.x; $cy = [int]$Step.y }
    if ($cx -lt 0 -or $cy -lt 0 -or $cx -ge $cw -or $cy -ge $ch) { throw "Coordinate ($cx, $cy) escapes client (${cw}x${ch})" }
    $pt = New-Object OmpUiProbeWin32+POINT; $pt.X = $cx; $pt.Y = $cy
    if (-not [OmpUiProbeWin32]::ClientToScreen($TargetHwnd, [ref]$pt)) { throw "ClientToScreen failed" }
    return $pt
}
function Resolve-SafeOutPath([string]$RelFile) {
    if ([string]::IsNullOrWhiteSpace($RelFile) -or [IO.Path]::IsPathRooted($RelFile)) { throw "Shot path must be relative: '$RelFile'" }
    if (-not $RelFile.ToLower().EndsWith(".webp")) { $RelFile = "$RelFile.webp" }
    $full = [IO.Path]::GetFullPath((Join-Path $resolvedOut $RelFile))
    if (-not $full.StartsWith($resolvedOut.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Shot path escapes OutDir: '$RelFile'"
    }
    $parent = Split-Path -Parent $full
    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    return $full
}
function Test-BitmapUniform([System.Drawing.Bitmap]$Bmp) {
    $sx = [Math]::Max(1, [int]($Bmp.Width / 8)); $sy = [Math]::Max(1, [int]($Bmp.Height / 8))
    $first = $Bmp.GetPixel($sx, $sy).ToArgb()
    for ($x = $sx; $x -lt $Bmp.Width; $x += $sx) {
        for ($y = $sy; $y -lt $Bmp.Height; $y += $sy) {
            if ($Bmp.GetPixel($x, $y).ToArgb() -ne $first) { return $false }
        }
    }
    return $true
}
function Capture-RawPng([IntPtr]$TargetHwnd, [string]$RelFile) {
    $dstWebp = Resolve-SafeOutPath -RelFile $RelFile
    $r = New-Object OmpUiProbeWin32+RECT
    if (-not [OmpUiProbeWin32]::GetWindowRect($TargetHwnd, [ref]$r)) { throw "GetWindowRect failed" }
    $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
    if ($w -le 0 -or $h -le 0) { throw "Invalid bounds (${w}x${h})" }
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $rawPng = Join-Path $rawDir ([guid]::NewGuid().ToString("N") + ".png")
    try {
        $g = [System.Drawing.Graphics]::FromImage($bmp); $hdc = $g.GetHdc()
        $ok = [OmpUiProbeWin32]::PrintWindow($TargetHwnd, $hdc, [OmpUiProbeWin32]::PW_RENDERFULLCONTENT)
        $g.ReleaseHdc($hdc); $g.Dispose()
        if (-not $ok -or (Test-BitmapUniform -Bmp $bmp)) {
            Write-Host "[WARN] PrintWindow blank/failed for $RelFile; falling back to cropped CopyFromScreen"
            Ensure-Foreground -TargetHwnd $TargetHwnd
            $g2 = [System.Drawing.Graphics]::FromImage($bmp)
            $g2.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
            $g2.Dispose()
        }
        $bmp.Save($rawPng, [System.Drawing.Imaging.ImageFormat]::Png)
        $script:shots.Add([pscustomobject]@{ src = $rawPng; dst = $dstWebp })
        Write-Host "[CAP] queued $dstWebp (${w}x${h})"
    } finally { $bmp.Dispose() }
}

function Convert-QueuedShotsToWebp {
    if ($script:shots.Count -eq 0) { return }
    $manifest = Join-Path $tmpRoot "shots.json"
    $script:shots | ConvertTo-Json -Depth 3 | Set-Content -Path $manifest -Encoding UTF8
    $ll = if ($Lossless) { "1" } else { "0" }
    $pyScript = @'
import json, os, sys
from PIL import Image
items = json.load(open(sys.argv[1], encoding="utf-8-sig"))
items = items if isinstance(items, list) else [items]
q, ll, cap = int(sys.argv[2]), sys.argv[3] == "1", int(sys.argv[4])
for it in items:
    opts = {"lossless": True, "method": 6} if ll else {"quality": q, "method": 6}
    with Image.open(it["src"]) as im:
        im.convert("RGBA").save(it["dst"], format="WEBP", **opts)
    kb = os.path.getsize(it["dst"]) / 1024
    flag = " [OVER_BUDGET]" if kb > cap else ""
    print(f"[SHOT] {it['dst']} ({kb:.1f} KB){flag}")
'@
    $pyScript | & py -3 - $manifest "$WebpQuality" $ll "$MaxWebpKB"
    if ($LASTEXITCODE -ne 0) { throw "Batch WebP conversion failed" }
}

function Test-NoOrphanProcesses {
    $orphans = @()
    $byParent = @{}; $byPid = @{}
    foreach ($p in (Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)) {
        $byPid[[int]$p.ProcessId] = $p
        $ppid = [int]$p.ParentProcessId
        if (-not $byParent.ContainsKey($ppid)) { $byParent[$ppid] = New-Object System.Collections.Generic.List[object] }
        $byParent[$ppid].Add($p)
    }
    $queue = New-Object System.Collections.Generic.Queue[int]
    foreach ($kv in $script:spawnedProcs.GetEnumerator()) {
        $rootPid = [int]$kv.Key; $startUtc = $kv.Value
        if ($byPid.ContainsKey($rootPid)) {
            $liveStart = $byPid[$rootPid].CreationDate
            if ($null -eq $liveStart -or [Math]::Abs(($liveStart.ToUniversalTime() - $startUtc).TotalSeconds) -lt 5) {
                $orphans += "$($byPid[$rootPid].Name):$rootPid"
                $queue.Enqueue($rootPid)
            }
        } elseif ($byParent.ContainsKey($rootPid)) {
            foreach ($ch in $byParent[$rootPid]) {
                if ($null -eq $ch.CreationDate -or $ch.CreationDate.ToUniversalTime() -ge $startUtc.AddSeconds(-2)) {
                    $orphans += "$($ch.Name):$($ch.ProcessId)"
                    $queue.Enqueue([int]$ch.ProcessId)
                }
            }
        }
    }
    while ($queue.Count -gt 0) {
        $cur = $queue.Dequeue()
        if ($byParent.ContainsKey($cur)) {
            foreach ($child in $byParent[$cur]) { $orphans += "$($child.Name):$($child.ProcessId)"; $queue.Enqueue([int]$child.ProcessId) }
        }
    }
    if ($orphans.Count -gt 0) { throw "Orphan process(es) remain after exit: $($orphans -join ', ')" }
}

$cleanupErrors = New-Object System.Collections.Generic.List[string]
try {
    foreach ($d in @($agentDir, $sessionDir, $daemonDir, $workTempDir, $rawDir)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
    Set-ScopedEnv "OMP_BOT_HOME" $tmpRoot; Set-ScopedEnv "PI_CODING_AGENT_DIR" $agentDir
    Set-ScopedEnv "OMP_DAEMON_DIR" $daemonDir; Set-ScopedEnv "HOME" $tmpRoot
    Set-ScopedEnv "USERPROFILE" $tmpRoot; Set-ScopedEnv "TEMP" $workTempDir
    Set-ScopedEnv "TMP" $workTempDir; Set-ScopedEnv "TMPDIR" $workTempDir
    if ($ClearEnvProviders) { foreach ($k in $AmbientProviderEnvKeys) { Set-ScopedEnv $k $null } }
    if ($SeedAuthFrom -ne "") { Seed-ReadOnlyAuthDb -SourceDb $SeedAuthFrom -TargetAgentDir $agentDir; Write-Host "[AUTH] Ephemeral auth.db (+wal/shm) copied" }

    foreach ($step in $flow.steps) {
        switch ([string]$step.action) {
            "launch" { Start-OmpWindow; Write-Host "[STEP] launch PID=$($script:proc.Id) HWND=$($script:hwnd)" }
            "relaunch" { Close-OmpWindowGraceful; Start-Sleep -Milliseconds 300; Start-OmpWindow; Write-Host "[STEP] relaunch PID=$($script:proc.Id)" }
            "wait_ms" { Start-Sleep -Milliseconds ([int]$step.ms) }
            "resize" {
                $r = New-Object OmpUiProbeWin32+RECT
                if (-not [OmpUiProbeWin32]::GetWindowRect($script:hwnd, [ref]$r)) { throw "GetWindowRect failed" }
                if (-not [OmpUiProbeWin32]::MoveWindow($script:hwnd, $r.Left, $r.Top, [int]$step.width, [int]$step.height, $true)) { throw "MoveWindow failed" }
                Start-Sleep -Milliseconds 180
            }
            "focus" { Ensure-Foreground -TargetHwnd $script:hwnd }
            "unfocus" { Invoke-Unfocus -TargetHwnd $script:hwnd }
            "hover" {
                Ensure-Foreground -TargetHwnd $script:hwnd
                $pt = Resolve-ClientPoint -TargetHwnd $script:hwnd -Step $step
                [void][OmpUiProbeWin32]::SetCursorPos($pt.X, $pt.Y)
                Start-Sleep -Milliseconds $(if ($null -ne $step.PSObject.Properties["ms"]) { [int]$step.ms } else { 220 })
            }
            "click" {
                Ensure-Foreground -TargetHwnd $script:hwnd
                $pt = Resolve-ClientPoint -TargetHwnd $script:hwnd -Step $step
                [void][OmpUiProbeWin32]::SetCursorPos($pt.X, $pt.Y); Start-Sleep -Milliseconds 60
                Assert-ForegroundGuard -TargetHwnd $script:hwnd
                [OmpUiProbeWin32]::mouse_event([OmpUiProbeWin32]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
                Start-Sleep -Milliseconds 40
                [OmpUiProbeWin32]::mouse_event([OmpUiProbeWin32]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
                Start-Sleep -Milliseconds 120
            }
            "scroll" {
                Ensure-Foreground -TargetHwnd $script:hwnd
                $pt = Resolve-ClientPoint -TargetHwnd $script:hwnd -Step $step
                [void][OmpUiProbeWin32]::SetCursorPos($pt.X, $pt.Y)
                [OmpUiProbeWin32]::mouse_event([OmpUiProbeWin32]::MOUSEEVENTF_WHEEL, 0, 0, [int]$step.delta, [UIntPtr]::Zero)
                Start-Sleep -Milliseconds 120
            }
            "key" { Ensure-Foreground -TargetHwnd $script:hwnd; [System.Windows.Forms.SendKeys]::SendWait([string]$step.keys); Start-Sleep -Milliseconds 100 }
            "type_text" {
                $txt = [string]$step.text
                if ([string]::IsNullOrEmpty($txt)) { break }
                Ensure-Foreground -TargetHwnd $script:hwnd
                $hadClip = $false; $prevData = $null
                try {
                    if ([System.Windows.Forms.Clipboard]::ContainsText() -or [System.Windows.Forms.Clipboard]::ContainsImage() -or [System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
                        $hadClip = $true; $prevData = [System.Windows.Forms.Clipboard]::GetDataObject()
                    }
                } catch {}
                try {
                    [System.Windows.Forms.Clipboard]::SetText($txt)
                    [System.Windows.Forms.SendKeys]::SendWait("^v")
                    Start-Sleep -Milliseconds 120
                } finally {
                    try {
                        if ($hadClip -and $null -ne $prevData) { [System.Windows.Forms.Clipboard]::SetDataObject($prevData, $true) }
                        else { [System.Windows.Forms.Clipboard]::Clear() }
                    } catch {}
                }
            }
            "capture_webp" { Capture-RawPng -TargetHwnd $script:hwnd -RelFile ([string]$step.file) }
            "assert_alive" { if ($null -eq $script:proc -or $script:proc.HasExited) { throw "Expected omp-app window alive" } }
            "assert_exited" {
                if (-not $script:everLaunched) { throw "assert_exited called before any launch" }
                if ($null -ne $script:proc -and -not $script:proc.HasExited) { throw "Expected omp-app exited" }
            }
            "close_graceful" { Close-OmpWindowGraceful }
            "verify_clean_exit" { Test-NoOrphanProcesses }
            default { throw "Unknown flow action: $($step.action)" }
        }
    }
    $script:flowSucceeded = $true
} finally {
    try { Close-OmpWindowGraceful } catch { $cleanupErrors.Add("close: $_") }
    try { Test-NoOrphanProcesses } catch { $cleanupErrors.Add("orphan: $_") }
    if ($script:flowSucceeded) { try { Convert-QueuedShotsToWebp } catch { $cleanupErrors.Add("webp: $_") } }
    Restore-ScopedEnv
    if (Test-Path $tmpRoot) {
        try { Remove-Item -Recurse -Force $tmpRoot -ErrorAction Stop }
        catch {
            Start-Sleep -Milliseconds 250
            try { Remove-Item -Recurse -Force $tmpRoot -ErrorAction Stop }
            catch { $cleanupErrors.Add("temp_cleanup ($tmpRoot): $_") }
        }
    }
    if ($hasMutex) { try { $mutex.ReleaseMutex() } catch {} }
    $mutex.Dispose()
}

if ($cleanupErrors.Count -gt 0) { throw "Post-flow error(s): $($cleanupErrors -join ' | ')" }
Write-Host "[PASS] Flow completed: $($flow.name) ($($script:shots.Count) WebP shot(s))"
