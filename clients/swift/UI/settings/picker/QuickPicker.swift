import AppKit
import SwiftUI
import OmpClient

@MainActor
final class QuickPicker: DesktopOverlay, NSTextFieldDelegate {
    enum Scope { case session, turn, task }
    unowned let workspace: Workspace
    var models: ModelMenu { workspace.completions.modelsMenu }
    var look: DesktopAppearance { workspace.look }
    let card, detail: Panel
    let search = NSTextField()
    let results = QuickResults()
    let ribbon: EffortRibbon
    private let lens = NSImageView()
    private let divider = Plane(), rule = Plane()
    private let note = caption()
    private lazy var columns = NSHostingView(rootView: metrics)
    private(set) lazy var rail = NSHostingView(rootView: filters)
    private var frontier: NSHostingView<ModelFrontier>?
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
    private var narrow = false
    private(set) var focus: String?
    private(set) var page: ModelCenter?
    private var current: ModelSelection? {
        scope == .turn ? models.once ?? models.selected : models.selected
    }
    private var activeID: String? { scope == .task ? models.taskModel ?? models.sessionModel : current?.model }
    private var roles: Bool { scope != .task && search.stringValue.hasPrefix("@") }
    private var providers: [String] {
        Array(Set(models.options.map(\.provider))).sorted()
    }
    var highlighted: QuickEntry? { entries.first { $0.id == focus } }
    private var metrics: QuickMetrics {
        QuickMetrics(item: nil, headings: true, narrow: narrow, roles: roles, palette: look.palette)
    }
    private var filters: ProviderRail {
        ProviderRail(look: look, providers: providers, selected: provider, task: scope == .task,
                     allowsTasks: models.canPickTask, toggleTask: { [weak self] in self?.toggleTask() },
                     cycleEffort: { [weak self] in self?.ribbon.step(1, wrap: true) },
                     pick: { [weak self] in self?.filter($0) })
    }

    init(_ workspace: Workspace, scope: Scope, query: String) {
        self.workspace = workspace
        self.scope = scope
        initial = scope
        savedRange = workspace.editor.input.selectedRange()
        card = Panel(workspace.look, .menu)
        detail = Panel(workspace.look, .menu)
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
        lens.image = NianGaoIcon.fieldSearch.image(look, size: 16)
        divider.wantsLayer = true
        rule.wantsLayer = true
        note.alignment = .center
        note.font = look.font(.caption)
        rail.matchContainer()
        columns.matchContainer()
        install(card, detail)
        card.install(search, lens, columns, results, rail, divider, rule, ribbon, note)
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
        detail.reveal(fromBelow: fromBelow)
        if !query.isEmpty { rank() }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        card.apply()
        detail.apply()
        let p = look.palette
        search.font = look.font(.body)
        search.textColor = p.ink
        (search.currentEditor() as? NSTextView)?.insertionPointColor = p.ink
        note.textColor = p.secondary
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
        let hint = scope == .task ? "搜索任务模型…" : scope == .turn ? "仅本轮 · 搜索模型，@ 查角色…" : "搜索模型，@ 查角色…"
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
        results.show(entries.map(row), placeholder: empty, groups: !roles && query.isEmpty,
                     look: look) { [weak self] id in self?.click(id) }
        rail.rootView = filters
        columns.rootView = metrics
        rail.isHidden = roles
        paintSelection()
        results.layoutSubtreeIfNeeded()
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
                           narrow: narrow, look: look, source: models.source)
    }

    private func paintSelection() {
        paintRibbon()
        if page?.points.isEmpty != false || roles || entries.isEmpty {
            frontier?.removeFromSuperview()
            frontier = nil
        } else if let page {
            let view = ModelFrontier(page: page, selected: highlighted?.selector, palette: look.palette)
            if let frontier { frontier.rootView = view }
            else {
                let host = NSHostingView(rootView: view)
                host.matchContainer()
                detail.install(host)
                frontier = host
            }
        }
        needsLayout = true
    }

    private func paintRibbon() {
        let selected = highlighted
        let isModel = selected?.reset == false && !roles && scope != .task
        ribbon.isHidden = !isModel
        note.isHidden = isModel || roles
        if !isModel {
            if scope == .task { note.stringValue = "仅本会话的子任务 · ⌥P 返回" }
            else { note.stringValue = selected?.reset == true ? "清除本会话的模型与思考覆盖" : "清除搜索可返回全部模型" }
        }
        let value = selected?.option?.projectedEffort(pending?.effort ?? current?.effort, from: selected?.info)
        ribbon.display(selected?.selector ?? "", levels: selected?.option?.levels ?? [], level: value, paused: !isModel)
    }

    override func layout() {
        super.layout()
        let width = min(536, bounds.width - 24)
        let small = width < 462
        if narrow != small { narrow = small; reload() }
        let height = anchored(NSSize(width: width, height: 344), minimum: 166, in: workspace).height
        let graphWidth = min(410, bounds.width - width - 34)
        detail.isHidden = roles || frontier == nil || graphWidth < 270 || height < 212
        let combined = width + (detail.isHidden ? 0 : graphWidth + 10)
        let area = anchored(NSSize(width: combined, height: height), minimum: 166, in: workspace)
        let editor = workspace.editor.convert(workspace.editor.bounds, to: self)
        let left = max(12, min(editor.maxX - area.width, bounds.width - 12 - area.width))
        let top = area.minY
        card.place(left, top, width, height)
        if !detail.isHidden {
            detail.place(left + width + 10, top, graphWidth, height)
            frontier?.frame = detail.bounds
        }
        let railWidth: CGFloat = roles ? 0 : 46
        let head: CGFloat = 46
        let metricsWidth: CGFloat = narrow ? 85 : 173
        let foot: CGFloat = roles ? 0 : 46
        rule.isHidden = roles
        rail.place(0, 0, railWidth, height)
        lens.place(railWidth + 16, 15, 16, 16)
        search.place(railWidth + 40, 12, width - railWidth - 85 - metricsWidth, 22)
        columns.place(width - 36 - metricsWidth, 0, metricsWidth, head)
        divider.place(railWidth, head, width - railWidth, 1)
        results.place(railWidth, head + 1, width - railWidth - 1, height - foot - head - 1)
        rule.place(railWidth, height - foot, width - railWidth, 1)
        ribbon.place(railWidth + 12, height - foot + 1, width - railWidth - 24, max(0, foot - 2))
        if !roles { note.frame = ribbon.frame.insetBy(dx: 0, dy: 12) }
    }

    override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        if !card.frame.contains(point) && (detail.isHidden || !detail.frame.contains(point)) { cancel() }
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
    }

    private func toggleTask() {
        guard !ribbon.tracking, models.canPickTask else { return }
        scope = scope == .task ? initial : .task
        search.stringValue = ""
        filter(nil)
        window?.makeFirstResponder(search)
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
            if !search.stringValue.isEmpty {
                search.stringValue = ""
                rank()
            } else { cancel() }
        case 36, 76:
            guard mods.isEmpty else { return false }
            if !event.isARepeat { accept() }
        case 123, 124:
            return ribbon.step(event.keyCode == 123 ? -1 : 1)
        case 125, 126, 116, 121:
            guard !entries.isEmpty else { return true }
            let delta = (event.keyCode == 125 || event.keyCode == 121) ? 1 : -1
            let distance = event.keyCode > 121 ? 1 : min(5, entries.count - 1)
            let index = entries.firstIndex { $0.id == focus } ?? 0
            highlight(entries[(index + delta * distance + entries.count) % entries.count].id)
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
