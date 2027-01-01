import OmpClient
import SwiftUI

struct ShortcutRows: View {
    let items: [ShortcutPanel.Row]
    let page: ShortcutPanel.Page
    let selected: Int
    let query: String
    let message: String?
    let palette: Palette
    let template, searchIcon: NSImage
    let isDark, motion: Bool
    let pick: (Int) -> Void

    private var symbol: String {
        switch page {
        case .history: "clock.arrow.circlepath"
        case .sessions: "bubble.left"
        case .branches: "arrow.triangle.branch"
        case .help: "keyboard"
        }
    }

    var body: some View {
        let p = palette
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: page == .sessions ? 1 : 2) {
                    if let message {
                        Text(message).foregroundStyle(Color(nsColor: p.secondary)).padding(10)
                    } else if !items.isEmpty && page != .help {
                        Text(page == .sessions ? "会话" : page.rawValue).font(.desktop(.labelStrong))
                            .foregroundStyle(Color(nsColor: p.secondary))
                            .padding(.horizontal, 8).frame(height: page == .sessions ? 22 : 36).id("head")
                    }
                    ForEach(items.indices, id: \.self) { index in
                        let item = items[index].label
                        if page == .help {
                            let pair = item.components(separatedBy: "\t")
                            HStack {
                                Text(pair[0])
                                Spacer()
                                Text(pair[1]).font(.desktop(.labelStrong)).foregroundStyle(Color(nsColor: p.secondary))
                            }.padding(.horizontal, 10).frame(height: 35)
                        } else {
                            SearchResult(icon: symbol, title: item, detail: items[index].detail, query: query, lines: 1,
                                         selected: selected == index, palette: p, motion: motion,
                                         currentValue: items[index].current ? "当前节点" : nil,
                                         template: template) { pick(index) }
                                .id(index)
                        }
                    }
                }
            }
            .overlay {
                if items.isEmpty && message == nil {
                    if page == .sessions {
                        VStack(spacing: 6) {
                            Image(nsImage: searchIcon).renderingMode(.template)
                                .frame(width: 28, height: 28).accessibilityHidden(true)
                            Text(query.isEmpty ? "暂无会话" : "没有找到相关会话")
                                .font(.desktop(.labelStrong)).foregroundStyle(Color(nsColor: p.ink))
                            Text(query.isEmpty ? "新建会话后就能在这里找到它" : "换个标题或会话编号试试")
                        }
                        .foregroundStyle(Color(nsColor: p.secondary))
                    } else {
                        Text("无匹配项").foregroundStyle(Color(nsColor: p.secondary))
                    }
                }
            }
            .task(id: selected) {
                if selected == 0 { proxy.scrollTo("head", anchor: .top) }
                else if items.indices.contains(selected) { proxy.scrollTo(selected) }
            }
            .id(query)
        }
        .font(.desktop(.label)).foregroundStyle(Color(nsColor: p.ink))
        .environment(\.colorScheme, isDark ? .dark : .light)
    }
}

final class ShortcutPanel: DesktopOverlay, NSTextFieldDelegate {
    enum Page: String { case branches = "会话分支", history = "搜索输入历史", sessions = "切换会话", help = "快捷键" }
    struct Row {
        let key: String
        let label: String
        var detail: String = ""
        var prompt: PromptComposition?
        var current = false
        @MainActor static func history(_ prompt: PromptComposition) -> Row {
            Row(key: "", label: prompt.visibleTitle, prompt: prompt)
        }
    }
    let page: Page
    var search: NSTextField { header.field }
    private let surface: Panel
    private let theme: DesktopAppearance
    let header: SearchHeader
    private var message: String?
    private var source: [Row]
    private var results: [Row] = []
    private var selected = 0
    private let choose: (Row?) -> Void
    private var loading: Task<Void, Never>?
    private lazy var rows = NSHostingView(rootView: content())
    init(_ page: Page, theme: DesktopAppearance, rows: [Row], choose: @escaping (Row?) -> Void) {
        self.page = page
        self.theme = theme
        self.choose = choose
        self.source = rows
        surface = Panel(theme, page == .help ? .dialog : .finder)
        let prompt: String?
        switch page {
        case .history: prompt = "输入曾经发送的内容…"
        case .sessions: prompt = "搜索会话标题或编号…"
        case .branches: prompt = "搜索回复或节点编号…"
        case .help: prompt = nil
        }
        header = SearchHeader(theme, name: page.rawValue, prompt: prompt)
        super.init(frame: .zero)
        wantsLayer = true
        header.bind(self) { [weak self] in self?.choose(nil) }
        self.rows.matchContainer()
        install(surface)
        surface.install(header, self.rows)
        apply()
        setAccessibilityLabel(page.rawValue)
        filter()
        if theme.animatesControls {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.duration = DesktopMotion.enterDuration
            fade.fromValue = 0
            fade.toValue = 1
            layer?.add(fade, forKey: "entry")
        }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        surface.apply()
        layer?.backgroundColor = theme.palette.scrim.cgColor
        header.apply()
        refresh()
        needsLayout = true
    }

    override func layout() {
        super.layout()
        header.arrange(surface, in: bounds, results: rows, sessionCount: page == .sessions ? results.count : nil)
    }

    var hasLoadedHistory: Bool { loading == nil }

    func load(_ more: @escaping () async throws -> [PromptComposition]) {
        header.loading(true)
        loading = Task { [weak self] in
            do {
                let all = try await more()
                guard let self, !Task.isCancelled else { return }
                loading = nil
                header.loading(false)
                source = all.map { Row.history($0) }
                filter()
            } catch {
                guard let self, !Task.isCancelled else { return }
                loading = nil
                header.loading(false)
                message = "暂时无法读取更早的记录"
                rows.rootView = content()
            }
        }
    }

    override func viewWillMove(toSuperview newSuperview: NSView?) {
        if newSuperview == nil { loading?.cancel() }
        super.viewWillMove(toSuperview: newSuperview)
    }

    override func mouseDown(with event: NSEvent) {
        if !surface.frame.contains(convert(event.locationInWindow, from: nil)) { choose(nil) }
    }

    func controlTextDidChange(_ obj: Notification) { filter() }

    private func filter() {
        let query = search.stringValue
        results = query.isEmpty ? source : source.filter {
            $0.label.localizedCaseInsensitiveContains(query) || ((page == .sessions || page == .branches) && $0.key.localizedCaseInsensitiveContains(query))
        }
        selected = results.firstIndex(where: \.current) ?? 0
        refresh()
    }

    private func refresh() {
        rows.rootView = content()
        if page == .sessions { needsLayout = true }
    }

    private func accept() {
        guard results.indices.contains(selected) else { return }
        choose(results[selected])
    }

    private func content() -> ShortcutRows {
        let icon: NianGaoIcon = switch page {
        case .history: .clock
        case .sessions: .bubble
        case .branches: .branch
        case .help: .prefKeyboard
        }
        return ShortcutRows(items: results, page: page, selected: selected, query: search.stringValue, message: message,
                     palette: theme.palette, template: icon.image(theme, size: 18),
                     searchIcon: NianGaoIcon.search.image(theme, size: 28), isDark: theme.isDark, motion: theme.animatesControls,
                     pick: { [weak self] in self?.pick($0) })
    }

    private func pick(_ index: Int) {
        guard results.indices.contains(index) else { return }
        selected = index
        accept()
    }

    func handle(_ event: NSEvent) -> Bool {
        if (search.currentEditor() as? NSTextView)?.hasMarkedText() == true { return false }
        switch event.keyCode {
        case 53, 122: choose(nil)
        case 36, 76:
            if !event.isARepeat && page != .help { accept() }
        case 125, 126:
            selected = max(0, min(results.count - 1, selected + (event.keyCode == 125 ? 1 : -1)))
            refresh()
        default: return page == .help && !event.modifierFlags.contains(.command)
        }
        return true
    }
}

extension Workspace {
    func handleEditing(_ event: NSEvent) -> Bool {
        let flags = event.modifierFlags.intersection([.control, .command, .option, .shift])
        if flags.isEmpty && event.keyCode == 122 { openShortcuts(.help); return true }
        if flags == .control || flags == .command {
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "k": openShortcuts(.sessions); return true
            case "r" where editor.input.isEditable: openShortcuts(.history); return true
            default: break
            }
        }
        if window?.firstResponder === editor.input, editor.recall.handle(event, input: editor.input) { return true }
        return false
    }

    func closeShortcuts(focus: Bool = true) {
        guard let panel = shortcuts else { return }
        shortcuts = nil
        panel.removeFromSuperview()
        if focus && editor.input.isEditable { window?.makeFirstResponder(editor.input) }
    }

    func openShortcuts(_ page: ShortcutPanel.Page) {
        completions.dismiss()
        let rows: [ShortcutPanel.Row]
        switch page {
        case .branches: return // Requires a version-bound session listing.
        case .help:
            rows = ["切换会话\t⌘ K", "搜索输入历史\t⌘ R", "浏览历史\t首行 ↑ / 末行 ↓", "换行\t⇧ ↩",
                    "向前或向后查找字符\t⌃ ] / ⌃ ⌥ ]", "剪切选区或前一词\t⌃ W",
                    "粘回或轮换剪切记录\t⌃ Y / ⌥ Y", "关闭面板\tEsc"].map { .init(key: "", label: $0) }
        case .sessions:
            let list = sidebar.host.rootView
            let ids = list.runs.map(\.conversation)
            let counts = Dictionary(grouping: ids, by: { list.names[$0] ?? $0 }).mapValues(\.count)
            rows = ids.map { id in
                let title = list.names[id] ?? id
                return .init(key: id, label: title, detail: counts[title] == 1 || title == id ? "" : id)
            }
        case .history:
            rows = editor.recall.prompts().map { ShortcutPanel.Row.history($0) }
        }
        let panel = ShortcutPanel(page, theme: look, rows: rows) { [weak self] choice in
            guard let self, shortcuts?.page == page else { return }
            closeShortcuts()
            guard let choice else { return }
            if page == .sessions { sidebar.onSelect?(choice.key) }
            else if page == .history, editor.input.isEditable, let saved = choice.prompt?.draft() {
                editor.attachments.items = saved.items
                editor.replace(saved.text)
                editor.onEdit?(saved.text)
            }
        }
        shortcuts = panel
        panel.frame = bounds
        panel.autoresizingMask = [.width, .height]
        install(panel)
        panel.layoutSubtreeIfNeeded()
        if page != .help { window?.makeFirstResponder(panel.search) }
        else { window?.makeFirstResponder(nil) }
        if page == .history, let more = editor.recall.older { panel.load(more) }
    }
}

extension Workspace {
    func handle(_ event: NSEvent) -> Bool {
        if event.type == .keyDown && divider.dragging { return divider.handle(event) }
        guard event.type == .keyDown, !editor.input.hasMarkedText(), window?.attachedSheet == nil else { return false }
        if editor.location.handle(event) { return true }
        if let sessionSheet { return sessionSheet.handle(event) }
        if card.confirmingTakeover { return card.key(event) }
        if let settingsPanel { return settingsPanel.handle(event) }
        if let quickPicker { return quickPicker.handle(event) }
        if let composerPopup { return composerPopup.handle(event) }
        if status.usage.isPresented {
            if event.keyCode == 53 { status.escapeUsage(); return true }
            // Leave standard controls and window shortcuts to AppKit, without rerouting them to chat.
            return false
        }
        if handleProfileKeys(event) { return true }
        if !backdrop.coveredByPanel && !coverRight && sidebar.filtering { return sidebar.handleFilter(event) }
        if event.keyCode == 53 && (completions.handle(event) || editor.handleTools(event)) { return true }
        if aside.presented {
            if let input = window?.firstResponder as? NSTextView, input.hasMarkedText() { return false }
            if event.keyCode == 53 { aside.close(); return true }
            if let target = window?.firstResponder as? NSView, target.isDescendant(of: aside) { return false }
        }
        if let shortcuts { return shortcuts.handle(event) }
        if reading.search != nil { return reading.handle(event) }
        if outbox.draft?.input.hasMarkedText() == true { return false }
        if handleNavigation(event) { return true }
        if shielded {
            if event.keyCode == 53 { dismissOverlay(); return true }
            if let draft = outbox.draft, window?.firstResponder === draft.input { return true }
            if window?.firstResponder === editor.input && [36, 76].contains(event.keyCode) { return true }
        }
        if !shielded, card.state?.token == nil, state.review == nil {
            if outbox.handle(event) || reading.handle(event) { return true }
            if handleConfiguredKey(event) || completions.handle(event) || editor.handleTools(event) ||
                handleEditing(event) { return true }
        }
        if event.keyCode == 53, showInspector {
            if !inspector.slideBack() { inspector.onClose?() }
            return true
        }
        if !card.covered && card.key(event) { return true }
        let flags = event.modifierFlags.intersection([.control, .command, .shift, .option])
        if flags == .control || flags == .command {
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "b" where flags == .control || shortcutBindings == nil: toggleSidebar()
            case "t": transcript.toggleThinking()
            default: return false
            }
            return true
        }
        if event.keyCode == 53 {
            if !error.isHidden { error.present(nil); return true }
            if state.interruptible {
                // A cancelling run remains in flight while the service acknowledges it.
                if !event.isARepeat, editor.interruptible, editor.send.isEnabled { editor.onCancel?() }
                return true
            }
            if window?.firstResponder === editor.input { window?.makeFirstResponder(nil); return true }
        }
        return false
    }
}
