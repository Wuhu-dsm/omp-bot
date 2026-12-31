import AppKit
import OmpClient

@MainActor
struct ProjectDriver {
    let client: ChatWindow
    let root: URL
    var session: DesktopSession { client.session }
    var body: Workspace { client.body }
    var editor: Composer { body.editor }
    var input: InputText { editor.input }
    var models: ModelMenu { body.completions.modelsMenu }

    init(root: URL, assets: URL, workspace: URL? = nil, requireCurrent: Bool = true) async throws {
        self.root = root
        let defaults = DesktopDefaults(root: root)
        let look = try DesktopAppearance(directory: assets, defaults: defaults)
        client = ChatWindow(look: look, root: root, defaults: defaults,
                            workspace: workspace ?? root.appendingPathComponent("workspace"),
                            branch: "合成项目", project: true, prepare: {})
        try await client.open()
        try await wait { !models.options.isEmpty && (!requireCurrent || editor.modelReady) }
        try check(!client.window.isVisible && client.window.makeFirstResponder(input), "project editor unavailable")
    }

    func type(_ value: String) {
        input.insertText(value, replacementRange: input.selectedRange())
    }

    func tap(_ code: UInt16, _ mods: NSEvent.ModifierFlags = []) throws {
        try check(body.handle(key(code, "", mods)), "ignored project shortcut \(code)")
    }

    func pick(_ id: String, direction: UInt16? = nil, confirm: Bool = true) async throws {
        editor.bar.rootView.choose?()
        guard let panel = body.quickPicker else { throw InspectionFailure("absent model panel") }
        panel.search.stringValue = id
        panel.controlTextDidChange(Notification(name: .init("changed")))
        try await wait { panel.highlighted?.model == id }
        if let direction { try tap(direction, .shift) }
        try tap(confirm ? 36 : 53)
        if !confirm && body.quickPicker != nil { try tap(53) }
        try check(body.quickPicker == nil && client.window.firstResponder === input, "picker kept the editor focus")
        if confirm { try await wait { models.sessionModel == id && editor.modelReady } }
    }

    func submit(_ text: String, once id: String? = nil, direction: UInt16? = nil) throws {
        try check(input.string.isEmpty && session.canSend && input.isEditable, "unexpected old draft")
        type(text)
        if let id {
            type(" ^" + id)
            if let direction { try tap(direction, .shift) }
            try tap(36)
            try check(models.once?.model == id && !input.string.contains("^") &&
                      editor.bar.rootView.model.contains("本轮"), "one-turn model did not bind")
        }
        try check(editor.send.isEnabled && !editor.interruptible, "send disabled")
        input.keyDown(with: key(36, "\r"))
    }

    @discardableResult
    func finish(_ text: String, model: String, effort: String) async throws -> Run {
        try await wait {
            (session.canSend && session.snapshot.items.last?.text == text) ||
            session.active?.state == .failed || session.active?.state == .uncertain || !body.error.isHidden
        }
        guard let run = session.active, run.state == .completed, session.historyReady, session.canSend,
              session.snapshot.items.last?.text == text, body.transcript.lines.last?.text == text,
              run.model == model, run.effort == effort, models.once == nil else {
            throw InspectionFailure("turn not confirmed: \(session.active?.state.rawValue ?? "none") " +
                                    "\(session.active?.model ?? "none") \(session.active?.effort ?? "none") " +
                                    body.error.text.stringValue)
        }
        return run
    }

    func signal(_ name: String) throws {
        try Data().write(to: root.appendingPathComponent(name), options: .atomic)
    }
}

@MainActor
func projectJourney(_ action: String, root: URL, assets: URL) async throws -> Any {
    if action.hasPrefix("journey-project-task-") && action != "journey-project-task-choice" {
        return try await projectTask(action, root: root, assets: assets)
    }
    let absent = action == "journey-project-missing-default"
    let driver = try await ProjectDriver(root: root, assets: assets, requireCurrent: !absent)
    defer { driver.client.window.close() }
    if action.hasPrefix("journey-project-window-") { return try await driver.settingsJourney(action) }
    if action == "journey-project-welcome-pin" { return try await driver.pinWelcome() }
    if action == "journey-project-task-choice" { return try await driver.taskOverride() }
    if action == "journey-project-selector-effort" { return try await driver.selectorEffort() }
    if absent || action == "journey-project-selector" {
        return try await driver.checkSelector(missing: absent)
    }
    let body = driver.body, editor = body.editor, session = driver.session
    let pro = "k3.1-pro", standard = "k3.2-flash"
    if action == "journey-project-welcome-effort" {
        try await session.select(nil)
        let menu = driver.models
        try await wait { menu.directory != nil && menu.selected?.effort == "low" && editor.modelReady }
        try check(editor.badge.preset == "Team" && !editor.badge.modified, "active preset missing before submit")
        body.completions.pickModel(.session, query: "@reviewer")
        try await wait { body.quickPicker?.highlighted?.role?.id == "reviewer" }
        try driver.tap(36)
        try check(menu.initial?.effort == "low" && menu.initial?.role == "reviewer", "lost inherited effort")
        for expected in ["high", "max"] {
            try await driver.pick(pro, direction: 124, confirm: false)
            try check(session.selection == nil && menu.initial?.role == "reviewer" && menu.initial?.effort == expected,
                      "adjustment committed or replaced the role before sending")
        }
        let text = "首次发送时保留角色"
        try driver.submit(text)
        try await driver.finish(text, model: pro, effort: "max")
        do {
            try await wait { editor.modelReady && editor.badge.preset == "Team" && !editor.badge.modified }
        } catch {
            let page = try? await session.connection?.browseModels(session.selection, kind: "chat")
            throw InspectionFailure("active preset after first submit: UI \(editor.badge.preset ?? "none"), " +
                                    "modified \(editor.badge.modified), SDK \(page?.active ?? "none")")
        }
        body.completions.pickModel(.session, query: "@")
        try await wait { body.quickPicker?.page != nil }
        let marked = body.quickPicker?.results.cells.filter { $0.rootView.current }.map { $0.rootView.entry.id }
        try check(marked == ["@reviewer"] && menu.selected?.effort == "max",
                  "wrong role after first submit: \(marked ?? [])")
        return [session.selection ?? ""]
    }
    if action == "journey-project-keep-effort" {
        try await session.select("a")
        let menu = driver.models
        try await wait { menu.directory?.currentRole == "reviewer" && menu.selected?.effort == "low" && editor.modelReady }
        try await driver.pick(pro, direction: 124, confirm: false)
        try await wait { menu.selected?.effort != "low" && menu.directory != nil && editor.modelReady }
        return [menu.directory?.currentRole ?? "", menu.selected?.effort ?? ""]
    }
    if action.hasPrefix("journey-project-controls") {
        return try await driver.desktopControls(restored: action.hasSuffix("-restored"))
    }
    if action.hasPrefix("journey-project-queued-") {
        return try await driver.queuedChoice(action)
    }
    if action == "journey-project-recover" || action == "journey-project-restored" {
        if action == "journey-project-recover" {
            try await session.select("a")
            driver.client.remember()
        }
        try await wait { session.canSend && editor.modelReady }
        guard let run = session.active, run.state == .completed, let reason = run.reason,
              session.selection == "a", let actual = session.snapshot.usage?.model else {
            throw InspectionFailure("reopened session missing the completed turn")
        }
        try check(run.model == standard && run.effort == "high" && driver.models.sessionModel == standard &&
                  driver.models.canReset && editor.bar.rootView.model.contains("高"),
                  "recovery changed the explicit session model or effort")
        return ["id": run.id, "reason": reason, "model": actual,
                "notice": body.error.isHidden ? "" : body.error.text.stringValue,
                "status": body.connectionLine.isHidden ? "" : body.connectionLine.title.stringValue]
    }
    if action.hasPrefix("journey-project-context-") {
        return try await driver.context(String(action.dropFirst("journey-project-context-".count)))
    }
    if action == "journey-project-mixed" { return try await driver.mixedReply() }
    if action == "journey-project-reply" || action == "journey-project-history" {
        return try await driver.revision(reopen: action.hasSuffix("history"))
    }
    if action == "journey-project-choice" {
        let original = editor.bar.rootView.model
        try check(body.state.welcome && driver.models.sessionModel == standard &&
                  original.contains("高") && body.status.model.value == "用量" &&
                  body.status.usageButton.accessibilityLabel() == body.status.usageButton.toolTip &&
                  body.status.usageButton.toolTip?.contains("项目") == true, "missing welcome target")
        try await driver.pick(pro, direction: 123, confirm: false)
        try check(editor.bar.rootView.model == original && session.selection == nil && session.conversations.isEmpty,
                  "cancel committed a model or conversation")
        try await driver.pick(standard)
        try check(session.selection == nil && session.conversations.isEmpty, "welcome choice created a conversation")
        try driver.submit("仅首轮", once: pro, direction: 123)
        try await wait { session.streaming == "首段" && editor.interruptible }
        try check(session.active?.model == pro && session.active?.effort == "low" &&
                  body.status.usageButton.toolTip?.contains("Pro") == true && body.status.usageButton.toolTip?.contains("低") == true, "active target hidden")
        driver.client.window.makeFirstResponder(driver.input)
        driver.type("本轮补充")
        try driver.tap(36, .option)
        try await wait { !body.outbox.busy && driver.input.string.isEmpty }
        try check(body.error.isHidden, "steer not accepted")
        try driver.signal("steered")
        try await driver.finish("已处理补充", model: pro, effort: "low")
        try check(driver.models.sessionModel == standard && editor.bar.rootView.model == original, "one-turn target persisted")
        try driver.submit("回到默认")
        try await driver.finish("恢复默认", model: standard, effort: "high")
        try await driver.pick(pro, direction: 124)
        try check(editor.bar.rootView.model.contains("最高"), "session effort not confirmed")
        try driver.submit("以后用此模型")
        let last = try await driver.finish("已保存", model: pro, effort: "max")
        return [last.conversation, editor.bar.rootView.model]
    }
    if action == "journey-project-reopen" {
        try check(session.selection != nil && driver.models.sessionModel == pro &&
                  editor.bar.rootView.model.contains("最高") && body.transcript.lines.last?.text == "已保存",
                  "cold restart lost model, effort or history")
        try driver.submit("继续之前的问题")
        let run = try await driver.finish("继续成功", model: pro, effort: "max")
        let original = editor.bar.rootView.model
        try check(driver.models.canReset && driver.models.source == "会话", "no persisted model source")
        editor.bar.rootView.choose?()
        guard let panel = body.quickPicker else { throw InspectionFailure("missing reset") }
        panel.search.stringValue = "恢复项目默认"
        panel.controlTextDidChange(Notification(name: .init("changed")))
        try driver.tap(36)
        try await wait { driver.models.sessionModel == standard && editor.modelReady }
        try check(!driver.models.canReset && !driver.models.source.isEmpty, "model source not restored")
        try driver.submit("恢复默认后继续")
        try await driver.finish("已恢复项目模型", model: standard, effort: "high")
        return [run.conversation, original]
    }
    throw InspectionFailure("unknown project journey")
}

extension ProjectDriver {
    private func checkSessionChoice() throws {
        try check(models.source == "会话" && models.sessionModel == "k3.2-flash" && models.canReset &&
                  models.once == nil && editor.bar.rootView.model.contains("最高") &&
                  !editor.bar.rootView.model.contains("本轮"), "session target or effort changed")
    }

    func queuedChoice(_ action: String) async throws -> [String: String] {
        let standard = "k3.2-flash", pro = "k3.1-pro"
        if action == "journey-project-queued-reopen" {
            try await wait { session.canSend && editor.modelReady }
            try checkSessionChoice()
            guard let run = session.active, run.state == .completed, session.snapshot.usage?.model == standard,
                  body.transcript.lines.last?.text == "继续会话成功" else {
                throw InspectionFailure("cold reopen lost the next answer or its model")
            }
            return ["conversation": run.conversation, "next": run.id]
        }
        let revoked = action == "journey-project-queued-revoke"
        try check(body.state.welcome && models.sessionModel == pro && models.source == "项目" &&
                  editor.bar.rootView.model.contains("高"), "unexpected initial project choice")
        try await pick(standard, direction: 124)
        try submit("确认会话选择")
        try await wait { session.streaming == "首段" && editor.interruptible && editor.modelReady }
        try checkSessionChoice()
        guard let link = session.connection, let active = session.active else { throw InspectionFailure("no live run") }
        let name = active.conversation, question = "队列问题 " + UUID().uuidString
        let version = session.snapshot.version == nil ? nil : try await link.snapshot(name).version
        try check(client.window.makeFirstResponder(input) && input.isEditable, "busy editor is unavailable")
        type(question)
        type(" ^" + pro)
        try tap(123, .shift)
        try tap(36)
        try check(models.once == ModelSelection(model: pro, effort: "low") &&
                  editor.bar.rootView.model.contains("本轮") && !input.string.contains("^"), "bad pending override")
        input.keyDown(with: key(36, "\r"))
        try await wait { !body.outbox.busy && (input.string.isEmpty || !body.error.isHidden) }
        let page = try await link.queue(name)
        guard page.active?.id == active.id, page.items.count == 1, let item = page.items.first,
              item.mode == .followUp, item.model == pro, item.effort == "low", item.images == 0,
              item.text.trimmingCharacters(in: .whitespacesAndNewlines) == question,
              input.string.isEmpty && body.outbox.items == page.items else {
            throw InspectionFailure("queue.list lost the chosen target or draft " + body.error.text.stringValue)
        }
        try check(models.once == nil, "accepted queue entry still overrides the next draft")
        let marker = root.appendingPathComponent("queued-target")
        let data = ["id": item.id, "conversation": name, "parent": active.id]
        try JSONEncoder().encode(data).write(to: marker, options: .atomic)
        let key = root.appendingPathComponent("queued-request")
        try await wait { FileManager.default.fileExists(atPath: key.path) }
        let request = try String(contentsOf: key, encoding: .utf8)
        func replay(_ effort: String) async throws -> QueuePage {
            try await link.enqueue(item.text, conversation: name, request: request, images: [], mode: .followUp,
                                   model: pro, effort: effort, version: version, chips: item.chips ?? [])
        }
        let duplicate = try await replay("low")
        try check(duplicate.items == page.items, "exact replay changed the queued input")
        do {
            _ = try await replay("high")
            throw InspectionFailure("changing only the effort reused the request")
        } catch ClientError.service("request_conflict") {}
        let unchanged = try await link.queue(name)
        try check(unchanged.items == page.items && unchanged.active?.id == active.id, "conflict changed the queue")
        try signal("replay-checked")
        try await wait { session.active?.id == item.id && session.canSend && editor.modelReady }
        try check(session.active?.state == (revoked ? .failed : .completed), "wrong queued outcome")
        try check(session.snapshot.items.last?.text == (revoked ? "首段结束" : "已按本轮选择回复") &&
                  session.snapshot.usage?.model == (revoked ? standard : pro), "wrong last SDK message or usage")
        try checkSessionChoice()
        let follow = "继续会话 " + UUID().uuidString
        try submit(follow)
        try await wait { session.canSend && session.snapshot.items.last?.text == "继续会话成功" }
        guard let next = session.active, next.state == .completed, session.snapshot.usage?.model == standard else {
            throw InspectionFailure("unqualified next turn did not use the session choice")
        }
        try checkSessionChoice()
        return ["conversation": name, "parent": active.id, "queued": item.id, "question": question,
                "next": next.id, "follow": follow]
    }
}

extension ProjectDriver {
    func context(_ stage: String) async throws -> [String: Any] {
        if stage == "missing" {
            try await session.select(nil)
            try await wait { editor.modelReady && session.canSend }
            try check(body.status.usage.report == nil, "new session inherited prior usage")
        }
        if stage != "reopened" {
            try submit("项目上下文 " + stage)
            try await finish("已检查 " + stage, model: "k3.2-flash", effort: "high")
        } else {
            try check(body.transcript.lines.last?.text == "已检查 skills", "cold restart lost the measured turn")
        }
        guard let name = session.selection else { throw InspectionFailure("missing project conversation") }
        let status = body.status, meter = status.usage
        status.usageButton.performClick(nil)
        try await wait { !meter.loading }
        guard let dashboard = meter.dashboard else { throw InspectionFailure("usage dashboard unavailable") }
        try check(dashboard.models.contains { $0.model == "k3.2-flash" }, "dashboard lost active project model")
        status.closeUsage()
        let map = try projectContext(body)
        guard let overlay = status.overlay, let detail = map.report.context else {
            throw InspectionFailure("missing context panel")
        }
        if stage == "missing" {
            try check(dashboard.partial && overlay.host.rootView.footer.contains("未收到用量报告") &&
                      map.metrics.allSatisfy { $0.1 == "—" }, "zero placeholder presented as measured usage")
        } else {
            try check(overlay.host.rootView.footer.contains("自动压缩阈值") && map.metrics.first?.1.hasPrefix("$") == true,
                      "complete report or threshold missing")
        }
        return ["conversation": name, "model": map.report.model, "tokens": detail.tokens,
                "free": map.free, "reserve": map.reserve, "capacity": map.report.capacity,
                "threshold": map.report.threshold ?? -1, "total": map.report.total,
                "used": map.report.used, "cost": map.metrics.first?.1 ?? ""]
    }

    func mixedReply() async throws -> [String] {
        try await pick("gpt-5.4-mini", direction: 123)
        try submit("读取文件后再答")
        try await wait {
            FileManager.default.fileExists(atPath: root.appendingPathComponent("tool-seen").path) &&
            session.tools.first?.state == .completed
        }
        guard let name = session.selection, let call = session.tools.first?.toolCallId else {
            throw InspectionFailure("missing read call")
        }
        let first = "准备读取", summary = "先确认资料"
        try check(session.streaming == first && session.streamingSummary == summary, "missing initial mixed reply")
        try await session.select(nil)
        try check(session.streaming.isEmpty && session.streamingSummary == nil, "new session inherited the stream")
        let transcript = body.transcript
        let original = session.onChange
        var repeated = false
        session.onChange = {
            original?()
            let answers = transcript.lines.filter { $0.role == "assistant" }
            if answers.filter({ $0.text == first }).count > 1 ||
                answers.filter({ $0.thinking == summary }).count > 1 { repeated = true }
        }
        defer { session.onChange = original }
        try await session.select(name)
        try await wait {
            transcript.lines.contains { $0.operation?.call == call && !$0.id.hasPrefix("tool-") }
        }
        let history = try await session.history()
        guard let tool = history.items.first(where: { $0.tool?.call == call }),
              history.items.contains(where: { row in
                  row.text == first && row.thinking == summary &&
                  row.parts?.contains(where: { $0.type == "toolCall" && $0.id == call }) == true
              }) else { throw InspectionFailure("read result or mixed SDK message missing") }
        func verify(_ tail: String? = nil) throws {
            let replies = transcript.lines.filter { $0.role == "assistant" }
            let text = replies.map(\.text), summaries = replies.compactMap(\.thinking)
            try check(text == [first] + (tail.map { [$0] } ?? []) &&
                      summaries == [summary] + (tail == nil ? [] : ["已核对两个步骤"]),
                      "duplicated mixed reply: \(text), \(summaries)")
            try check(transcript.lines.compactMap { $0.operation?.call } == [call] &&
                      transcript.lines.contains(where: { $0.id == tool.id && $0.text == tool.text }),
                      "tool progress and committed result did not merge")
        }
        try await wait { transcript.lines.contains(where: { $0.id == tool.id }) }
        try verify()
        try await session.refresh()
        try verify()
        try check(!repeated, "mixed reply duplicated while restoring the preview")
        session.onChange = original
        try signal("mixed-ready")
        try await wait { session.streamingSummary == "已核对两个步骤" && session.streaming == first }
        try await session.refresh()
        try verify(first)
        try signal("draft")
        try await wait { session.streaming.contains("最终答案") }
        try verify("最终答案🐾")
        try signal("revised")
        try await finish("最终答案🐾", model: "gpt-5.4-mini", effort: "medium")
        try await wait { transcript.lines.contains(where: { $0.id == tool.id }) }
        try verify("最终答案🐾")
        return [name, call, tool.text]
    }

    func revision(reopen: Bool) async throws -> [String] {
        let transcript = body.transcript
        let doc = try projectChild(transcript, TranscriptDocument.self)
        let publicText = "已核对两个步骤", final = "最终答案🐾"
        if !reopen {
            try await pick("gpt-5.4-mini", direction: 123)
            try submit("只看结论")
            try await wait { session.streaming.contains("修订前") && session.streamingSummary == publicText }
            body.layoutSubtreeIfNeeded()
            let progress = try projectChild(doc, ReplyProgress.self)
            let first = try projectCopy(doc)
            try check(progress.isHidden && first.contains("修订前") && !first.contains(publicText) &&
                      !first.contains("PRIVATE"), "private thinking or waiting status in draft")
            guard let disclosure = doc.blocks.first(where: { $0.kind == .disclosure })?.control as? NSButton else {
                throw InspectionFailure("no public summary during streaming")
            }
            disclosure.performClick(nil)
            transcript.layoutSubtreeIfNeeded()
            let visible = try projectCopy(doc)
            try check(visible.contains(publicText) && !visible.contains("PRIVATE"), "summary disclosure leaked trace")
            try signal("draft")
            try await wait { session.streaming == final && transcript.lines.last?.text == final }
            transcript.layoutSubtreeIfNeeded()
            let revised = try projectCopy(doc)
            try check(revised == "只看结论\n\n" + publicText + "\n\n" + final, "live replacement duplicated or leaked")
            try signal("revised")
            try await finish(final, model: "gpt-5.4-mini", effort: "medium")
        }
        try await wait { session.historyReady && transcript.lines.last?.text == final }
        guard let name = session.selection else { throw InspectionFailure("summary has no session") }
        let history = try await session.history()
        let hidden = try await session.search("PRIVATE")
        try check(history.items.last?.thinking == publicText && history.items.last?.text == final && hidden.items.isEmpty,
                  "history omitted summary or exposed private thinking")
        try check(session.active?.effort == "medium" && models.sessionModel == "gpt-5.4-mini" &&
                  editor.bar.rootView.model.contains("中"), "disclosure or restart changed model")
        let shortcut = key(17, "t", .command)
        if transcript.visibleSummaries.contains(history.items.last!.id) { try check(body.handle(shortcut), "collapse") }
        transcript.layoutSubtreeIfNeeded()
        let collapsed = try projectCopy(doc)
        try check(collapsed == "只看结论\n\n" + final, "collapsed history includes concealed data")
        try check(body.handle(shortcut), "expand all")
        transcript.layoutSubtreeIfNeeded()
        let expanded = try projectCopy(doc)
        try check(expanded == "只看结论\n\n" + publicText + "\n\n" + final, "public history changed")
        try await checkProjectSummaries(body, query: publicText, count: 1)
        try await checkProjectSummaries(body, query: "PRIVATE", count: 0)
        try await checkProjectSummaries(body, query: "修订前", count: 0)
        return [name, expanded, collapsed, editor.bar.rootView.model]
    }
}

private struct ProjectAction: Decodable {
    let workspace: URL
    let port: UInt16
    let file: String
}

@MainActor
private func projectTask(_ action: String, root: URL, assets: URL) async throws -> Any {
    let selection = try JSONDecoder().decode(ProjectAction.self,
                                            from: Data(contentsOf: root.appendingPathComponent("selection.json")))
    if action.hasSuffix("picker") {
        let driver = try await ProjectDriver(root: root, assets: assets)
        defer { driver.client.window.close() }
        let grant = try ServiceLaunch(root: root, workspace: root.appendingPathComponent("workspace"),
                                      mode: .project(selection.port))
        driver.type("留在原窗口的草稿")
        var target: ServiceLaunch?
        driver.body.bindProjectPicker(grant, choose: { _, directory, choose in
            if directory == grant.workspace { choose(selection.workspace) }
        }) { target = $0 }
        let button = try projectChild(driver.editor.workspace, Action.self)
        button.performClick(nil)
        guard let target, target.isProject, target.projectPort == selection.port,
              target.workspace == selection.workspace, driver.input.string == "留在原窗口的草稿",
              driver.session.selection == nil else { throw InspectionFailure("opening a project lost its origin") }
        return [target.root.path, target.workspace.path]
    }
    let driver = try await ProjectDriver(root: root, assets: assets, workspace: selection.workspace)
    defer { driver.client.window.close() }
    return try await driver.projectTask(file: selection.file, reopen: action.hasSuffix("reopen"))
}

extension ProjectDriver {
    fileprivate func projectTask(file: String, reopen: Bool) async throws -> [String: Any] {
        let pro = "k3.1-pro", response = "已按授权修改并停止第二次写入"
        try await session.focus(true)
        var calls = [String](), progress = [String]()
        let run: Run
        if reopen {
            try check(session.selection != nil && session.canSend && session.approval == nil &&
                      body.transcript.lines.last?.text == response && body.status.usage.report?.model == pro,
                      "reopening lost project state")
            try submit("现在保留哪个版本？")
            run = try await finish("第一次写入的版本", model: "k3.2-flash", effort: "high")
        } else {
            try check(session.selection == nil && body.status.usage.report == nil && body.state.welcome,
                      "new project inherited another conversation")
            type("^" + pro)
            try tap(123, .shift)
            try tap(36)
            try check(models.once?.model == pro && models.once?.effort == "low" &&
                      editor.bar.rootView.model.contains("本轮"), "skill target missing")
            try submit("/skill:native-demo 修改 " + file)
            var decisions = [Choice]()
            // Drive the normal card and its client request. The offscreen harness supplies focus and visibility.
            body.onChoice = { decisions.append($0) }
            for approve in [true, false] {
                try await wait { session.approval != nil || session.active?.state.inFlight == false || !body.error.isHidden }
                body.layoutSubtreeIfNeeded()
                guard let prompt = session.approval, let call = prompt.toolCallId,
                      !body.card.isHidden, !body.card.covered, body.card.state?.token == prompt.token,
                      !calls.contains(call), session.active?.model == pro, session.active?.effort == "low",
                      body.status.usageButton.toolTip?.contains("低") == true else {
                    throw InspectionFailure("missing project write prompt: " + body.error.text.stringValue)
                }
                calls.append(call)
                session.approvalVisible(prompt.token)
                try check(!session.canApprove && !body.card.buttons[0].isEnabled, "write enabled before guard")
                if approve {
                    try await Task.sleep(for: .milliseconds(260))
                    session.approvalVisible(nil)
                    session.approvalVisible(prompt.token)
                    try await Task.sleep(for: .milliseconds(275))
                    try check(!session.canApprove && !body.card.buttons[0].isEnabled, "new view inherited old guard")
                    try await wait { session.canApprove && body.card.buttons[0].isEnabled }
                    try tap(36, .control)
                } else {
                    try tap(53)
                }
                guard decisions == [.respond(approve ? .once : .deny, prompt.token)],
                      case let .respond(decision, token) = decisions.removeLast() else {
                    throw InspectionFailure("wrong call decided")
                }
                try await session.answer(decision, token: token)
            }
            try await wait { session.tools.count == 2 && session.tools.allSatisfy {
                [.completed, .failed, .blocked].contains($0.state)
            } }
            body.layoutSubtreeIfNeeded()
            let doc = try projectChild(body.transcript, TranscriptDocument.self)
            let rows = doc.blocks.filter { $0.kind == .tool }
            progress = rows.compactMap { ($0.control as? Action)?.title }
            try check(progress.count == 2 && session.tools.map(\.toolCallId) == calls &&
                      session.tools.allSatisfy { $0.tool == "write" && $0.id == session.active?.id } &&
                      session.tools[0].state == .completed && session.tools[1].state != .completed,
                      "write and refusal progress lost: \(progress)")
            try signal("progress-seen")
            run = try await finish(response, model: pro, effort: "low")
        }
        let panel = try projectContext(body)
        guard let context = panel.report.context else { throw InspectionFailure("no task usage") }
        try check(panel.report.model == run.model && context.tokens[8] > 0 && context.tokens[9] > 0,
                  "missing message or tool usage")
        return ["conversation": run.conversation, "task": run.id, "calls": calls, "progress": progress,
                "tokens": context.tokens, "model": panel.report.model]
    }
}
