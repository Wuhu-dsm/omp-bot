import AppKit
import SwiftUI
import OmpClient

@MainActor
final class QuickPicker: DesktopOverlay, NSTextFieldDelegate {
    enum Scope { case session, turn, task }
    unowned let workspace: Workspace
    var models: ModelMenu { workspace.completions.modelsMenu }
    var look: DesktopAppearance { workspace.look }
    let card: Panel
    let dismiss: Action
    let search = NSTextField()
    let results = QuickResults()
    let ribbon: EffortRibbon
    private let lens = NSImageView()
    private let divider = Plane(), rule = Plane()
    private let note = caption(), total = caption(), task = caption("任务模型"), keys = caption()
    private(set) lazy var rail = NSHostingView(rootView: filters)
    private(set) lazy var detail = NSHostingView(rootView: preview)
    private let savedRange: NSRange
    private let initial: Scope
    private(set) var scope: Scope
    private var queryJob: Task<Void, Never>?
    private var ranked: [String]?
    private var searchIssue: String?
    private var acceptWhenRanked = false
    private var pendingReload = false
    private var provider: String?
    private var pending: ModelSelection?
    private var entries = [QuickEntry]()
    private var chartScope = Set<String>()
    private(set) var focus: String?
    private(set) var page: ModelCenter?
    private var current: ModelSelection? {
        scope == .turn ? models.once ?? models.selected : models.selected
    }
    private var activeID: String? { scope == .task ? models.taskModel ?? models.sessionModel : current?.model }
    private var roles: Bool { scope != .task && search.stringValue.trimmingCharacters(in: .whitespaces).hasPrefix("@") }
    private var providers: [String] {
        Array(Set(models.options.map(\.provider))).sorted()
    }
    var highlighted: QuickEntry? { entries.first { $0.id == focus } }
    private var filters: ProviderRail {
        let names = (page?.items ?? []).reduce(into: [String: String]()) {
            $0[$1.provider] = $1.providerTitle
        }
        return ProviderRail(look: look, providers: providers, names: names, selected: provider,
                            pick: { [weak self] in self?.filter($0) })
    }

    private var preview: QuickPreview {
        QuickPreview(look: look, page: page, entry: highlighted, selectors: chartScope,
                     visible: Set(entries.map(\.selector))) { [weak self] selector in
            guard let self, !roles, let entry = entries.first(where: { $0.selector == selector }) else { return }
            highlight(entry.id)
        }
    }

    init(_ workspace: Workspace, scope: Scope, query: String) {
        self.workspace = workspace
        self.scope = scope
        initial = scope
        savedRange = workspace.editor.input.selectedRange()
        card = Panel(workspace.look, .tool)
        dismiss = Action(workspace.look, "关闭", style: .subtle)
        ribbon = EffortRibbon(workspace.look)
        super.init(frame: workspace.bounds)
        workspace.quickPicker = self
        workspace.install(self)
        autoresizingMask = [.width, .height]
        search.isBordered = false
        search.isBezeled = false
        search.drawsBackground = false
        search.usesSingleLineMode = true
        search.focusRingType = .none
        search.setAccessibilityLabel("搜索模型或轮换角色")
        search.stringValue = query
        search.delegate = self
        lens.image = NianGaoIcon.fieldSearch.image(look, size: 19)
        dismiss.image = NianGaoIcon.close.image(look, size: 17)
        dismiss.radius = 14
        dismiss.perform = { [weak self] in self?.back() }
        divider.wantsLayer = true
        rule.wantsLayer = true
        total.alignment = .right
        total.font = look.font(.label)
        task.font = look.font(.bodyStrong)
        note.font = look.font(.caption)
        keys.font = look.font(.caption)
        keys.alignment = .right
        rail.matchContainer()
        detail.matchContainer()
        install(card)
        card.install(search, lens, total, task, dismiss, results, rail, detail, divider, rule, ribbon, note, keys)
        ribbon.changed = { [weak self] value in
            guard let self, let entry = highlighted else { return }
            pending = ModelSelection(model: entry.model, effort: value)
            paintRibbon()
        }
        ribbon.ended = { [weak self] in
            guard let self, pendingReload else { return }
            pendingReload = false
            reload()
        }
        page = models.directory
        setAccessibilityLabel(scope == .turn ? "仅本轮模型" : "快速选择模型")
        window?.makeFirstResponder(search)
        apply()
        (search.currentEditor() as? NSTextView)?.setSelectedRange(NSRange(location: query.utf16.count, length: 0))
        layoutSubtreeIfNeeded()
        let fromBelow = card.frame.midY < workspace.editor.convert(workspace.editor.bounds, to: self).midY
        card.reveal(fromBelow: fromBelow)
        if !query.isEmpty { rank() }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        card.apply()
        let p = look.palette
        search.font = look.font(.input, size: 16)
        search.textColor = p.ink
        (search.currentEditor() as? NSTextView)?.insertionPointColor = p.ink
        note.textColor = p.secondary
        keys.textColor = p.secondary
        total.textColor = p.muted
        task.textColor = p.warning
        dismiss.needsDisplay = true
        lens.contentTintColor = p.secondary
        divider.layer?.backgroundColor = p.line.cgColor
        rule.layer?.backgroundColor = p.line.cgColor
        reload()
    }

    func received(_ next: ModelCenter?) {
        guard workspace.quickPicker === self else { return }
        page = next
        reload()
    }

    private func reload() {
        if ribbon.tracking { pendingReload = true; return }
        let prior = focus
        let query = search.stringValue.trimmingCharacters(in: .whitespaces)
        let data = queryJob == nil && searchIssue == nil
            ? models.quickItems(query, provider: provider, roles: roles, page: page, ranked: ranked, reset: scope == .session)
            : []
        entries = data
        // Keep the chart stable as the user types. Only matches can receive focus.
        let allowed = Set(models.options.map(\.id))
        chartScope = Set((page?.items ?? []).lazy.filter { [provider] item in
            allowed.contains(item.id) && (provider == nil || provider == item.provider)
        }.map(\.selector))
        let hint = scope == .task ? "搜索任务模型" : scope == .turn ? "仅本轮 · 搜索模型，@ 查角色" : "搜索模型，@ 查角色"
        task.isHidden = scope != .task
        dismiss.identify(search.stringValue.isEmpty ? "关闭" : "清空搜索")
        total.stringValue = data.filter { !$0.reset }.count.formatted()
        total.setAccessibilityLabel(roles ? "角色数量" : "模型数量")
        search.placeholderAttributedString = NSAttributedString(string: hint, attributes: [.foregroundColor: look.palette.muted])
        search.setAccessibilityLabel(hint)
        if let prior, data.contains(where: { $0.id == prior }) { focus = prior }
        else if ranked != nil { focus = data.first?.id }
        else { focus = data.first(where: isCurrent)?.id ?? data.first?.id }
        let empty: String
        if let searchIssue { empty = searchIssue }
        else if queryJob != nil { empty = "正在搜索模型…" }
        else if roles, page == nil { empty = models.loadingDirectory ? "正在读取角色…" : "暂时无法读取角色" }
        else { empty = roles ? "没有匹配的轮换角色" : "没有匹配的模型" }
        rail.rootView = filters
        let title = provider.map { rail.rootView.names[$0] ?? $0 } ?? "全部模型"
        let group = roles ? "轮换角色" : query.isEmpty ? title : "搜索结果"
        results.show(entries.map(row), placeholder: empty, group: group, look: look) { [weak self] id in
            self?.click(id)
        }
        rail.isHidden = roles
        paintSelection()
        layoutSubtreeIfNeeded()
        if let active = results.cells.first(where: { $0.rootView.focused }) { active.scrollToVisible(active.bounds) }
    }

    private func isCurrent(_ entry: QuickEntry) -> Bool {
        if let role = entry.role {
            // A local override has not changed the SDK's session cursor.
            // An explicitly picked model has no implicit quick role.
            if let local = scope == .turn ? models.once ?? models.initial : models.initial {
                return entry.model == local.model && role.id == local.role
            }
            return role.id == page?.currentRole
        }
        return !entry.reset && entry.model == activeID
    }

    private func row(_ entry: QuickEntry) -> QuickResult {
        return QuickResult(entry: entry, focused: entry.id == focus, current: isCurrent(entry),
                           look: look, source: models.source)
    }

    private func paintSelection() {
        paintRibbon()
        detail.rootView = preview
        needsLayout = true
    }

    private func paintRibbon() {
        let selected = highlighted
        let isModel = selected?.reset == false && !roles && scope != .task
        ribbon.isHidden = !isModel
        note.isHidden = isModel
        if !isModel {
            if roles { note.stringValue = "使用角色的模型与思考强度" }
            else if scope == .task { note.stringValue = "仅本会话的子任务 · ⌥P 返回" }
            else { note.stringValue = selected?.reset == true ? "清除本会话的模型与思考覆盖" : "清除搜索可返回全部模型" }
        }
        let value = selected?.option?.projectedEffort(pending?.effort ?? current?.effort, from: selected?.info)
        ribbon.display(selected?.selector ?? "", levels: selected?.option?.levels ?? [], level: value)
    }

    override func layout() {
        super.layout()
        let short = bounds.height <= 500
        let compact = bounds.height <= 700
        let slim = bounds.width <= 710
        let preferred = roles ? NSSize(width: 420, height: 310) :
            NSSize(width: slim ? 560 : 610, height: compact ? 402 : 425)
        let area = anchored(preferred, for: .picker, in: workspace)
        let width = area.width, height = area.height
        card.present(short ? .compactTool : .tool)
        card.place(area.minX, area.minY, width, height)

        let head: CGFloat = compact ? 46 : 58
        let foot: CGFloat = compact ? 46 : 54
        let inset: CGFloat = roles ? 4 : 10
        let body = height - head - foot - 2 * inset
        let railWidth: CGFloat = roles ? 0 : 45
        let gap: CGFloat = bounds.width <= 590 ? 5 : 8
        detail.isHidden = roles || bounds.width <= 590
        let previewWidth: CGFloat = detail.isHidden ? 0 : slim ? 162 : 197
        let first = roles ? 12 : 12 + railWidth + gap
        let last = width - 12 - previewWidth - (detail.isHidden ? 0 : gap)
        rail.place(12, head + inset, railWidth, body)
        results.sizeRows(short: short)
        results.place(first, head + inset, last - first, body)
        detail.place(width - 12 - previewWidth, head + inset, previewWidth, body)

        let offset: CGFloat = task.isHidden ? 0 : 72
        task.placeLine(x: 23, centerY: head / 2, width: offset)
        lens.place(23 + offset, head / 2 - 9.5, 19, 19)
        search.place(52 + offset, head / 2 - 11, width - 155 - offset, 22)
        total.placeLine(x: width - 105, centerY: head / 2, width: 44)
        dismiss.place(width - 48, head / 2 - 14, 28, 28)
        divider.place(17, head - 1, width - 34, 1)
        rule.place(17, height - foot, width - 34, 1)
        let hints: CGFloat = width < 550 ? 63 : 131
        let center = height - foot / 2
        keys.stringValue = width < 550 ? "↵　切换" : "↑↓　浏览　　↵　切换"
        keys.placeLine(x: width - 23 - hints, centerY: center, width: hints)
        let available = width - 60 - hints
        ribbon.place(23, center - 16, min(357, available), 32)
        note.placeLine(x: 23, centerY: center, width: available)
    }

    override func mouseDown(with event: NSEvent) {
        if !card.frame.contains(convert(event.locationInWindow, from: nil)) { cancel() }
    }

    private func back() {
        if search.stringValue.isEmpty { cancel(); return }
        search.stringValue = ""
        rank()
        window?.makeFirstResponder(search)
    }

    func controlTextDidChange(_ notification: Notification) {
        guard (search.currentEditor() as? NSTextView)?.hasMarkedText() != true else { return }
        if !search.stringValue.isEmpty { focus = nil }
        rank()
    }

    private func rank() {
        queryJob?.cancel()
        queryJob = nil
        acceptWhenRanked = false
        searchIssue = nil
        ranked = nil
        defer { reload() }
        let value = search.stringValue.trimmingCharacters(in: .whitespaces)
        guard !roles, !value.isEmpty, let link = models.session?.connection,
              link.supportsModelCenter else { return }
        guard value.utf8.count <= 128 else { searchIssue = "请缩短搜索内容"; return }
        let conversation = workspace.state.selected
        // Only the SDK knows the rank of similar model names. A quick Return
        // belongs to this query, never the first row of the previous list.
        queryJob = Task { [weak self, provider] in
            do {
                try await Task.sleep(for: .milliseconds(75))
                let data = try await link.browseModels(conversation, provider: provider, query: value, kind: "chat")
                guard let self, !Task.isCancelled, workspace.quickPicker === self,
                      models.session?.connection === link, workspace.state.selected == conversation else { return }
                ranked = data.items.map(\.id)
                queryJob = nil
                reload()
                if acceptWhenRanked { accept() }
            } catch {
                guard let self, !Task.isCancelled, workspace.quickPicker === self else { return }
                queryJob = nil
                searchIssue = "暂时无法搜索，请重新输入"
                reload()
            }
        }
    }

    private func filter(_ value: String?) {
        provider = value
        if roles { search.stringValue = "" }
        focus = nil
        rank()
        if search.currentEditor() == nil { window?.makeFirstResponder(search) }
    }

    private func toggleTask() {
        guard !ribbon.tracking, !roles, models.canPickTask else { return }
        scope = scope == .task ? initial : .task
        pending = nil
        search.stringValue = ""
        filter(nil)
    }

    private func highlight(_ id: String) {
        guard focus != id, !ribbon.tracking else { return }
        focus = id
        results.focus(id, make: row)
        paintSelection()
    }

    private func click(_ id: String) {
        guard !ribbon.tracking else { return }
        if focus == id { accept() }
        else { highlight(id) }
    }

    private func accept() {
        if queryJob != nil { acceptWhenRanked = true; return }
        guard let entry = highlighted, !ribbon.tracking else { return }
        if entry.reset { close(); models.reset(); return }
        let choice = ModelSelection(model: entry.model, effort: entry.role == nil ? ribbon.value : entry.role?.quick?.effort,
                                    role: scope == .session ? entry.role?.id : nil)
        close()
        models.request(choice, scope: scope)
    }

    private func cancel() {
        defer { close() }
        guard scope == .session, !roles, !ribbon.tracking, let current,
              pending?.model == current.model, highlighted?.model == current.model,
              let level = ribbon.value, level != current.effort else { return }
        // A plain model chosen on the welcome screen still needs its first
        // assignment. Otherwise keep the role and the original SDK level.
        let original = current.fromEffort ?? (models.initial == nil || current.role != nil ? current.effort : nil)
        models.confirm(.init(model: current.model, effort: level, role: current.role, fromEffort: original))
    }

    func close(focusInput: Bool = true) {
        guard workspace.quickPicker === self else { return }
        queryJob?.cancel()
        workspace.quickPicker = nil
        removeFromSuperview()
        let input = workspace.editor.input
        if focusInput && input.isEditable {
            workspace.window?.makeFirstResponder(input)
            if NSMaxRange(savedRange) <= input.string.utf16.count { input.setSelectedRange(savedRange) }
        }
    }

    func handle(_ event: NSEvent) -> Bool {
        if (search.currentEditor() as? NSTextView)?.hasMarkedText() == true { return false }
        let mods = event.modifierFlags.intersection([.control, .command, .option, .shift])
        if workspace.quickGesture(event), models.canPickTask {
            if !event.isARepeat { toggleTask() }
            return true
        }
        guard mods.isEmpty || mods == .shift else { return false }
        if ribbon.tracking {
            if event.keyCode == 53 { ribbon.cancelOperation(nil) }
            return true
        }
        switch event.keyCode {
        case 53:
            back()
        case 36, 76:
            guard mods.isEmpty else { return false }
            if !event.isARepeat { accept() }
        case 123, 124:
            return ribbon.step(event.keyCode == 123 ? -1 : 1)
        case 115, 119, 125, 126, 116, 121:
            guard !entries.isEmpty else { return true }
            let index = entries.firstIndex { $0.id == focus } ?? 0
            let last = entries.count - 1
            let next = switch event.keyCode {
            case 115: 0
            case 119: last
            case 116: max(0, index - results.pageSize)
            case 121: min(last, index + results.pageSize)
            case 125: (index + 1) % entries.count
            default: (index + last) % entries.count
            }
            highlight(entries[next].id)
        case 48:
            guard !roles else { return false }
            let all = [nil] + providers.map(Optional.some)
            let position = all.firstIndex(of: provider) ?? 0
            filter(all[(position + (mods == .shift ? -1 : 1) + all.count) % all.count])
        default: return false
        }
        return true
    }
}
