# Transcript links, isolated preview observation and WebP capture for ui_probe.ps1.

Set-StrictMode -Version Latest

function Get-TranscriptLinkTap($Client, [string]$Label) {
    # Rune exposes a Markdown span's URL as its key. Only a real tap can activate the span.
    $link = Get-StableInspectNode $Client @{ within = "transcript-area"; role = "link"; label = $Label }
    $scope = Invoke-InspectRpc -Client $Client -Method "find" -Params @{ key = "transcript-area" }
    if (-not $scope.matched) { throw "Missing transcript for link: $Label" }
    $l, $t, $width, $height = $link.match.rect
    $left, $top, $w, $h = $scope.match.rect
    $x = $l + $width / 2; $y = $t + $height / 2
    if ($width -le 0 -or $height -le 0 -or $x -lt $left -or $x -ge $left + $w -or $y -lt $top -or $y -ge $top + $h) {
        throw "Link outside transcript: $Label"
    }
    Write-Host "[INSPECT] link=$Label rect=$($link.match.rect)"
    return @{ type = "tap"; x = $x; y = $y }
}

function Assert-ConversationPhoto {
    param($Client, [string]$TmpRoot, [ValidateSet("queue", "sent", "restored")][string]$State)
    if ($State -eq "queue") {
        $selector = @{ within = "queue-card"; key = "queue-photo-1" }
    } else {
        $key = Invoke-QaHelper photo @($TmpRoot)
        if ($State -eq "sent") { $script:sentPhotoKey = $key }
        elseif ($script:sentPhotoKey -cne $key) { throw "Photo block changed after restart" }
        $selector = @{ within = "transcript-area"; key = $key; role = "button"; label = "放大图片" }
    }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    [void](Invoke-InspectRpc -Client $Client -Method "wait" -Params @{ key = $selector.key; timeout = 5.0 })
    $photo = Get-StableInspectNode $Client $selector
    $scope = Invoke-InspectRpc -Client $Client -Method "find" -Params @{ key = $selector.within }
    if ($scope.total -ne 1) { throw "Missing photo viewport for $State" }
    $left, $top, $w, $h = $scope.match.rect
    $x, $y, $width, $height = $photo.match.rect
    if ($width -le 0 -or $height -le 0 -or $x -lt $left -or $y -lt $top -or
            $x + $width -gt $left + $w -or $y + $height -gt $top + $h) {
        throw "Photo not fully visible for $State"
    }
    if ($State -eq "queue") {
        # R8 .q-thumb is 27 by 27 logical pixels. Allow one pixel of layout rounding.
        if ([Math]::Abs($width - 27) -gt 1 -or [Math]::Abs($height - 27) -gt 1) {
            throw "Mixed queue thumbnail is ${width}x${height}"
        }
        $unexpected = @{ within = "queue-card"; key = "queue-photo-0" }
    } else {
        if ([Math]::Abs($width - 150) -gt 1 -or [Math]::Abs($height - 114) -gt 1) {
            throw "Single photo unexpectedly resized to $($width)x$height"
        }
        $unexpected = @{ within = "transcript-area"; text = "图片暂不可用" }
    }
    $wrong = Invoke-InspectRpc -Client $Client -Method "find" -Params $unexpected
    if ($wrong.total -ne 0) { throw "Wrong photo row or placeholder for $State" }
    Write-Host "[INSPECT] photo $State ${width}x${height} visible in $($watch.ElapsedMilliseconds)ms"
}

function Get-InspectGroup($Client, [string[]]$Keys) {
    # Sample one presented frame. Never persist the tree or its conversation.
    $snapshot = Invoke-InspectRpc -Client $Client -Method "tree"
    $group = @{}
    foreach ($node in $snapshot.tree.elements) {
        if ($null -eq $node.PSObject.Properties["key"] -or $node.key -cnotin $Keys) { continue }
        if ($null -ne $node.PSObject.Properties["exiting"] -and $node.exiting) { continue }
        if ($group.ContainsKey($node.key)) { throw "Duplicate key in sampled group" }
        $group[$node.key] = $node
    }
    if ($group.Count -ne $Keys.Count) { throw "Only $($group.Count)/$($Keys.Count) required elements mounted" }
    return $group
}

function Assert-PrototypeLayout($Client, [ValidateSet("commands", "errors")][string]$Layout) {
    if ($Layout -eq "commands") {
        $keys = @(foreach ($i in 0..9) { "completion-item-$i"; "command-icon-$i" })
        $group = Get-InspectGroup $Client $keys
        $commands = [Collections.Generic.HashSet[string]]::new()
        foreach ($i in 0..9) {
            $row = $group["completion-item-$i"]
            $icon = $group["command-icon-$i"]
            if (-not $row.label.StartsWith("/") -or -not $commands.Add($row.label)) {
                throw "Command $i must have a distinct slash-command label"
            }
            $left, $top, $width, $height = $row.rect
            $x, $y, $w, $h = $icon.rect
            if (-not $icon.path.StartsWith($row.path + "/") -or $width -le 0 -or
                    [Math]::Abs($height - 32) -gt 1 -or
                    [Math]::Abs($w - 15) -gt 1 -or [Math]::Abs($h - 15) -gt 1 -or $icon.opacity -le 0 -or
                    $x -lt $left -or $x -ge $left + 18 -or
                    [Math]::Abs(($y + $h / 2) - ($top + $height / 2)) -gt 1) {
                throw "Command $i expected a centered 15px icon at the left of a 32px row"
            }
        }
        Write-Host "[INSPECT] 10 command rows with 15px icons"
        return
    }
    $keys = @("attachment-preview-0", "attachment-error-2", "attachment-error-3", "dismiss-attachment-error")
    $group = Get-InspectGroup $Client $keys
    $prev = $group[$keys[0]].rect
    foreach ($i in 1..2) {
        $node = $group[$keys[$i]]
        if ($node.label -match '[\\/]') { throw "Unexpected path in failure capsule" }
        $x, $y, $w, $h = $node.rect
        if ($x -lt $prev[0] + $prev[2] -or $w -le 0 -or $h -le 0 -or $h -gt 46 -or
                [Math]::Abs(($y + $h / 2) - ($prev[1] + $prev[3] / 2)) -gt 1 -or
                $group["dismiss-attachment-error"].rect[1] -ge $y) {
            throw "Expected ordered attachment capsules below the failure notice"
        }
        $prev = $group[$keys[$i]].rect
    }
    Write-Host "[INSPECT] valid attachment and two numbered error capsules in order"
}

function Get-GalleryGeometry($Client, [string[]]$Ids, [bool]$Hover) {
    $gallery = "read-gallery-" + $Ids[0]
    $keys = @("transcript-area", $gallery) + @(foreach ($id in $Ids) { "photo-$id"; "thumb-$id" })
    $group = Get-InspectGroup $Client $keys
    $scope = $group["transcript-area"]
    $left, $top, $width, $height = $scope.rect
    if (-not $group[$gallery].path.StartsWith($scope.path + "/")) { throw "Gallery outside transcript" }
    $rects = @()
    $scales = @()
    foreach ($i in 0..4) {
        $tile = $group["photo-" + $Ids[$i]]
        $thumb = $group["thumb-" + $Ids[$i]]
        if (-not $tile.path.StartsWith($group[$gallery].path + "/") -or
                -not $thumb.path.StartsWith($tile.path + "/") -or $tile.role -ne "button" -or
                -not $tile.label.Contains("放大图片") -or -not $tile.focusable -or $tile.inert -or
                $null -eq $tile.PSObject.Properties["clips"] -or -not $tile.clips) {
            throw "Gallery tile $($i + 1) must clip its own image and be interactive"
        }
        $x, $y, $w, $h = $tile.rect
        $zoom = if ($Hover -and $i -eq 2) { 1.075 } else { 1.0 }
        if ($w -le 0 -or $h -le 0 -or $x -lt $left -or $y -lt $top -or
                $x + $w -gt $left + $width -or $y + $h -gt $top + $height -or
                [Math]::Abs($w - 0.75 * $h) -gt 1) {
            throw "Gallery tile $($i + 1) outside transcript or not 3:4 ($($w)x$h)"
        }
        if ($i -gt 0 -and ([Math]::Abs($w - $first[2]) -gt 1 -or [Math]::Abs($h - $first[3]) -gt 1 -or
                [Math]::Abs($y - $first[1]) -gt 1 -or [Math]::Abs($x - $right - 3) -gt 1)) {
            throw "Gallery must be one equal-size row with 3px gaps"
        }
        if ($i -eq 0) { $first = $tile.rect }
        $right = $x + $w
        $ix, $iy, $iw, $ih = $thumb.rect
        # Rune exposes transformed bounds. Compare both axes to the fixed, clipped tile.
        $scale = [Math]::Round($iw / $w, 4)
        $scales += $scale
        if ([Math]::Abs($iw / $w - $zoom) -ge 0.006 -or [Math]::Abs($ih / $h - $zoom) -ge 0.006 -or
                $thumb.opacity -le 0 -or
                [Math]::Abs(($ix + $iw / 2) - ($x + $w / 2)) -gt 1 -or
                [Math]::Abs(($iy + $ih / 2) - ($y + $h / 2)) -gt 1) {
            throw "Gallery image $($i + 1) expected centered scale $zoom, got $scale ($($iw)x$ih inside $($w)x$h)"
        }
        $rects += $tile.rect
    }
    return @{ bounds = $rects -join ","; scales = $scales -join ","; size = "$($first[2])x$($first[3])" }
}

function Assert-ConversationGallery {
    param($Client, [string]$TmpRoot, [ValidateSet("gallery", "hover", "leave", "open", "closed")][string]$State)
    if ($State -eq "gallery") {
        $script:galleryIds = Invoke-QaHelper gallery @($TmpRoot) | ConvertFrom-Json
        if ($script:galleryIds.Count -ne 5) { throw "Expected five stored images" }
        Write-Host "[M2] gallery requests=9 images=6 gallery-blocks=5"
        foreach ($id in $script:galleryIds) {
            [void](Invoke-InspectRpc -Client $Client -Method "wait" -Params @{ key = "thumb-$id"; timeout = 5.0 })
        }
    }
    $center = "photo-" + $script:galleryIds[2]
    $selector = @{ key = $center; within = "transcript-area"; role = "button"; label = "放大图片" }
    if ($State -eq "closed") {
        $returned = Get-StableInspectNode $Client $selector
        if (-not $returned.match.focused) { throw "Closing gallery did not restore focus to the third image" }
        Write-Host "[INSPECT] gallery closed, focus returned to third image"
        return
    }
    if ($State -in "gallery", "leave") { $selector = @{ key = "composer-input" } }
    $target = Get-StableInspectNode $Client $selector
    $x, $y, $w, $h = $target.match.rect
    if ($w -le 0 -or $h -le 0) { throw "Invalid gallery pointer target bounds" }
    $kind = if ($State -eq "open") { "tap" } else { "move" }
    $pointer = @{ type = $kind; x = $x + $w / 2; y = $y + $h / 2 }
    $params = @{ events = @($pointer); awaitFrame = $true; paced = $false }
    [void](Invoke-InspectRpc -Client $Client -Method "input" -Params $params)
    if ($State -eq "open") { return }

    $watch = [Diagnostics.Stopwatch]::StartNew()
    $last = ""; $since = 0; $reason = "no stable sample"
    do {
        try {
            $layout = Get-GalleryGeometry $Client $script:galleryIds ($State -eq "hover")
            if ($State -ne "gallery" -and $layout.bounds -cne $script:galleryBounds) {
                throw "Gallery outer frames moved during $State"
            }
            $sample = $layout.bounds + ";" + $layout.scales
            if ($sample -cne $last) { $last = $sample; $since = $watch.ElapsedMilliseconds }
            if ($watch.ElapsedMilliseconds - $since -ge 300) {
                if ($State -eq "gallery") { $script:galleryBounds = $layout.bounds }
                Write-Host "[INSPECT] gallery $State cell=$($layout.size) scales=$($layout.scales) stable>=300ms"
                return
            }
        } catch [System.Management.Automation.RuntimeException] {
            if ($_.Exception.Message -notlike "Gallery *") { throw }
            $last = ""
            $reason = $_.Exception.Message
        }
        Start-Sleep -Milliseconds 50
    } while ($watch.ElapsedMilliseconds -lt 5000)
    throw "Gallery $State did not settle: $reason"
}

function Get-PreviewResources([string]$TmpRoot) {
    $browsers = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object {
        $_.CommandLine -and $_.CommandLine.Contains($TmpRoot, [StringComparison]::OrdinalIgnoreCase)
    })
    $profiles = @(Get-ChildItem -LiteralPath (Join-Path $TmpRoot "tmp") -Directory -Filter "omp-preview-*")
    return @{ browsers = $browsers.Count; profiles = $profiles.Count }
}

function Get-PreviewContent([IntPtr]$Child, [string]$Title) {
    # Query only a child of the isolated app. No CDP, injected script, IPC or network for local documents.
    try {
        $root = [Windows.Automation.AutomationElement]::FromHandle($Child)
        $rects = @()
        foreach ($name in @($Title, "城市观测图标", "已载入脚本、样式和图片")) {
            $condition = [Windows.Automation.PropertyCondition]::new(
                [Windows.Automation.AutomationElement]::NameProperty, $name)
            $node = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
            if ($null -eq $node -or $node.Current.IsOffscreen) { return "" }
            $rect = $node.Current.BoundingRectangle
            if ($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0) { return "" }
            $rects += $rect.ToString()
        }
        return "$Child/$($rects -join '/')"
    } catch [Windows.Automation.ElementNotAvailableException] { return "" }
}

function Assert-PreviewWindow {
    param([ValidateSet("open", "closed")][string]$State, [string]$TmpRoot, [string]$Page)
    if ($script:hwnd -eq [IntPtr]::Zero) { throw "Missing isolated app HWND" }
    Add-Type -AssemblyName UIAutomationClient
    $title = if ($Page -eq "session") { "会话内观测报告" } else { "夜间观测报告" }
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    $last = ""; $stable = 0
    do {
        $script:previewChildren = [Collections.Generic.List[IntPtr]]::new()
        $cb = [OmpUiProbeWin32+EnumWindowsProc]{
            param([IntPtr]$h, [IntPtr]$lp)
            if ([OmpUiProbeWin32]::IsWindowVisible($h)) {
                $name = New-Object System.Text.StringBuilder 128
                [void][OmpUiProbeWin32]::GetClassName($h, $name, $name.Capacity)
                if ($name.ToString() -match '^(Chrome_WidgetWin_|Chrome_RenderWidgetHostHWND|WebView2)') {
                    $script:previewChildren.Add($h)
                }
            }
            return $true
        }
        [void][OmpUiProbeWin32]::EnumChildWindows($script:hwnd, $cb, [IntPtr]::Zero)
        $resources = Get-PreviewResources $TmpRoot
        $sample = ""
        if ($State -eq "closed") {
            if (-not $script:previewChildren.Count -and -not $resources.browsers -and -not $resources.profiles) {
                $sample = "closed"
            }
        } elseif ($resources.browsers -gt 0 -and $resources.profiles -eq 1) {
            $ready = Select-String -Quiet -SimpleMatch -Pattern '"/m2-ready"' -LiteralPath (Join-Path $TmpRoot "observations.jsonl")
            if ($ready -and $Page -ne "online") { throw "Unexpected HTTP navigation from a local document" }
            if ($ready -or $Page -ne "online") {
                foreach ($child in $script:previewChildren) {
                    $sample = Get-PreviewContent $child $title
                    if ($sample) { break }
                }
            }
        }
        $stable = if (-not $sample) { 0 } elseif ($last -eq $sample) { $stable + 1 } else { 1 }
        $last = $sample
        if ($stable -ge 3) {
            Write-Host "[INSPECT] WebView $State $Page stable=$stable processes=$($resources.browsers) profiles=$($resources.profiles)"
            return
        }
        Start-Sleep -Milliseconds 120
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "WebView expected $State $Page, children=$($script:previewChildren.Count) processes=$($resources.browsers) profiles=$($resources.profiles) ready-samples=$stable"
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
            if ($InputMode -eq "message") { throw "PrintWindow failed for isolated HWND" }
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
