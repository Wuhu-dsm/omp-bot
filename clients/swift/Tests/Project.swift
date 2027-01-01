import AppKit
import OmpClient
import SwiftUI
import WebKit

@MainActor
func projectWindow(_ action: String, root: URL, assets: URL) async throws -> Any {
    let defaults = DesktopDefaults(root: root)
    let theme = try DesktopAppearance(directory: assets, defaults: defaults)
    let client = ChatWindow(look: theme, root: root, defaults: defaults, workspace: root.appendingPathComponent("workspace"),
                            branch: "演示", prepare: {})
    defer { client.window.close() }
    try await client.open()
    try await client.session.select("main")
    let body = client.body, input = body.editor.input, menu = body.completions
    try check(client.window.makeFirstResponder(input) && !client.window.isVisible, "offscreen input not ready")
    func type(_ text: String) { input.insertText(text, replacementRange: input.selectedRange()) }
    func tap(_ code: UInt16, _ mods: NSEvent.ModifierFlags = []) throws {
        try check(body.handle(key(code, "", mods)), "ignored project shortcut \(code)")
    }
    try await wait { menu.modelsMenu.options.count == 3 }
    if action == "usage-details" {
        let status = body.status, meter = status.usage
        status.usageButton.performClick(nil)
        try await wait { meter.dashboard != nil }
        guard let report = meter.dashboard, let first = report.details else { throw InspectionFailure("missing details") }
        guard let limit = first.accountQuotas?.first?.report?.limits.first,
              let remaining = limit.remaining, let duration = limit.durationMs, let reset = limit.resetAt else {
            throw InspectionFailure("missing negotiated usage")
        }
        meter.refresh()
        try await wait { !meter.loading }
        let clearedOnError = meter.failed && meter.dashboard == nil
        status.closeUsage()
        status.usageButton.performClick(nil)
        try await wait { meter.dashboard != nil }
        try check(!meter.failed && meter.dashboard?.details?.accountQuotas?.first?.report?.limits.first?.remaining == remaining,
                  "reopening after a failed refresh did not reload the provider")
        meter.refresh()
        try await wait { !meter.loading }
        guard let refreshed = meter.dashboard, refreshed.details != nil, refreshed.details?.accountQuotas?.first?.report == nil else {
            throw InspectionFailure("stale quota after refresh")
        }
        status.closeUsage()
        try check(meter.dashboard == nil, "quota retained after closing")
        let columns = refreshed.models.map(UsageFigures.counts)
        return [first.timeZone, limit.unit, remaining, duration, reset, refreshed.quotaStatus,
                clearedOnError, columns, UsageFigures.total(refreshed.models)] as [Any]
    }
    if action == "project-usage" { return try await inspectProjectUsage(client) }
    if action == "project-reply" { return try await inspectProjectReply(client) }
    if action == "project-panels" { return try await inspectSettingsPanels(client) }
    if action == "project-quick" {
        type("已保留的草稿")
        body.editor.bar.rootView.choose?()
        try check(body.shortcuts == nil, "composer opened the centered settings list")
        return try await inspectQuickPicker(client)
    }
    if action == "project-choice" {
        type("前文 ^")
        let origin = input.selectedRange()
        try check(menu.rows.map(\.value) == ["first", "second", "opaque"], "registry choices missing")
        try tap(123, .shift)
        try check(menu.rows[0].status.contains("低"), "Shift-left failed to change current candidate")
        try tap(125)
        try tap(124, .shift)
        try check(menu.rows[1].status.contains("高") && menu.rows[0].status.contains("低"), "per-row preview collided")
        try tap(53)
        try check(menu.modelsMenu.once == nil && input.string == "前文 ^" && input.selectedRange() == origin,
                  "escape wrote a choice or replaced draft")
        input.deleteBackward(nil)
        type("^second")
        try tap(124, .shift)
        try tap(36)
        let badge = body.editor.bar.rootView.model
        try check(menu.modelsMenu.once?.model == "second" && badge.contains("清风") && badge.contains("高") && badge.contains("本轮"),
                  "temporary model absent from bar")
        let draft = input.string
        body.editor.replace("")
        try check(menu.modelsMenu.once == nil && body.editor.bar.rootView.model.contains("星河"), "temporary model stuck")
        body.editor.bar.rootView.choose?()
        try tap(125)
        try tap(124, .shift)
        try tap(53)
        try check(client.window.firstResponder === input && body.editor.bar.rootView.model.contains("星河"),
                  "cancelled picker changed session")
        body.editor.bar.rootView.choose?()
        guard let panel = body.quickPicker else { throw InspectionFailure("model picker missing") }
        panel.search.stringValue = "清风"
        panel.controlTextDidChange(Notification(name: .init("changed")))
        try tap(124, .shift)
        try tap(36)
        try await wait { body.editor.bar.rootView.model.contains("清风") && body.editor.bar.rootView.model.contains("高") }
        try check(menu.modelsMenu.source == "会话", "source not shown")
        let editor = body.editor, settled = editor.bar.rootView
        var interim = [(String, String?, ComposerPermission, SendPresentation)]()
        let changed = client.session.onChange
        client.session.onChange = {
            changed?()
            if body.state.selected == "late" {
                let next = editor.bar.rootView
                interim.append((next.model, next.badge.provider, next.permission, editor.sendPresentation))
            }
        }
        defer { client.session.onChange = changed }
        body.sidebar.onSelect?("late")
        try await wait { FileManager.default.fileExists(atPath: root.appendingPathComponent("late-request").path) }
        try check(interim.count >= 2 && interim.allSatisfy {
            $0.0 == settled.model && $0.1 == settled.badge.provider &&
                $0.2 == settled.permission && $0.3 == .send
        }, "switch rendered intermediate model, permission or lock: \(interim)")
        try check(editor.holdingSessionTools && !editor.send.isEnabled && editor.send.actionID == "late",
                  "late selection could send with the previous model")
        body.sidebar.onSelect?("main")
        try await wait { body.state.selected == "main" && !editor.holdingSessionTools &&
            !body.state.loading && menu.modelsMenu.sessionModel != nil }
        guard let link = client.session.connection else { throw InspectionFailure("lost selection") }
        // The peer writes main, then the held stale response, before serving this read.
        let chosen = try await link.models("main")
        try check(body.state.selected == "main" && body.editor.bar.rootView.model.contains("清风")
                  && menu.modelsMenu.sessionModel == chosen.model,
                  "late model response changed another conversation")
        try check(input.string == draft, "switch did not restore the original draft")
        input.setSelectedRange(NSRange(location: 0, length: input.string.utf16.count))
        type("切换前草稿")
        try check(input.string == "切换前草稿", "failed to enter reset draft")
        for code: UInt16 in [53, 36] {
            try check(menu.modelsMenu.canReset, "reset appeared cancelled but override was cleared")
            body.editor.bar.rootView.choose?()
            guard let panel = body.quickPicker else { throw InspectionFailure("no model reset") }
            panel.search.stringValue = "恢复项目默认"
            panel.controlTextDidChange(Notification(name: .init("changed")))
            try tap(code)
            if code == 53 {
                try check(panel.search.stringValue.isEmpty && body.quickPicker === panel, "escape failed to clear query")
                try tap(code)
            }
            try check(input.string == "切换前草稿", "reset discarded draft")
        }
        try await wait { menu.modelsMenu.sessionModel == "first" && body.editor.modelReady }
        try check(!menu.modelsMenu.canReset && menu.modelsMenu.source == "项目",
                  "missing restored source or duplicate reset")
        return [draft, chosen.items.first { $0.id == chosen.model }?.title ?? "", chosen.effort ?? "",
                menu.modelsMenu.sessionModel ?? ""]
    }
    body.editor.addFiles([root.appendingPathComponent("draft.png")])
    await body.editor.pendingRead?.value
    let shelf = body.editor.attachments
    guard let image = shelf.images.first else { throw InspectionFailure("valid draft image rejected") }
    let draft = input.string
    var choices = [String]()
    for id in ["second", "opaque", "first"] {
        type(" ^" + id)
        try tap(36)
        guard let selected = menu.modelsMenu.once?.model else { throw InspectionFailure("candidate not selected") }
        choices.append(selected)
        let supported = id == "first"
        try check(input.string.hasPrefix(draft) && shelf.images.first?.data == image.data && !shelf.failed &&
                  shelf.blocked != supported && body.editor.send.isEnabled == supported, "image lost or wrongly admitted for \(id)")
        if !supported { body.editor.send.performClick(nil) }
    }
    var state = body.state
    state.active = try JSONDecoder().decode(Run.self, from: Data(
        #"{"id":"p","conversation":"main","seq":1,"state":"running","model":"second","effort":"low"}"#.utf8))
    body.update(state)
    let outbox = body.outbox
    var actions = 0
    outbox.commit = { _ in actions += 1; return [] }
    outbox.change(.add, mode: .steer)
    try check(!outbox.busy && actions == 0 && shelf.images.count == 1, "steer changed parent or discarded draft")
    let rows = try JSONDecoder().decode([QueueItem].self, from: Data(
        #"[{"id":"q","text":"旧稿","images":0,"mode":"followUp","model":"second","effort":"low"}]"#.utf8))
    outbox.show(rows)
    outbox.edit("q")
    guard let queued = outbox.draft else { throw InspectionFailure("pending editor unavailable") }
    try check(!queued.attachments.vision, "queue editor inherited current draft capability")
    queued.addFiles([root.appendingPathComponent("draft.png")])
    await queued.pendingRead?.value
    queued.send.performClick(nil)
    try check(!outbox.busy && queued.input.string.contains("旧稿") && actions == 0, "blocked queue image sent or lost")
    return choices
}

@MainActor
func inspectProjectPicker(_ body: Workspace, root: URL) throws -> [String] {
    let manager = FileManager.default
    let parent = root.appendingPathComponent("workspace", isDirectory: true)
    func make(_ path: String) throws -> URL {
        let folder = parent.appendingPathComponent(path, isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }
    let first = try make("甲/同名"), second = try make("乙/同名")
    let link = parent.appendingPathComponent("链接", isDirectory: true)
    try manager.createSymbolicLink(at: link, withDestinationURL: first.deletingLastPathComponent())
    let marker = "origin-data.txt"
    try Data("原窗口数据".utf8).write(to: root.appendingPathComponent(marker))
    var opened = [ServiceLaunch]()
    let launch = try ServiceLaunch(root: root, workspace: parent)
    var target: URL?, selections = [URL]()
    body.bindWorkspacePicker(launch, choose: { _, allowed, finish in
        selections.append(allowed)
        finish(target)
    }) { opened.append($0) }
    body.update(try ShellChecks.state())
    body.layoutSubtreeIfNeeded()
    let input = body.editor.input
    body.editor.replace("原窗口草稿")
    input.setSelectedRange(.init(location: 1, length: 2))
    guard let action = body.editor.workspace.subviews.compactMap({ $0 as? Action }).first else {
        throw InspectionFailure("ordinary project entries missing")
    }
    try ShellChecks.performSidebarOption("打开工作区…", in: body)
    try check(opened.isEmpty && body.window?.firstResponder === input, "cancel left draft")
    for rejected in [root, root.appendingPathComponent("agent"), link, link.appendingPathComponent("同名")] {
        target = rejected
        action.performClick(nil)
        try check(opened.isEmpty && !body.error.isHidden, "accepted outside or aliased root")
        body.error.present(nil)
    }
    target = first
    try ShellChecks.performSidebarOption("打开工作区…", in: body)
    target = second
    action.performClick(nil)
    target = first
    try ShellChecks.performSidebarOption("打开工作区…", in: body)
    try check(selections.count == 8 && selections.allSatisfy { $0.path == parent.path },
              "picker expanded outside capability")
    try check(opened.map { $0.workspace.path } == [first.path, second.path, first.path] &&
              opened.allSatisfy { $0.root != root && !manager.fileExists(atPath: $0.root.appendingPathComponent(marker).path) },
              "selected workspace reused the origin data")
    try check(opened[0].root == opened[2].root && opened[0].root != opened[1].root && !body.window!.isVisible,
              "same folder name aliased two project domains")
    let other = root.deletingLastPathComponent().appendingPathComponent(root.lastPathComponent + "-other", isDirectory: true)
    try manager.createDirectory(at: other, withIntermediateDirectories: false)
    defer { try? manager.removeItem(at: other) }
    let switched = try launch.selectingWorkspace(other)
    try check(switched.workspace == other && switched.root != root,
              "ordinary folder selection depended on the starting workspace")
    try check(input.string == "原窗口草稿" && input.selectedRange() == .init(location: 1, length: 2),
              "project switch changed original draft")
    return opened.map { $0.workspace.deletingLastPathComponent().lastPathComponent } + [input.string]
}

@MainActor
func projectChild<T: NSView>(_ parent: NSView, _ type: T.Type) throws -> T {
    if let view = parent as? T { return view }
    for child in parent.subviews {
        if let view = try? projectChild(child, type) { return view }
    }
    throw InspectionFailure("control not found: \(T.self)")
}

@MainActor
func projectCopy(_ doc: TranscriptDocument) throws -> String {
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    doc.selectAll(nil)
    guard doc.writeSelection(to: board, type: .string), let value = board.string(forType: .string) else {
        throw InspectionFailure("native selection failed")
    }
    return value
}

@MainActor
func checkProjectSummaries(_ body: Workspace, query: String, count: Int) async throws {
    body.reading.start(query)
    guard let search = body.reading.search else { throw InspectionFailure("search unavailable") }
    try await wait { !search.busy }
    try check(search.results.count == count, "search returned hidden text or omitted visible text: \(search.results.count)")
    if count > 0 {
        try check(search.handle(key(36, "\r")), "search failed to accept summary")
        let document = try projectChild(body.transcript, TranscriptDocument.self)
        let found = (document.string as NSString).substring(with: document.selectedRange())
        try check(found == query, "search did not select visible text")
    } else { body.reading.close() }
}

@MainActor
private func inspectProjectReply(_ client: ChatWindow) async throws -> Any {
    let body = client.body, view = body.transcript
    let doc = try projectChild(view, TranscriptDocument.self)
    let progress = try projectChild(doc, ReplyProgress.self)
    let model = body.editor.bar.rootView.model
    guard let link = client.session.connection else { throw InspectionFailure("missing peer") }
    func advance(_ phase: String) async throws {
        _ = try await link.run(phase)
        body.layoutSubtreeIfNeeded()
    }
    try await advance("starting")
    try check(!progress.isHidden && doc.string.contains("第一段答案"), "waiting status missing")
    try await advance("thinking")
    try check(progress.isHidden && view.lines.last?.thinking == "公开摘要乙", "summary did not replace waiting status")
    try await advance("draft")
    let first = try projectCopy(doc)
    try check(first == "第一段答案\n\n临时🐈", "unexpected collapsed body")
    try await checkProjectSummaries(body, query: "公开摘要", count: 0)
    guard let control = doc.blocks.last(where: { $0.kind == .disclosure })?.control as? NSButton else {
        throw InspectionFailure("missing disclosure")
    }
    control.performClick(nil)
    view.layoutSubtreeIfNeeded()
    let visible = try projectCopy(doc)
    try check(visible == "第一段答案\n\n公开摘要乙\n\n临时🐈", "opened unrelated item")
    try await checkProjectSummaries(body, query: "公开摘要", count: 1)
    try await advance("revise")
    view.toggleThinking()
    view.layoutSubtreeIfNeeded()
    let revised = try projectCopy(doc)
    try check(revised == "公开摘要甲\n\n第一段答案\n\n公开摘要乙\n\n修订🐾", "stale body or lost summary")
    try await checkProjectSummaries(body, query: "临时", count: 0)
    try await checkProjectSummaries(body, query: "公开摘要", count: 2)
    view.toggleThinking()
    view.layoutSubtreeIfNeeded()
    try check(try projectCopy(doc) == "第一段答案\n\n修订🐾", "collapse did not remove summaries")
    try await advance("finish")
    try await wait { client.session.historyReady && view.lines.last?.id == "answer" }
    view.toggleThinking()
    view.layoutSubtreeIfNeeded()
    let history = try projectCopy(doc)
    try check(history == revised && body.editor.bar.rootView.model == model && client.session.active?.effort == "high",
              "fold altered choice or history")
    return [first, visible, revised, history]
}

@MainActor
func projectContext(_ body: Workspace) throws -> ContextMap {
    body.editor.bar.rootView.usage?.onContext?()
    let status = body.status
    guard status.usage.isPresented, status.usage.section == .context, !status.usage.loading,
          let overlay = status.overlay, overlay.host.rootView.title == "上下文",
          let report = status.usage.report, let context = report.context else {
        throw InspectionFailure("no current SDK context in the panel")
    }
    let map = ContextMap(report)
    try check(map.cells.count == 16 * 16 && ContextMap.labels.count == 12 &&
              map.amounts.compactMap { $0 } == context.tokens + [context.reserve, context.free],
              "missing context resolution or categories")
    try check(context.tokens.reduce(0, +) == report.used && report.used + map.free + map.reserve == report.capacity,
              "reserve counted as used")
    for (index, count) in context.tokens.enumerated() {
        try check(map.active(index) == (count > 0) && map.cells.contains { $0.covered.contains(index) } == (count > 0),
                  "inactive category colored")
    }
    return map
}

@MainActor
private func inspectProjectUsage(_ client: ChatWindow) async throws -> [Any] {
    let body = client.body, status = body.status, meter = status.usage
    status.usageButton.performClick(nil)
    try await wait { meter.dashboard != nil }
    try check(meter.section == .overview && status.overlay?.host.rootView.footer.contains("统计不完整") == true,
              "partial account reported as complete")
    let overview = UsageFigures.cards(meter.dashboard)
    try check(!overview.contains { $0.value.contains("$") }, "partial account invented charges")
    status.closeUsage()
    let current = try projectContext(body)
    try check(status.usageButton.toolTip?.contains("星河") == true && current.report.model == "first" &&
              current.metrics.first?.1 == "$0.125" && current.report.threshold == 24576 &&
              status.overlay?.host.rootView.footer.contains("75%") == true, "wrong target or thresholds")
    try check(current.cells[19].owner == 9 && current.cells[20].owner == 11 && current.cells[192].owner == 10,
              "incorrect reserve, occupied or remaining cells")
    let session = client.session
    let changed = session.onChange
    var interim = [UsageReport?]()
    session.onChange = {
        changed?()
        if body.state.selected == "missing", let held = body.editor.bar.rootView.heldContext {
            interim.append(held.report)
        }
    }
    defer { session.onChange = changed }
    try await session.select("missing")
    try await wait { !body.editor.holdingSessionTools && status.usageButton.toolTip?.contains("清风") == true }
    try check(!interim.isEmpty && interim.allSatisfy { $0 == current.report },
              "context ring flashed or changed before the destination was ready")
    try check(!meter.isPresented && meter.dashboard == nil, "previous conversation stayed on screen")
    let partial = try projectContext(body)
    try check(partial.report.model == "second" && meter.notice?.contains("2 次请求") == true &&
              partial.metrics.first?.1 == "—", "missing usage fabricated charges")
    try check(partial.amounts[3] == 0 && !partial.cells.contains { $0.owner == 3 }, "old project tools retained")
    try await client.session.select("empty")
    try check(!meter.isPresented && meter.report == nil, "previous context retained")
    try await wait { !body.editor.holdingSessionTools }
    meter.onContext?()
    try check(status.overlay?.host.rootView.footer == "尚无已完成的会话用量。", "empty context not identified")
    return [current.amounts.compactMap { $0 }, partial.amounts.compactMap { $0 }, meter.notice ?? ""]
}

@MainActor
func inspectProjectPreview(_ body: Workspace, root: URL) async throws -> [Any] {
    let base = try String(contentsOf: root.appendingPathComponent("origin"), encoding: .utf8)
    guard let remote = URL(string: base), remote.host == "127.0.0.1", let local = URL(string: "local://samples/a.html"),
          let home = ProcessInfo.processInfo.environment["HOME"] else { throw InspectionFailure("invalid fixture") }
    let storage = URL(fileURLWithPath: home).deletingLastPathComponent()
    try Data(storage.path.utf8).write(to: root.appendingPathComponent("storage"), options: .atomic)
    let drawer = body.reading.drawer
    var requests = [URL]()
    body.reading.localText = { url in
        requests.append(url)
        if url == local { return """
            <title>项目手册</title><link rel="stylesheet" href="only.css">
            <link rel="stylesheet" href="local://forbidden/denied.css">
            <img src="\(base)from-local"><script>document.title='脚本已执行'</script>
            <body>项目内容</body>
            """ }
        if url == local.deletingLastPathComponent().appendingPathComponent("only.css") { return "body{background:green}" }
        return nil
    }
    func preview(_ url: URL, title: String) async throws -> String {
        body.openReadingURL(url)
        body.layoutSubtreeIfNeeded()
        let views = NSHashTable<WKWebView>.weakObjects()
        if let browser = drawer.browser as? WKWebView { views.add(browser) }
        var web: WKWebView? { views.anyObject }
        try await wait { web?.title?.isEmpty == false && web?.isLoading == false && drawer.alphaValue == 1 }
        let observed = web?.title ?? ""
        try check(observed == title && web?.configuration.defaultWebpagePreferences.allowsContentJavaScript == false &&
                  web?.configuration.websiteDataStore.isPersistent == false &&
                  web?.configuration.userContentController.userScripts.isEmpty == true,
                  "unsafe preview \(title), title \(observed)")
        guard let snapshot = try await web?.takeSnapshot(configuration: nil), let data = snapshot.tiffRepresentation,
              let image = NSBitmapImageRep(data: data),
              let color = image.colorAt(x: image.pixelsWide / 2, y: image.pixelsHigh / 2)?.rgba else {
            throw InspectionFailure("missing preview pixels")
        }
        try check(color.y > color.x + 0.25 && color.y > color.z + 0.25, "approved stylesheet did not paint \(title): \(color)")
        try check(body.handle(key(53, "")) && drawer.browser == nil, "drawer did not detach preview")
        try await wait { drawer.isHidden && web == nil }
        return observed
    }
    let a = try await preview(local, title: "项目手册")
    let b = try await preview(remote, title: "回环手册")
    try check(requests.map(\.lastPathComponent).sorted() == ["a.html", "a.html", "only.css"],
              "local resource scope escaped: \(requests.map(\.lastPathComponent))")
    return [a, b, ProcessInfo.processInfo.processIdentifier]
}
