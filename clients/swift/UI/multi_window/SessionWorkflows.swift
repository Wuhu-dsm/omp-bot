import AppKit
import OmpClient

extension Run {
    var maintenanceStatus: String? {
        switch reason {
        case "context_recovered": "上下文超限，已自动压缩并继续"
        case "context_reset": "上下文已清空，仍在当前会话"
        case "connection_reset": "模型连接已重置，历史消息已保留"
        case "context_reloaded": "已重建上下文缓存"
        case "context_checked": "已检查上下文，当前无需刷新"
        case "context_shaken": "已按策略整理上下文，原记录保留"
        case "handoff_complete": "已生成交接摘要"
        case "compaction_complete": "已压缩上下文"
        case "extended_on": "扩展上下文已开启"
        case "extended_off": "扩展上下文已关闭"
        default: nil
        }
    }
}

final class SessionSheet: GlassOverlay {
    private weak var body: Workspace?
    let panel: Panel
    private let heading = caption()
    private let note = caption()
    let confirm, cancel: Action
    let summary: Action?
    private let perform: (Bool) -> Void

    init(_ body: Workspace, title: String, detail: String, label: String,
         summarize: Bool = false, perform: @escaping (Bool) -> Void) {
        self.body = body
        self.perform = perform
        panel = Panel(body.look, .notice)
        confirm = Action(body.look, label, text: label, style: .primary)
        cancel = Action(body.look, "取消", text: "取消", style: .subtle)
        summary = summarize ? Action(body.look, "附摘要切换", text: "附摘要切换", style: .accent) : nil
        super.init(frame: body.bounds)
        autoresizingMask = [.width, .height]
        wantsLayer = true
        heading.stringValue = title
        note.stringValue = detail
        note.maximumNumberOfLines = 3
        note.lineBreakMode = .byWordWrapping
        install(panel)
        panel.install(heading, note, confirm, cancel)
        if let summary { panel.install(summary) }
        confirm.perform = { [weak self] in self?.accept(false) }
        summary?.perform = { [weak self] in self?.accept(true) }
        cancel.perform = { [weak self] in self?.close() }
        body.sessionSheet?.close(focus: false)
        body.sessionSheet = self
        body.install(self)
        body.window?.makeFirstResponder(cancel)
        setAccessibilityLabel(title)
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        guard let theme = body?.look else { return }
        panel.apply()
        layer?.backgroundColor = theme.palette.scrim.cgColor
        heading.font = theme.font(.title)
        heading.textColor = theme.palette.ink
        note.font = theme.font(.label)
        note.textColor = theme.palette.secondary
        for control in [confirm, cancel, summary].compactMap({ $0 }) { control.radius = 15; control.needsDisplay = true }
    }

    override func layout() {
        super.layout()
        let width = min(444, bounds.width - 32)
        panel.place((bounds.width - width) / 2, (bounds.height - 172) / 2, width, 172)
        revealWorkspaceBackground(behind: panel)
        heading.place(22, 20, width - 44, 22)
        note.place(22, 50, width - 44, 58)
        cancel.place(22, 120, 68, 31)
        summary?.place(width - 240, 120, 106, 31)
        confirm.place(width - 124, 120, 102, 31)
    }

    func close(focus: Bool = true) {
        guard let body, body.sessionSheet === self else { return }
        body.sessionSheet = nil
        removeFromSuperview()
        if focus && body.editor.input.isEditable { body.window?.makeFirstResponder(body.editor.input) }
    }

    private func accept(_ summarize: Bool) {
        guard let body, body.sessionSheet === self, body.state.canSend, body.state.editable else { return }
        close()
        perform(summarize)
    }

    func handle(_ event: NSEvent) -> Bool {
        if event.keyCode == 53 { close(); return true }
        if event.keyCode == 36 || event.keyCode == 76 {
            if event.modifierFlags.intersection([.command, .option, .control, .shift]) == .control,
               !event.isARepeat { confirm.performClick(nil) }
            return true
        }
        return false
    }
}

extension ChatWindow {
    func workflow(_ value: String, argument: String) -> Bool {
        switch value {
        case "/model": return argument.isEmpty && present(.models)
        case "/switch":
            guard session.canSend, !body.completions.models("").isEmpty else { return false }
            body.completions.pickModel()
            return body.quickPicker != nil
        case "/modelpreset":
            let parts = argument.split(maxSplits: 1, whereSeparator: \.isWhitespace)
            let action = parts.first.map(String.init) ?? PresetAction.choose.rawValue
            let name = parts.count == 2 ? String(parts[1]) : ""
            guard PresetAction(rawValue: action) != nil else { return false }
            return present(.presets, action: action, name: name)
        case "/settings": return argument.isEmpty && present(.settings)
        case "/setup": return argument.isEmpty && present(.setup)
        case "/login", "/logout":
            guard argument.isEmpty else {
                body.error.present("请在供应商窗口选择账号，通过专用界面完成验证。")
                return false
            }
            return present(value == "/login" ? .login : .accounts)
        default: break
        }
        guard session.service?.project == true, session.connection?.supportsSessionActions == true,
              session.canSend, let name = session.selection, session.access == .edit,
              let version = session.snapshot.version, body.editor.attachments.items.isEmpty,
              !body.backdrop.coveredByPanel else {
            body.error.present("请在空闲的项目会话中单独执行此命令。")
            return false
        }
        if value == "/new", argument.isEmpty {
            body.onHome?()
            return true
        }
        if value == "/tree" || value == "/branch" {
            act { try await $0.openBranches(name, version: version, currentOnly: value == "/branch") }
            return true
        }
        guard let action = SessionAction(rawValue: String(value.dropFirst())),
              argument.utf16.count <= 4096 else { return false }
        let invoke: (Bool) -> Void = { [weak self] _ in
            self?.act { window in
                guard window.session.selection == name, window.session.snapshot.version == version else {
                    throw ClientError.staleSelection
                }
                window.body.error.present(nil)
                try await window.session.manage(action, argument: argument)
            }
        }
        switch action {
        case .clear:
            _ = SessionSheet(body, title: "清空当前上下文？", detail: "清空当前对话区，保留会话、工作目录、模型和历史文件。",
                             label: "清空上下文", perform: invoke)
        case .fresh:
            _ = SessionSheet(body, title: "重置模型连接？", detail: "下一轮将建立新的模型连接，保留当前消息和上下文。",
                             label: "重置连接", perform: invoke)
        case .shake:
            _ = SessionSheet(body, title: "裁剪上下文？", detail: "按所选策略移除模型收到的部分内容，保留原始历史记录。",
                             label: "确认裁剪", perform: invoke)
        default: invoke(false)
        }
        return true
    }

    func openBranches(_ name: String, version: String, currentOnly: Bool) async throws {
        var entries = [Entry](), ids = Set<String>()
        for branches in currentOnly ? [false] : [true, false] {
            var cursor: String?
            repeat {
                let page = try await (branches ? session.branches(cursor: cursor, limit: 100)
                                               : session.history(cursor: cursor, limit: 100))
                guard page.version == version else { throw ClientError.staleSelection }
                let rows = branches ? page.items : Array(page.items.reversed())
                for row in rows where row.canSelect && ids.insert(row.id).inserted { entries.append(row) }
                cursor = page.next
            } while cursor != nil
        }
        guard session.selection == name, session.snapshot.version == version,
              session.canSend, !body.backdrop.coveredByPanel else { return }
        guard !entries.isEmpty else { body.error.present("暂无可切换的回复。"); return }
        let last = session.snapshot.items.last?.id
        let rows = entries.map { item in
            let label = String(item.id.prefix(8)) + "   " + String(item.text.prefix(140))
            return ShortcutPanel.Row(key: item.id, label: label, current: item.id == last)
        }
        let panel = ShortcutPanel(.branches, theme: body.look, rows: rows) { [weak self] chosen in
            guard let self, body.shortcuts?.page == .branches else { return }
            body.closeShortcuts()
            guard let chosen, let item = entries.first(where: { $0.id == chosen.key }),
                  !chosen.current, session.selection == name, session.snapshot.version == version else { return }
            _ = SessionSheet(body, title: currentOnly ? "回退到这里？" : "切换到这条分支？",
                             detail: chosen.label, label: currentOnly ? "确认回退" : "切换分支",
                             summarize: true) { [weak self] summarize in
                self?.act { try await $0.session.checkout(item, summarize: summarize) }
            }
        }
        body.shortcuts = panel
        panel.frame = body.bounds
        panel.autoresizingMask = [.width, .height]
        body.install(panel)
        window.makeFirstResponder(panel.search)
    }
}
