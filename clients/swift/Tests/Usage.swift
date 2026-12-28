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
    let report = try JSONDecoder().decode(UsageReport.self, from: Data(json.utf8))
    let status = body.status, meter = status.usage
    body.update(try ShellChecks.state())
    status.setUsage(report, for: "a")
    try check(body.window?.makeFirstResponder(body.editor.input) == true, "editor focus before usage")
    var refreshes = 0
    meter.onRefresh = { refreshes += 1 }
    let target = status.model.frame
    try check(status.hitTest(NSPoint(x: target.midX, y: target.midY + status.frame.minY)) === status.usageButton,
              "usage button covered by a label")
    status.usageButton.performClick(nil)
    try check(meter.isPresented && meter.section == .overview, "usage button did not open overview")
    meter.section = .model
    meter.onRefresh?()
    try check(refreshes == 1 && meter.section == .model, "model detail lost on refresh")
    meter.section = .context
    guard let current = meter.report else { throw InspectionFailure("missing usage") }
    let map = ContextMap(current)
    try check(map.cells.first?.covered == [0, 5] && map.cells.first?.owner == 5, "small category unreachable")
    try check(map.cells.last?.owner == 7, "reserve not mapped")
    try check(current.cost == 0.25 && current.output == 100 && current.total == 500, "session counters")
    let previous = status.popover
    guard let oldDelegate = previous.delegate else { throw InspectionFailure("missing popover delegate") }
    let delayed = Notification(name: NSPopover.didCloseNotification, object: previous)
    status.closeUsage()
    status.showUsage(.context)
    oldDelegate.popoverDidClose?(delayed)
    try check(meter.isPresented && meter.section == .context && meter.report == report,
              "old popover close dismissed new context")
    try check(previous !== status.popover && previous.delegate == nil, "reused popover or stale delegate")
    body.window?.makeFirstResponder(nil)
    try check(body.handle(key(53, "")) && !meter.isPresented && !status.popover.isShown &&
              body.window?.firstResponder === body.editor.input, "Esc did not close and restore the editor")
    status.showUsage()
    status.setUsage(nil, for: "b")
    try check(meter.report == nil && !meter.isPresented, "previous report visible")
    return [map.free, map.reserve, map.cells.count, current.cacheRate ?? -1, current.model, meter.notice ?? ""]
}
