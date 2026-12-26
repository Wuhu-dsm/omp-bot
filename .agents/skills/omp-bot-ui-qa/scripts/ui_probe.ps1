param(
    [Parameter(Mandatory = $true)][string]$ExePath,
    [Parameter(Mandatory = $true)][string]$FlowJson,
    [Parameter(Mandatory = $true)][string]$OutDir,
    [ValidateSet("full", "conversation", "approval", "recovery", "scenery")][string]$Section = "full",
    [string]$TempBase = "",
    [switch]$UseInspectSocket,
    [string]$InspectPipe = "",
    [switch]$LoopbackLlm,
    [string]$SeedAuthFrom = "",
    [string]$EnvFile = "",
    [switch]$UseDotEnv,
    [switch]$NoDotEnv,
    [switch]$ClearEnvProviders,
    [int]$WebpQuality = 92,
    [switch]$Lossless,
    [int]$MaxWebpKB = 300,
    [int]$StartupTimeoutMs = 15000,
    [int]$CloseTimeoutMs = 5000,
    [ValidateSet("message", "foreground")][string]$InputMode = "message",
    [string]$DefaultModel = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "inspect_socket.ps1")
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class OmpUiProbeWin32 {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    public const uint PW_RENDERFULLCONTENT = 2, WM_CLOSE = 0x0010, GW_OWNER = 4, MK_LBUTTON = 1;
    public const uint WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101;
    public const uint WM_CHAR = 0x0102, WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_MOUSEWHEEL = 0x020A;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002, MOUSEEVENTF_LEFTUP = 0x0004, MOUSEEVENTF_WHEEL = 0x0800;
    public const int SW_RESTORE = 9, DWMWA_CLOAKED = 14;
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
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
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "PostMessageW")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr wp, IntPtr lp);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "GetClassNameW")] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder sb, int maxCount);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int sz);
    public static IntPtr MakeLParam(int lo, int hi) { return new IntPtr((long)(((uint)(lo & 0xFFFF)) | (((uint)(hi & 0xFFFF)) << 16))); }
    public static IntPtr MakeWheelWParam(int delta) { return new IntPtr((long)(((ulong)(uint)(delta & 0xFFFF)) << 16)); }
    public static IntPtr MakeKeyLParam(uint scan, bool up) { return new IntPtr((long)(1u | (scan << 16) | (up ? 0xC0000000u : 0u))); }
}
"@

[void][OmpUiProbeWin32]::SetProcessDpiAwarenessContext([IntPtr](-4))

if (($UseInspectSocket -or $LoopbackLlm) -and ($SeedAuthFrom -or $EnvFile -or $UseDotEnv)) {
    throw "QA tooling and Loopback runs must not import credentials."
}
if (-not (Test-Path $ExePath)) { throw "ExePath not found: $ExePath" }
if (-not (Test-Path $FlowJson)) { throw "FlowJson not found: $FlowJson" }
& py -3 -c "from PIL import features; import sys; sys.exit(0 if features.check('webp') else 1)"
if ($LASTEXITCODE -ne 0) { throw "Python Pillow WebP encoder unavailable" }

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$resolvedFlow = (Resolve-Path -LiteralPath $FlowJson).Path
$Section = $Section.ToLowerInvariant()
$flow = Invoke-QaHelper plan @($resolvedFlow, $Section) | ConvertFrom-Json
if ($flow.name -eq "m1_full_flow" -and (-not $UseInspectSocket -or -not $LoopbackLlm)) {
    throw "M1 inspect flow requires -UseInspectSocket -LoopbackLlm."
}
$resolvedExe = (Resolve-Path $ExePath).Path
$resolvedOut = [IO.Path]::GetFullPath((Resolve-Path $OutDir).Path)
$exeWorkDir = Split-Path -Parent $resolvedExe
$scriptRepoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\..\..\.."))
$hasBundledWorker = (Test-Path -LiteralPath (Join-Path $exeWorkDir "runtime\omp-worker\omp-engine.exe") -PathType Leaf) -or
    (Test-Path -LiteralPath (Join-Path $exeWorkDir "runtime\omp-worker\cli.js") -PathType Leaf)
if ($hasBundledWorker -or (Test-Path (Join-Path $exeWorkDir "runtime\omp-worker\src\cli.ts"))) { $launchCwd = $exeWorkDir }
elseif (Test-Path (Join-Path $scriptRepoRoot "runtime\omp-worker\src\cli.ts")) { $launchCwd = $scriptRepoRoot }
else { throw "Cannot locate omp-engine.exe, cli.js or src\cli.ts under runtime\omp-worker" }
if (-not $hasBundledWorker) {
    foreach ($rel in @("runtime\omp-compat\node_modules", "runtime\omp-worker\node_modules")) {
        if (-not (Test-Path (Join-Path $launchCwd $rel) -PathType Container)) { throw "Missing $rel" }
    }
    $natDir = Join-Path $launchCwd "vendor\oh-my-pi\packages\natives\native"
    if (-not (Get-ChildItem -LiteralPath $natDir -Filter "pi_natives.*.node" -File)) { throw "Missing native addon" }
}

$runId = [guid]::NewGuid().ToString("N")
if (Test-Path -LiteralPath (Join-Path $resolvedOut "summary.json")) {
    $resolvedOut = (New-Item -ItemType Directory -Path (Join-Path $resolvedOut $runId)).FullName
}
$identityArgs = @($resolvedExe, $resolvedFlow, "$hasBundledWorker")
$candidate = Invoke-QaHelper identity $identityArgs
$track = if ($UseInspectSocket -and $LoopbackLlm) { "L3.5a" } elseif ($hasBundledWorker -and ($UseDotEnv -or $EnvFile -or $SeedAuthFrom)) { "L3.5b-smoke" } else { "probe" }
$report = [ordered]@{
    run_id = $runId; candidate = ($candidate | ConvertFrom-Json); track = $track
    flow = $flow.name; section = $Section; planned = $flow.steps.Count; completed = 0
    checkpoints = @(); result = "failed"; failure = $null; out_dir = $resolvedOut
}
$timer = [Diagnostics.Stopwatch]::StartNew(); $action = "prepare"
$baseTemp = if ($TempBase -ne "") { New-Item -ItemType Directory -Force -Path $TempBase | Out-Null; [IO.Path]::GetFullPath($TempBase) } else { $env:TEMP }
$tmpRoot = Join-Path $baseTemp ("omp-ui-qa-" + $runId)
$agentDir = Join-Path $tmpRoot "agent"; $sessionDir = Join-Path $tmpRoot "sessions"
$daemonDir = Join-Path $tmpRoot "daemon"
$workTempDir = Join-Path $tmpRoot "tmp"
$rawDir = Join-Path $workTempDir "raw"
$savedEnv = @{}
$script:proc = $null; $script:hwnd = [IntPtr]::Zero; $script:everLaunched = $false
$script:inspectClient = $null; $script:loopbackSrv = $null; $script:launchSeq = 0
$script:stderrFiles = New-Object System.Collections.Generic.List[string]
$script:spawnedProcs = @{}; $script:shots = New-Object System.Collections.Generic.List[object]
$script:flowSucceeded = $false

function Set-ScopedEnv([string]$Name, [string]$Value) {
    if (-not $savedEnv.ContainsKey($Name)) { $savedEnv[$Name] = [Environment]::GetEnvironmentVariable($Name, "Process") }
    [Environment]::SetEnvironmentVariable($Name, $Value, "Process")
}
function Restore-ScopedEnv { foreach ($k in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($k, $savedEnv[$k], "Process") } }

function Seed-ReadOnlyAuthDb([string]$SourceDb, [string]$TargetAgentDir) {
    if (-not (Test-Path $SourceDb)) { throw "SeedAuthFrom not found: $SourceDb" }
    foreach ($ext in @("", "-wal", "-shm")) {
        $src = "$SourceDb$ext"
        if (Test-Path $src) { Copy-Item -Path $src -Destination (Join-Path $TargetAgentDir ("auth.db" + $ext)) -Force }
    }
}

function Seed-KimiApiKeyFromDotEnv([string]$TargetAgentDir, [string]$RepoRoot, [string]$ExplicitEnvFile, [switch]$Required) {
    $helper = Join-Path $RepoRoot "scripts\pack\auth_inject.py"
    if (-not (Test-Path $helper)) { if ($Required) { throw "auth_inject.py not found: $helper" }; return "" }
    $pyArgs = @("-3", "-X", "utf8", $helper, "--seed-ui-qa", $TargetAgentDir, "--repo-root", $RepoRoot)
    if ($ExplicitEnvFile -ne "") { $pyArgs += @("--env-file", $ExplicitEnvFile) }
    if ($Required) { $pyArgs += "--required" }
    $prevEap = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        $out = (& py @pyArgs 2>&1 | Out-String).Trim(); $exitCode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $prevEap }
    if ($exitCode -ne 0) { throw "Dotenv auth injection failed: $out" }
    if ($out -match 'API_KEY_SOURCE=(.+)') { return $Matches[1].Trim() }
    return ""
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
            $cls = New-Object System.Text.StringBuilder 128
            [void][OmpUiProbeWin32]::GetClassName($h, $cls, $cls.Capacity)
            $clsName = $cls.ToString()
            if ($clsName -eq "ConsoleWindowClass" -or $clsName -eq "CASCADIA_HOSTING_WINDOW_CLASS") { return $true }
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
    $script:launchSeq++
    $stderrPath = Join-Path $tmpRoot ("app-stderr-$($script:launchSeq).log")
    $stdoutPath = Join-Path $tmpRoot ("app-stdout-$($script:launchSeq).log")
    $script:stderrFiles.Add($stderrPath)
    $spArgs = @{
        FilePath = $resolvedExe; WorkingDirectory = $launchCwd; PassThru = $true
        RedirectStandardError = $stderrPath; RedirectStandardOutput = $stdoutPath
    }
    $pipePath = $null
    if ($UseInspectSocket) {
        $pipePath = if ($InspectPipe -ne "") { $InspectPipe } else { "\\.\pipe\omp-ui-qa-" + [guid]::NewGuid().ToString("N") }
        $spArgs["ArgumentList"] = @("--inspect-socket", $pipePath)
    }
    $p = Start-Process @spArgs
    if ($null -eq $p) { throw "Failed to start $resolvedExe" }
    $script:proc = $p; $script:everLaunched = $true
    $script:spawnedProcs[$p.Id] = $p.StartTime.ToUniversalTime()
    $deadline = (Get-Date).AddMilliseconds($StartupTimeoutMs)
    while ((Get-Date) -lt $deadline) {
        if ($p.HasExited) {
            $errTxt = if (Test-Path $stderrPath) { Get-Content -Path $stderrPath -Raw -ErrorAction SilentlyContinue } else { "" }
            throw "omp-app exited early with code $($p.ExitCode): $errTxt"
        }
        $h = Find-MainWindow -TargetPid $p.Id
        if ($h -ne [IntPtr]::Zero) {
            $script:hwnd = $h
            if ($UseInspectSocket) {
                $script:inspectClient = Connect-InspectSocket -PipePath $pipePath -TimeoutMs $StartupTimeoutMs
            }
            return
        }
        Start-Sleep -Milliseconds 120
    }
    throw "Timed out waiting for visible window of PID $($p.Id)"
}

function Close-OmpWindowGraceful {
    if ($null -ne $script:inspectClient) {
        try { [void](Invoke-InspectRpc -Client $script:inspectClient -Method "quit" -Params @{ confirm = $true }) } catch {}
        Close-InspectSocket -Client $script:inspectClient
        $script:inspectClient = $null
    }
    if ($null -eq $script:proc) { return }
    $p = $script:proc
    if (-not $p.HasExited) {
        if ($script:hwnd -ne [IntPtr]::Zero) { [void][OmpUiProbeWin32]::PostMessage($script:hwnd, [OmpUiProbeWin32]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) }
        [void]$p.WaitForExit($CloseTimeoutMs)
        if (-not $p.HasExited) {
            Write-Warning "WM_CLOSE did not exit PID $($p.Id) within ${CloseTimeoutMs}ms; forcing taskkill /T /F"
            & taskkill.exe /PID $p.Id /T /F | Out-Null
            [void]$p.WaitForExit(3000)
            throw "Window required forced termination"
        }
    }
    $script:proc = $null; $script:hwnd = [IntPtr]::Zero
    if ($p.ExitCode -ne 0) { throw "Application exited with code $($p.ExitCode)" }
}

function Ensure-Foreground([IntPtr]$TargetHwnd) {
    [void][OmpUiProbeWin32]::ShowWindow($TargetHwnd, [OmpUiProbeWin32]::SW_RESTORE)
    [void][OmpUiProbeWin32]::SetForegroundWindow($TargetHwnd)
    Start-Sleep -Milliseconds 120
    $fg = [OmpUiProbeWin32]::GetForegroundWindow()
    if ($fg -ne $TargetHwnd) { throw "Foreground guard triggered ($fg != $TargetHwnd). Aborting safely." }
}
function Invoke-Unfocus([IntPtr]$TargetHwnd) {
    if ([OmpUiProbeWin32]::GetForegroundWindow() -ne $TargetHwnd) { return }
    $shellHwnd = [OmpUiProbeWin32]::GetShellWindow()
    if ($shellHwnd -ne [IntPtr]::Zero) { [void][OmpUiProbeWin32]::SetForegroundWindow($shellHwnd); Start-Sleep -Milliseconds 150 }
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
    return [pscustomobject]@{ CX = $cx; CY = $cy; X = $pt.X; Y = $pt.Y }
}
function Post-WinMsg([IntPtr]$TargetHwnd, [uint32]$Msg, [IntPtr]$Wp, [IntPtr]$Lp) {
    if (-not [OmpUiProbeWin32]::PostMessage($TargetHwnd, $Msg, $Wp, $Lp)) { throw "PostMessage(0x$($Msg.ToString('X'))) failed" }
}
function Invoke-ResizeWindow([IntPtr]$TargetHwnd, $Step) {
    $wr = New-Object OmpUiProbeWin32+RECT; $cr = New-Object OmpUiProbeWin32+RECT
    if (-not [OmpUiProbeWin32]::GetWindowRect($TargetHwnd, [ref]$wr) -or -not [OmpUiProbeWin32]::GetClientRect($TargetHwnd, [ref]$cr)) { throw "GetWindowRect/GetClientRect failed" }
    $isPhysical = ($null -ne $Step.PSObject.Properties["physical"] -and [bool]$Step.physical)
    $dpi = [OmpUiProbeWin32]::GetDpiForWindow($TargetHwnd); if ($dpi -eq 0) { $dpi = 96 }
    $chromeW = ($wr.Right - $wr.Left) - ($cr.Right - $cr.Left); $chromeH = ($wr.Bottom - $wr.Top) - ($cr.Bottom - $cr.Top)
    $targetW = if ($isPhysical) { [int]$Step.width } else { [int][Math]::Round([double]$Step.width * $dpi / 96.0) + $chromeW }
    $targetH = if ($isPhysical) { [int]$Step.height } else { [int][Math]::Round([double]$Step.height * $dpi / 96.0) + $chromeH }
    if (-not [OmpUiProbeWin32]::MoveWindow($TargetHwnd, $wr.Left, $wr.Top, $targetW, $targetH, $true)) { throw "MoveWindow failed" }
    Start-Sleep -Milliseconds 180
}
function Send-KeyMessage([IntPtr]$TargetHwnd, [string]$Keys) {
    $k = $Keys.Trim().ToLowerInvariant(); $shift = $k.StartsWith("shift+") -or $k.StartsWith("+")
    $base = ($k -replace '^(shift\+|\+)', '').Trim('{}')
    $map = @{ "enter" = @(0x0D, 0x1C); "escape" = @(0x1B, 0x01); "esc" = @(0x1B, 0x01); "tab" = @(0x09, 0x0F) }
    if (-not $map.ContainsKey($base) -or ($shift -and $base -ne "enter")) { throw "Unsupported key in message InputMode: '$Keys'" }
    $vk, $sc = $map[$base]
    if ($shift) { Post-WinMsg $TargetHwnd ([OmpUiProbeWin32]::WM_KEYDOWN) ([IntPtr]0x10) ([OmpUiProbeWin32]::MakeKeyLParam(0x2A, $false)) }
    Post-WinMsg $TargetHwnd ([OmpUiProbeWin32]::WM_KEYDOWN) ([IntPtr]$vk) ([OmpUiProbeWin32]::MakeKeyLParam($sc, $false)); Start-Sleep -Milliseconds 30
    Post-WinMsg $TargetHwnd ([OmpUiProbeWin32]::WM_KEYUP) ([IntPtr]$vk) ([OmpUiProbeWin32]::MakeKeyLParam($sc, $true))
    if ($shift) { Post-WinMsg $TargetHwnd ([OmpUiProbeWin32]::WM_KEYUP) ([IntPtr]0x10) ([OmpUiProbeWin32]::MakeKeyLParam(0x2A, $true)) }
}
function Capture-RawPng([IntPtr]$TargetHwnd, [string]$RelFile) {
    if ([string]::IsNullOrWhiteSpace($RelFile) -or [IO.Path]::IsPathRooted($RelFile)) { throw "Shot path must be relative: '$RelFile'" }
    if (-not $RelFile.ToLower().EndsWith(".webp")) { $RelFile = "$RelFile.webp" }
    $dstWebp = [IO.Path]::GetFullPath((Join-Path $resolvedOut $RelFile))
    if (-not $dstWebp.StartsWith($resolvedOut.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Shot escapes OutDir: '$RelFile'" }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dstWebp) | Out-Null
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
        if (-not $ok) {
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
    Invoke-QaHelper convert @($manifest, "$WebpQuality", "$([int]$Lossless.IsPresent)", "$MaxWebpKB") | ForEach-Object { Write-Host $_ }
}
function Test-NoOrphanProcesses {
    $orphans = @(); $byParent = @{}; $byPid = @{}
    foreach ($p in (Get-CimInstance Win32_Process -ErrorAction Stop)) {
        $byPid[[int]$p.ProcessId] = $p; $ppid = [int]$p.ParentProcessId
        if (-not $byParent.ContainsKey($ppid)) { $byParent[$ppid] = New-Object System.Collections.Generic.List[object] }
        $byParent[$ppid].Add($p)
    }
    $queue = New-Object System.Collections.Generic.Queue[int]
    foreach ($kv in $script:spawnedProcs.GetEnumerator()) {
        $rootPid = [int]$kv.Key; $startUtc = $kv.Value
        if ($byPid.ContainsKey($rootPid)) {
            $liveStart = $byPid[$rootPid].CreationDate
            if ($null -eq $liveStart -or [Math]::Abs(($liveStart.ToUniversalTime() - $startUtc).TotalSeconds) -lt 5) {
                $orphans += "$($byPid[$rootPid].Name):$rootPid"; $queue.Enqueue($rootPid)
            }
        } elseif ($byParent.ContainsKey($rootPid)) {
            foreach ($ch in $byParent[$rootPid]) {
                if ($null -eq $ch.CreationDate -or $ch.CreationDate.ToUniversalTime() -ge $startUtc.AddSeconds(-2)) {
                    $orphans += "$($ch.Name):$($ch.ProcessId)"; $queue.Enqueue([int]$ch.ProcessId)
                }
            }
        }
    }
    while ($queue.Count -gt 0) {
        $cur = $queue.Dequeue()
        if ($byParent.ContainsKey($cur)) { foreach ($child in $byParent[$cur]) { $orphans += "$($child.Name):$($child.ProcessId)"; $queue.Enqueue([int]$child.ProcessId) } }
    }
    if ($orphans.Count -gt 0) { throw "Orphan process(es) remain after exit: $($orphans -join ', ')" }
}

$mutex = New-Object System.Threading.Mutex($false, "Local\omp-bot-ui-qa-single-instance")
$hasMutex = $false
try { $hasMutex = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $hasMutex = $true }
if (-not $hasMutex) { $mutex.Dispose(); throw "Another ui_probe.ps1 instance is already running." }

$cleanupErrors = New-Object System.Collections.Generic.List[string]
try {
    foreach ($d in @($agentDir, $sessionDir, $daemonDir, $workTempDir, $rawDir)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
    Set-ScopedEnv "OMP_BOT_HOME" $tmpRoot; Set-ScopedEnv "PI_CODING_AGENT_DIR" $agentDir
    Set-ScopedEnv "OMP_DAEMON_DIR" $daemonDir; Set-ScopedEnv "HOME" $tmpRoot
    Set-ScopedEnv "USERPROFILE" $tmpRoot; Set-ScopedEnv "TEMP" $workTempDir
    foreach ($k in @("TMP", "TMPDIR", "BUN_TMPDIR")) { Set-ScopedEnv $k $workTempDir }
    Set-ScopedEnv "OMP_WORKER_CLI" $null
    Set-ScopedEnv "OMP_BUN_BIN" $null
    Set-ScopedEnv "PI_NATIVES_DIR" $(if ($hasBundledWorker) { Join-Path $exeWorkDir "runtime\native" } else { $natDir })
    if ($ClearEnvProviders -or $LoopbackLlm -or $UseInspectSocket) {
        foreach ($k in [Environment]::GetEnvironmentVariables().Keys) {
            if ($k -match '^(AWS_|GOOGLE_|AZURE_|OMP_DEFAULT_MODEL$)|_(API_KEY|TOKEN|API_BASE|BASE_URL)$') { Set-ScopedEnv $k $null }
        }
    }
    if ($LoopbackLlm) {
        $script:loopbackSrv = Start-LoopbackSseServer -TmpRoot $tmpRoot -AgentDir $agentDir
        Set-ScopedEnv "OMP_DEFAULT_MODEL" "loopback/loopback-model"
    } elseif ($DefaultModel -ne "") {
        Set-ScopedEnv "OMP_DEFAULT_MODEL" $DefaultModel; Write-Host "[MODEL] OMP_DEFAULT_MODEL=$DefaultModel"
    }
    if ($NoDotEnv -and ($EnvFile -ne "" -or $UseDotEnv)) { throw "Conflicting flags: -NoDotEnv with -EnvFile/-UseDotEnv." }
    if ($SeedAuthFrom -and $NoDotEnv -and (Test-Path (Join-Path $scriptRepoRoot ".env.local"))) { throw "SeedAuthFrom requires absent .env.local" }
    if ($EnvFile -ne "" -or $UseDotEnv) {
        $srcLabel = Seed-KimiApiKeyFromDotEnv -TargetAgentDir $agentDir -RepoRoot $scriptRepoRoot -ExplicitEnvFile $EnvFile -Required
        Write-Host "[AUTH] Ephemeral auth.db from $srcLabel (redacted)"
    } elseif ($SeedAuthFrom -ne "") {
        $srcLabel = if (-not $NoDotEnv) { Seed-KimiApiKeyFromDotEnv -TargetAgentDir $agentDir -RepoRoot $scriptRepoRoot -ExplicitEnvFile "" } else { "" }
        if ($srcLabel -ne "") { Write-Host "[AUTH] Ephemeral auth.db from $srcLabel (preferred)" }
        else { Seed-ReadOnlyAuthDb -SourceDb $SeedAuthFrom -TargetAgentDir $agentDir; Write-Host "[AUTH] Ephemeral auth.db copied" }
    }

    foreach ($step in $flow.steps) {
        $action = [string]$step.action
        $handled = Invoke-InspectFlowStep -Step $step -Client $script:inspectClient -TmpRoot $tmpRoot -RawDir $rawDir -ResolvedOut $resolvedOut -Shots $script:shots -StderrFiles ($script:stderrFiles.ToArray()) -LoopbackSrv $script:loopbackSrv
        if ($handled) {
            $report.completed++
            if ($null -ne $step.PSObject.Properties["checkpoint"]) {
                $report.checkpoints += $step.checkpoint
                Write-Host "[CHECKPOINT] $($step.checkpoint) ($($report.completed)/$($report.planned))"
            }
            continue
        }
        switch ($action) {
            "launch" { Start-OmpWindow; Write-Host "[STEP] launch PID=$($script:proc.Id) HWND=$($script:hwnd)" }
            "relaunch" { Close-OmpWindowGraceful; Start-Sleep -Milliseconds 300; Start-OmpWindow; Write-Host "[STEP] relaunch PID=$($script:proc.Id)" }
            "wait_ms" { Start-Sleep -Milliseconds ([int]$step.ms) }
            "resize" { Invoke-ResizeWindow -TargetHwnd $script:hwnd -Step $step }
            "focus" { if ($InputMode -eq "foreground") { Ensure-Foreground -TargetHwnd $script:hwnd } }
            "unfocus" { Invoke-Unfocus -TargetHwnd $script:hwnd }
            "hover" {
                $pt = Resolve-ClientPoint -TargetHwnd $script:hwnd -Step $step
                if ($InputMode -eq "message") { Post-WinMsg $script:hwnd ([OmpUiProbeWin32]::WM_MOUSEMOVE) ([IntPtr]::Zero) ([OmpUiProbeWin32]::MakeLParam($pt.CX, $pt.CY)) } else { Ensure-Foreground -TargetHwnd $script:hwnd; [void][OmpUiProbeWin32]::SetCursorPos($pt.X, $pt.Y) }
                Start-Sleep -Milliseconds $(if ($null -ne $step.PSObject.Properties["ms"]) { [int]$step.ms } else { 220 })
            }
            "click" {
                $pt = Resolve-ClientPoint -TargetHwnd $script:hwnd -Step $step
                if ($InputMode -eq "message") {
                    $lp = [OmpUiProbeWin32]::MakeLParam($pt.CX, $pt.CY)
                    Post-WinMsg $script:hwnd ([OmpUiProbeWin32]::WM_MOUSEMOVE) ([IntPtr]::Zero) $lp; Start-Sleep -Milliseconds 40
                    Post-WinMsg $script:hwnd ([OmpUiProbeWin32]::WM_LBUTTONDOWN) ([IntPtr][OmpUiProbeWin32]::MK_LBUTTON) $lp; Start-Sleep -Milliseconds 40
                    Post-WinMsg $script:hwnd ([OmpUiProbeWin32]::WM_LBUTTONUP) ([IntPtr]::Zero) $lp
                } else {
                    Ensure-Foreground -TargetHwnd $script:hwnd; [void][OmpUiProbeWin32]::SetCursorPos($pt.X, $pt.Y); Start-Sleep -Milliseconds 60
                    [OmpUiProbeWin32]::mouse_event([OmpUiProbeWin32]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
                    [OmpUiProbeWin32]::mouse_event([OmpUiProbeWin32]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
                }
                Start-Sleep -Milliseconds 120
            }
            "scroll" {
                $pt = Resolve-ClientPoint -TargetHwnd $script:hwnd -Step $step
                if ($InputMode -eq "message") { Post-WinMsg $script:hwnd ([OmpUiProbeWin32]::WM_MOUSEMOVE) ([IntPtr]::Zero) ([OmpUiProbeWin32]::MakeLParam($pt.CX, $pt.CY)); Post-WinMsg $script:hwnd ([OmpUiProbeWin32]::WM_MOUSEWHEEL) ([OmpUiProbeWin32]::MakeWheelWParam([int]$step.delta)) ([OmpUiProbeWin32]::MakeLParam($pt.X, $pt.Y)) } else { Ensure-Foreground -TargetHwnd $script:hwnd; [void][OmpUiProbeWin32]::SetCursorPos($pt.X, $pt.Y); [OmpUiProbeWin32]::mouse_event([OmpUiProbeWin32]::MOUSEEVENTF_WHEEL, 0, 0, [int]$step.delta, [UIntPtr]::Zero) }
                Start-Sleep -Milliseconds 120
            }
            "key" { if ($InputMode -eq "message") { Send-KeyMessage -TargetHwnd $script:hwnd -Keys ([string]$step.keys) } else { Ensure-Foreground -TargetHwnd $script:hwnd; [System.Windows.Forms.SendKeys]::SendWait([string]$step.keys) }; Start-Sleep -Milliseconds 100 }
            "type_text" {
                $txt = [string]$step.text
                if ([string]::IsNullOrEmpty($txt)) { break }
                if ($InputMode -eq "message") { foreach ($ch in $txt.ToCharArray()) { Post-WinMsg $script:hwnd ([OmpUiProbeWin32]::WM_CHAR) ([IntPtr][int]$ch) ([IntPtr]1) }; Start-Sleep -Milliseconds 120; break }
                Ensure-Foreground -TargetHwnd $script:hwnd
                [System.Windows.Forms.Clipboard]::SetText($txt); [System.Windows.Forms.SendKeys]::SendWait("^v"); Start-Sleep -Milliseconds 120
                try { [System.Windows.Forms.Clipboard]::Clear() } catch {}
            }
            "capture_webp" { Capture-RawPng -TargetHwnd $script:hwnd -RelFile ([string]$step.file) }
            "assert_alive" { if ($null -eq $script:proc -or $script:proc.HasExited) { throw "Expected omp-app window alive" } }
            "assert_exited" { if (-not $script:everLaunched -or ($null -ne $script:proc -and -not $script:proc.HasExited)) { throw "Expected omp-app exited" } }
            "close_graceful" { Close-OmpWindowGraceful }
            "verify_clean_exit" { Test-NoOrphanProcesses }
            default { throw "Unknown flow action: $($step.action)" }
        }
        $report.completed++
    }
    $script:flowSucceeded = $true
} catch {
    $reason = if ($LoopbackLlm) { ($_.Exception.Message -split "\r?\n")[0] } else { $_.Exception.GetType().Name }
    $reason = $reason -replace '(?i)(bearer\s+|(?:api[_-]?key|token|secret|password)\s*[:=]\s*)\S+', '$1[redacted]'
    $report.failure = "step $($report.completed + 1) $action - $($reason.Substring(0, [Math]::Min(300,$reason.Length)))"
    if ($LoopbackLlm -and $script:inspectClient) {
        try {
            $shot = [pscustomobject]@{ action = "inspect_snap"; file = "failure.webp" }
            [void](Invoke-InspectFlowStep -Step $shot -Client $script:inspectClient -TmpRoot $tmpRoot -RawDir $rawDir -ResolvedOut $resolvedOut -Shots $script:shots)
        } catch { Write-Warning "Failed to acquire diagnostic frame" }
    }
} finally {
    try { Close-OmpWindowGraceful } catch { $cleanupErrors.Add("close: $_") }
    try { Stop-LoopbackSseServer -Srv $script:loopbackSrv } catch { $cleanupErrors.Add("loopback") }
    try { Test-NoOrphanProcesses } catch { $cleanupErrors.Add("orphan: $_") }
    if ($script:everLaunched) {
        try { Assert-CleanWorkerLogs -HomeDir $tmpRoot -StderrFiles ($script:stderrFiles.ToArray()) }
        catch { $cleanupErrors.Add("logs: $_") }
    }
    if ($script:flowSucceeded -or $LoopbackLlm) {
        if (-not $script:flowSucceeded -and $script:shots.Count -gt 1) {
            $script:shots.RemoveRange(0, $script:shots.Count - 1)
        }
        try { Convert-QueuedShotsToWebp } catch { $cleanupErrors.Add("webp") }
    }
    Restore-ScopedEnv
    if (Test-Path -LiteralPath $tmpRoot) {
        try {
            $actual = (Get-Item -LiteralPath $tmpRoot -Force)
            if ($actual.Parent.FullName -ne (Get-Item -LiteralPath $baseTemp).FullName -or $actual.Name -ne "omp-ui-qa-$runId" -or $actual.LinkType) {
                throw "unexpected temporary path"
            }
            try { Remove-Item -LiteralPath $actual.FullName -Recurse -Force -ErrorAction Stop }
            catch { Start-Sleep -Milliseconds 250; Remove-Item -LiteralPath $actual.FullName -Recurse -Force -ErrorAction Stop }
        } catch { $cleanupErrors.Add("temp_cleanup") }
    }
    if ($hasMutex) { [void]$mutex.ReleaseMutex() }; $mutex.Dispose()
}
try {
    if ((Invoke-QaHelper identity $identityArgs) -cne $candidate) { $cleanupErrors.Add("candidate changed") }
} catch { $cleanupErrors.Add("candidate unavailable") }
$report.cleanup_errors = $cleanupErrors.ToArray()
$report.shots = @($script:shots | Where-Object { Test-Path -LiteralPath $_.dst } | ForEach-Object { $_.dst })
$report.seconds = [Math]::Round($timer.Elapsed.TotalSeconds, 2)
if ($script:flowSucceeded -and $cleanupErrors.Count -eq 0 -and $report.completed -eq $report.planned) { $report.result = "passed" }
$summary = Join-Path $resolvedOut "summary.json"
$report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $summary -Encoding UTF8
Write-Host "[$($report.result)] $track $($flow.name)/$Section $($report.completed)/$($report.planned) steps, $($report.shots.Count) WebP. $summary"
if ($report.result -ne "passed") { throw "$($report.failure) $($cleanupErrors -join ' | ')" }
