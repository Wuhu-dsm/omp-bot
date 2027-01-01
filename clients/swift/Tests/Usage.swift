import AppKit
import OmpClient

@MainActor
func usageChecks(_ body: Workspace, _ action: String) async throws -> [Any] {
    if action == "stall" {
        let run = try JSONDecoder().decode(Run.self, from: Data(#"{"id":"run","conversation":"a","seq":1,"state":"running"}"#.utf8))
        let view = body.connectionLine
        var frames = [Bool]()
        let start = ContinuousClock.now
        func sample(_ second: Int, _ bytes: Int, _ active: Run? = nil) {
            view.update(active, bytes: bytes, now: start.advanced(by: .seconds(second)))
            frames.append(!view.isHidden)
        }
        sample(0, 0, run)
        frames.removeAll()
        sample(59, 0, run)
        sample(60, 0, run)
        try check(!view.title.stringValue.isEmpty, "stalled without stage")
        sample(61, 5, run)
        sample(120, 5, run)
        sample(121, 5, run)
        sample(122, 0)
        sample(200, 0, run)
        _ = body.handle(key(37, "l", .option))
        try check(!body.status.usage.isPresented, "Alt+L opened usage")
        return frames
    }
    let json = #"{"model":"loopback","capacity":128000,"threshold":96000,"used":32000,"categories":[31,0,0,0,0,31969],"input":300,"output":100,"cacheRead":100,"cacheWrite":0,"total":500,"cost":0.25,"missing":0}"#
    let legacy = try JSONDecoder().decode(UsageReport.self, from: Data(json.utf8))
    let detail = #"{"tokens":[31,0,0,0,0,31969,0,0,0,0],"reserve":32000,"free":64000}"#
    let measured = String(json.dropLast()) + #","context":"# + detail + "}"
    let report = try JSONDecoder().decode(UsageReport.self, from: Data(measured.utf8))
    let status = body.status, meter = status.usage
    let ready = try ShellChecks.state()
    body.update(ready)
    try check(status.model.value == "用量" && status.usageButton.accessibilityLabel() == "查看用量 · loopback" &&
              status.usageButton.toolTip == status.usageButton.accessibilityLabel(), "duplicate model or missing accessible usage")
    let memory = status.memory.subviews.compactMap { $0 as? NSTextField }.first
    try check(memory?.font?.pointSize == 12 && status.memory.value.hasSuffix("宿主 待机"), "memory label is not secondary")
    status.update(ready.service, connected: false)
    try check(status.model.value.contains("未连接") && status.memory.value.hasSuffix("宿主 未连接") &&
              status.usageButton.toolTip?.contains("loopback") == false, "stale host after disconnect")
    status.update(try ShellChecks.state(false).service, connected: true)
    try check(status.model.value.contains("未配置"), "missing setup state")
    let stopping = try JSONDecoder().decode(ServiceInfo.self, from: Data(
        #"{"configured":true,"running":true,"active":1,"model":"loopback","stopping":true}"#.utf8))
    status.update(stopping, connected: true)
    body.look.toggleTheme()
    try check(status.memory.value.hasSuffix("宿主 正在停止") && memory?.textColor == body.look.palette.ink,
              "stopping status faded across themes")
    body.look.toggleTheme()
    status.update(ready.service, connected: true)
    body.layoutSubtreeIfNeeded()
    try check(status.model.value == "用量" && status.memory.value.hasSuffix("宿主 待机"), "stale reconnect state")
    status.setUsage(report, for: "a")
    try check(body.window?.makeFirstResponder(body.editor.input) == true, "editor focus before usage")
    var fetched = [Bool]()
    meter.fetch = { refresh in
        fetched.append(refresh)
        return try dashboardFixture(refresh ? 2 : 1)
    }
    var refreshes = 0
    meter.onRefresh = { refreshes += 1 }
    let more = body.strip.more
    let point = more.convert(NSPoint(x: more.bounds.midX, y: more.bounds.midY), to: body.superview)
    let hit = body.hitTest(point)
    try check(status.isHidden && status.frame.height == 0 &&
              (hit === more || hit?.isDescendant(of: more) == true),
              "usage menu unreachable or diagnostics occupy the footer")
    let count = body.subviews.count
    try ShellChecks.performSidebarOption("查看用量", in: body)
    try check(body.subviews.count > count && body.subviews.last?.frame == body.bounds,
              "usage opened an anchored popover instead of shielding the workspace")
    try check(meter.isPresented && meter.section == .overview, "usage button did not open overview")
    guard let previous = status.overlay else { throw InspectionFailure("missing usage overlay") }
    try check(previous.host.rootView.title == "模型用量" && !previous.anchored &&
              abs(previous.surface.frame.midX - body.bounds.midX) <= 1 && previous.host.frame == previous.surface.bounds,
              "usage panel was not centered or clipped its hosted content")
    try check(body.hitTest(NSPoint(x: 42, y: 40)) === previous, "usage overlay leaked a click to a chat control")
    try await ShellChecks.frame(body, "first open did not load usage") { meter.dashboard != nil }
    guard let data = meter.dashboard else { throw InspectionFailure("dashboard missing") }
    let cards = UsageFigures.cards(data)
    try check(cards.map(\.value) == [UsageFigures.left(0.21), "$0.04", "$0.02", "$0.02"]
              && cards[0].detail.hasPrefix("每月总额度") && cards[3].detail.hasSuffix("4 次请求")
              && data.providers.first?.windows.count == 3 && data.models.first?.total == 120,
              "quota minimum, pricing, peak or model data were lost")
    let heat = UsageActivity(report: data, palette: previous.host.rootView.palette, width: 920)
    try check(heat.index(at: CGPoint(x: 858, y: 39)) == 365 && heat.index(at: CGPoint(x: 858, y: 55)) == nil
              && data.days[365].level == 4 && heat.index(at: CGPoint(x: 36, y: 21)) == nil,
              "missing last activity, future day or gutter was clickable")
    let existing = previous.frame
    previous.setFrameSize(NSSize(width: 1280, height: 820))
    previous.layoutSubtreeIfNeeded()
    try check(previous.surface.frame.size == NSSize(width: 960, height: 648),
              "usage missing full overview space: \(previous.surface.frame)")
    previous.frame = existing
    body.look.setTheme(.dark)
    body.layoutSubtreeIfNeeded()
    previous.layoutSubtreeIfNeeded()
    try check(body.look.isDark && body.look.palette.panel.alphaComponent == 1, "missing dark usage fixture")
    try checkPanelCoverage(body, [previous.surface])
    meter.section = .model
    meter.refresh()
    meter.refresh()
    try await ShellChecks.frame(body, "refresh lost the latest response") { meter.dashboard?.generatedAt == 2 }
    try check(fetched == [false, true] && refreshes == 1 && meter.section == .model, "model detail lost on refresh")
    guard let current = meter.report else { throw InspectionFailure("missing usage") }
    let map = ContextMap(current)
    let gauge = ContextGauge(report: current, palette: body.look.palette)
    try check(gauge.fraction == 0.25 && gauge.label == "25%" && !gauge.atLimit && !gauge.tight,
              "context gauge used the threshold as capacity or raised a premature alert")
    try check(ContextMap.labels.count == 12 && map.amounts.count == 12,
              "context compressed ten SDK categories and room into a six-group list")
    try check(map.cells.first?.covered == [0, 5] && map.cells.first?.owner == 5, "small category unreachable")
    try check(map.cells.last?.owner == 10 && map.cells[130].owner == 11, "reserve or free reversed")
    let oldMap = ContextMap(legacy)
    try check(oldMap.amounts[5] == nil && oldMap.amounts[6] == nil && oldMap.amounts[0] == 31 &&
              oldMap.free == 64000 && oldMap.reserve == 32000, "legacy message total was guessed as a fine category")
    try contextReferenceChecks()
    try check(current.cost == 0.25 && current.output == 100 && current.total == 500, "session counters")
    var selection = ContextSelection()
    selection.toggle(0)
    try check(selection.includes(map.cells[0]) && !selection.includes(map.cells[1]), "small category could not be pinned")
    selection.track(10, inside: true)
    try check(selection.includes(map.cells[255]) && !selection.includes(map.cells[0]), "reserve did not highlight")
    selection.track(10, inside: false)
    try check(selection.index == 0, "hover erased a pin")
    selection.toggle(0)
    try check(selection.index == nil && map.fractions[10] == 0.25 && map.fractions[11] == 0.5, "track shares or unlock")
    status.closeUsage()
    try checkPanelCoverage(body, [])
    try check(meter.dashboard == nil, "account data retained on close")
    body.editor.replace("尚未发出的草稿")
    let selectionRange = NSRange(location: 2, length: 3)
    body.editor.input.setSelectedRange(selectionRange)
    meter.onContext?()
    try check(!meter.loading, "opening context read account quotas")
    previous.host.rootView.dismiss()
    guard let chart = status.overlay else { throw InspectionFailure("missing context overlay") }
    try checkPanelCoverage(body, [chart.surface])
    try check(chart.surface.radius == 25 && chart.surface.layer?.cornerRadius == 25,
              "context did not use the tool popover corners")
    let editor = body.editor.convert(body.editor.bounds, to: chart)
    let pop = chart.surface.frame
    try check(chart.anchored && pop.maxX == editor.maxX &&
              (pop.maxY == editor.minY - 8 || pop.minY == editor.maxY + 8),
              "context missed the right edge of the editor \(editor) \(pop)")
    try check(chart.expanded == nil && pop.width == 384 && chart.host.rootView.showsDetails,
              "context opened with a disclosure already expanded")
    chart.host.rootView.toggle(.distribution)
    chart.layoutSubtreeIfNeeded()
    try check(chart.expanded == .distribution && chart.surface.frame.width == 466 &&
              chart.host.rootView.expanded == .distribution, "context distribution did not widen")
    chart.host.rootView.toggle(.accounting)
    chart.layoutSubtreeIfNeeded()
    try check(chart.expanded == .accounting && chart.surface.frame.width == 384 &&
              chart.host.rootView.expanded == .accounting, "switching details left the matrix open")
    try check(body.handle(key(53, "")) && status.overlay === chart && chart.expanded == nil &&
              meter.isPresented && fetched == [false, true], "Esc closed the card or a disclosure read account data")
    try check(meter.isPresented && meter.section == .context && meter.report == report &&
              chart.host.rootView.title == "上下文" && chart.host.rootView.footer == "自动压缩阈值 75% · 缓存读取已计入输入",
              "old usage callback dismissed new context or threshold was omitted")
    try check(previous !== chart && previous.superview == nil, "reused or stale usage surface")
    let missing = measured.replacingOccurrences(of: #""missing":0"#, with: #""missing":2"#)
    status.setUsage(try JSONDecoder().decode(UsageReport.self, from: Data(missing.utf8)), for: "a")
    try check(chart.host.rootView.footer.contains("2 次请求") && chart.host.rootView.footer.contains("统计不完整"),
              "context presented a partial session as complete")
    status.setUsage(report, for: "a")
    try check(!chart.host.rootView.footer.contains("统计不完整"), "stale missing usage warning")

    let frame = chart.frame
    chart.setFrameSize(NSSize(width: 445, height: 365))
    chart.layoutSubtreeIfNeeded()
    try check(chart.bounds.contains(chart.surface.frame) && !chart.anchored && chart.host.frame == chart.surface.bounds &&
              chart.surface.radius == 20, "narrow context was hidden below the toolbar")
    chart.frame = frame
    chart.layoutSubtreeIfNeeded()
    try check(chart.host.rootView.dark == body.look.isDark, "context theme mismatch")
    let old = chart.host.rootView.dark
    body.look.toggleTheme()
    try check(chart.host.rootView.dark != old && chart.host.rootView.palette.ink == body.look.palette.ink,
              "changing appearance left context on its old theme")
    body.look.toggleTheme()
    body.window?.makeFirstResponder(nil)
    try check(body.handle(key(53, "")) && !meter.isPresented && status.overlay == nil &&
              body.window?.firstResponder === body.editor.input && body.editor.input.string == "尚未发出的草稿" &&
              body.editor.input.selectedRange() == selectionRange, "Esc lost the draft, selection or editor focus")
    body.editor.replace("")
    try checkPanelCoverage(body, [])
    body.look.setTheme(.light)
    status.showUsage()
    let counts = try JSONDecoder().decode(PredictionUsage.self, from: Data(
        #"{"input":3,"output":4,"cacheRead":0,"cacheWrite":0,"total":7,"cost":0.5}"#.utf8))
    meter.account(counts)
    meter.account(counts)
    status.setUsage(report, for: "a")
    try check(meter.prediction?.total == 14 && meter.prediction?.cost == 1 && meter.report?.total == 500,
              "refresh duplicated suggestions or included them in main usage")
    status.setUsage(nil, for: "b")
    try check(meter.prediction == nil, "suggestion report crossed conversations")
    try check(meter.report == nil && !meter.isPresented, "previous report visible")
    meter.onContext?()
    guard let empty = status.overlay else { throw InspectionFailure("missing context empty state") }
    let unknown = ContextGauge(report: meter.report, palette: body.look.palette)
    try check(unknown.fraction == nil && unknown.label == "未知" && !unknown.atLimit &&
              !empty.host.rootView.showsDetails, "empty context fabricated a usage segment")
    for width: CGFloat in [440, 920] {
        empty.setFrameSize(NSSize(width: width, height: 480))
        empty.layoutSubtreeIfNeeded()
        let host = empty.host
        try check(empty.surface.frame.width == 384 && empty.surface.radius == 20 &&
                  host.frame == empty.surface.bounds && empty.bounds.contains(empty.surface.frame),
                  "empty context must use the compact information card at \(width)")
        let content = host.bounds.insetBy(dx: 0, dy: 52)
        let ink = try ShellChecks.inkBounds(host, in: content)
        try check(ink.width > 40 && ink.width < 150 && ink.height > 7 &&
                  abs(ink.midX - content.width / 2) <= 2 && abs(ink.midY - content.height / 2) <= 3,
                  "context empty state is not centered \(ink) in \(content.size)")
    }
    guard let chrome = body.editor.superview as? WorkspaceChrome else { throw InspectionFailure("missing workspace") }
    for mode in [DesktopTheme.Mode.dark, .light] {
        body.look.setTheme(mode)
        for width in [640, 1160] {
            ShellChecks.resize(body, width, 760)
            empty.frame = body.bounds
            empty.layoutSubtreeIfNeeded()
            try checkPanelCoverage(body, [empty.surface])
        }
    }
    body.look.toggleTransparency()
    empty.layoutSubtreeIfNeeded()
    try check(chrome.layer?.mask == nil, "context cutout on solid surface")
    body.look.toggleTransparency()
    empty.layoutSubtreeIfNeeded()
    try checkPanelCoverage(body, [empty.surface])
    status.closeUsage()
    try check(chrome.layer?.mask == nil && body.window?.firstResponder === body.editor.input, "stale context mask or focus")
    return [map.free, map.reserve, map.cells.count, current.cacheRate ?? -1, current.model, meter.notice ?? ""]
}

private func dashboardFixture(_ stamp: Int) throws -> UsageDashboard {
    let date = DateFormatter()
    date.locale = Locale(identifier: "en_US_POSIX")
    date.timeZone = TimeZone(secondsFromGMT: 0)
    date.dateFormat = "yyyy-MM-dd"
    let start = date.date(from: "2025-12-29")!
    let days = (0...365).map { i in
        let day = date.string(from: start.addingTimeInterval(Double(i) * 86400))
        let active = i == 365 || i == 291
        return #"{"day":"\#(day)","level":\#(active ? 4 : 0),"cost":\#(active ? 0.02 : 0),"requests":\#(active ? 4 : 0)}"#
    }
    let data = #"""
    {"generatedAt":\#(stamp),"partial":false,"quotaStatus":"available","priced":true,
     "providers":[{"provider":"kimi-code","name":"Kimi Code (China)","windows":[
      {"label":"5h limit","fraction":0,"resetAt":\#(stamp + 6300000)},
      {"label":"Monthly total","fraction":0.21,"resetAt":\#(stamp + 2181600000)},
      {"label":"Monthly code","fraction":0.209,"resetAt":\#(stamp + 2181600000)}]}],
     "days":[\#(days.joined(separator: ","))],"busiest":\#(days[365]),
     "activeDays":2,"longestStreak":1,"totalCost":0.04,"monthCost":0.02,"totalRequests":8,"monthRequests":4,
     "models":[{"provider":"kimi-code","model":"kimi-3.2-flash","requests":8,
       "input":60,"output":30,"cacheRead":20,"cacheWrite":10,"total":120,"missing":0,"cost":0.04}]}
    """#
    return try JSONDecoder().decode(UsageDashboard.self, from: Data(data.utf8))
}

@MainActor
private func contextReferenceChecks() throws {
    // Same distribution as the approved 272K example, independent of the provider fixture.
    let reference = """
    {"model":"example","capacity":272000,"threshold":231200,"used":25000,"categories":[5100,6300,0,1900,3100,8600],
     "input":4200,"output":4100,"cacheRead":14200,"cacheWrite":0,"total":22500,"cost":0.042,"missing":0,
     "context":{"tokens":[5100,1900,3100,6300,0,3000,126,530,1400,3544],"reserve":40800,"free":206200}}
    """
    let report = try JSONDecoder().decode(UsageReport.self, from: Data(reference.utf8))
    let map = ContextMap(report)
    try check(ContextMap.labels == ["系统提示", "指令文件", "技能", "内置工具", "自定义工具", "用户与开发者消息",
              "助手回复", "助手思考", "工具调用", "工具输出", "自动压缩预留", "可用空间"], "missing or shuffled sections")
    try check(map.amounts.compactMap { $0 } == [5100,1900,3100,6300,0,3000,126,530,1400,3544,40800,206200],
              "SDK category order or precision lost")
    try check(map.cells[4].covered == [0, 1] && map.cells[4].owner == 0 &&
              map.cells[18].covered == [5, 6, 7, 8] && map.cells[18].owner == 7, "cross-category fractions lost")
    try check(map.cells[217].covered == [11, 10] && map.cells[217].owner == 11 && map.cells[218].owner == 10,
              "reserve starts at wrong point")
    try check(map.caption(nil).0 == "已用上下文 · 25,000" && map.caption(nil).1 == "每格约 1,063 Token" &&
              map.caption(9).0 == "工具输出 · 3,544", "inexact grid caption or per-square rounding")
    try check(map.share(126) == "<0.1%" && map.share(0) == "0%" && map.share(25000) == "9.2%" &&
              map.share(40800) == "15%" && map.share(206200) == "75.8%", "reference percent precision")
    try check([126, 5100, 25000, 272000, 206200, 1000000].map(ContextMap.short) ==
              ["126", "5.1k", "25k", "272k", "206.2k", "1M"], "summary abbreviations")
    try check(map.metrics.map { $0.1 } == ["$0.042", "22,500", "18,400", "4,100", "77.2%"],
              "session totals or cache accounting")
}
