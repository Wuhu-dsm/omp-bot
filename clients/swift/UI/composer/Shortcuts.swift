import OmpClient
import SwiftUI

struct ShortcutRows: View {
    var items: [String]
    var start: Int
    var selected: Int?
    let palette: Palette
    let isDark, motion: Bool
    let pick: (Int) -> Void

    var body: some View {
        let p = palette
        VStack(spacing: 2) {
            if items.isEmpty {
                Text("没有匹配项").foregroundStyle(Color(nsColor: p.muted)).frame(height: 32)
            }
            ForEach(items.indices, id: \.self) { index in
                let item = items[index]
                if let selected {
                    let focused = selected == start + index
                    Button { pick(start + index) } label: {
                        HStack(spacing: 8) {
                            Text(item).lineLimit(1).truncationMode(.tail)
                            Spacer(minLength: 8)
                            if focused { Image(systemName: "return").foregroundStyle(Color(nsColor: p.accent)) }
                        }
                        .padding(.horizontal, 10)
                        .frame(height: 32)
                        .background {
                            if focused {
                                RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous)
                                    .fill(Color(nsColor: p.picked))
                            }
                        }
                    }
                    .buttonStyle(GlassPress(motion: motion))
                    .accessibilityAddTraits(focused ? [.isSelected] : [])
                } else {
                    let pair = item.components(separatedBy: "\t")
                    HStack {
                        Text(pair[0])
                        Spacer()
                        Text(pair[1]).fontWeight(.medium).foregroundStyle(Color(nsColor: p.secondary))
                    }.padding(.horizontal, 10).frame(height: 32)
                }
            }
            Spacer(minLength: 0)
        }
        .font(.system(size: 13)).foregroundStyle(Color(nsColor: p.ink))
        .environment(\.colorScheme, isDark ? .dark : .light)
    }
}

final class ShortcutPanel: Plane, NSSearchFieldDelegate {
    enum Page: String { case history = "搜索输入历史", sessions = "切换会话", model = "选择会话模型", help = "快捷键" }
    struct Row { let key: String; let label: String }
    let page: Page
    let search = NSSearchField()
    private let surface: Panel
    private let theme: DesktopAppearance
    private let heading = caption()
    private let close: Action
    private var source: [Row]
    private var results: [Row] = []
    private var selected = 0
    private let choose: (String?) -> Void
    private var loading: Task<Void, Never>?
    private lazy var rows = NSHostingView(rootView: content())
    private var top: CGFloat { page == .help ? 46 : 84 }
    private var placeholder: String {
        switch page {
        case .model: "搜索供应商或模型"
        case .sessions: "输入标题或会话编号"
        case .history, .help: "输入曾经发送的内容"
        }
    }
    private var count: Int { min(8, max(1, Int((bounds.height - top - 54) / 34))) }

    init(_ page: Page, theme: DesktopAppearance, rows: [Row], choose: @escaping (String?) -> Void) {
        self.page = page
        self.theme = theme
        self.choose = choose
        self.source = rows
        surface = Panel(theme, .notice)
        close = Action(theme, "关闭", icon: "xmark")
        super.init(frame: .zero)
        wantsLayer = true
        heading.stringValue = page.rawValue
        heading.font = theme.font(14, weight: .semibold)
        search.delegate = self
        search.setAccessibilityLabel(page.rawValue)
        search.isHidden = page == .help
        close.perform = { [weak self] in self?.choose(nil) }
        self.rows.matchContainer()
        install(surface)
        surface.install(heading, close, search, self.rows)
        apply()
        setAccessibilityLabel(page.rawValue)
        filter()
        if theme.animatesControls {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.duration = GlassMotion.hoverDuration
            fade.fromValue = 0
            fade.toValue = 1
            layer?.add(fade, forKey: "entry")
        }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        surface.apply()
        layer?.backgroundColor = theme.palette.scrim.cgColor
        heading.textColor = theme.palette.ink
        styleInsetField(search, in: theme, placeholder: placeholder)
        close.needsDisplay = true
        rows.rootView = content()
    }

    override func layout() {
        super.layout()
        let width = min(500, bounds.width - 44)
        let height = top + CGFloat(max(1, min(count, results.count))) * 34 + 14
        surface.place(bounds.midX - width/2, bounds.midY - height/2, width, height)
        heading.place(20, 12, width - 64, 24)
        close.place(width - 40, 9, 30, 30)
        search.place(16, 46, width - 32, 26)
        rows.place(10, top, width - 20, height - top)
        rows.rootView = content()
    }

    func load(_ more: @escaping () async throws -> [String]) {
        heading.stringValue = "\(page.rawValue) · 正在读取…"
        loading = Task { [weak self] in
            do {
                let all = try await more()
                guard let self, !Task.isCancelled else { return }
                heading.stringValue = page.rawValue
                source = all.map { Row(key: $0, label: $0) }
                filter()
            } catch {
                self?.heading.stringValue = "暂时无法读取更早的记录"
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
            $0.label.localizedCaseInsensitiveContains(query) || (page == .sessions && $0.key.localizedCaseInsensitiveContains(query))
        }
        selected = 0
        rows.rootView = content()
        needsLayout = true
    }

    private func content() -> ShortcutRows {
        let start = max(0, selected - count + 1)
        let labels = results.dropFirst(start).prefix(count).map(\.label)
        return ShortcutRows(items: labels, start: start, selected: page == .help ? nil : selected,
                            palette: theme.palette, isDark: theme.isDark, motion: theme.animatesControls,
                            pick: { [weak self] in self?.pick($0) })
    }

    private func pick(_ index: Int) {
        guard results.indices.contains(index) else { return }
        choose(results[index].key)
    }

    func handle(_ event: NSEvent) -> Bool {
        if (search.currentEditor() as? NSTextView)?.hasMarkedText() == true { return false }
        switch event.keyCode {
        case 53, 122: choose(nil)
        case 36, 76:
            if !event.isARepeat && page != .help { pick(selected) }
        case 125, 126:
            selected = max(0, min(results.count - 1, selected + (event.keyCode == 125 ? 1 : -1)))
            rows.rootView = content()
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
        case .model: rows = completions.modelRows
        case .help:
            rows = ["切换会话\t⌘ K", "搜索输入历史\t⌘ R", "浏览历史\t首行 ↑ / 末行 ↓", "换行\t⇧ ↩",
                    "向前或向后查找字符\t⌃ ] / ⌃ ⌥ ]", "剪切选区或前一词\t⌃ W",
                    "粘回或轮换剪切记录\t⌃ Y / ⌥ Y", "关闭面板\tEsc"].map { .init(key: "", label: $0) }
        case .sessions:
            let list = sidebar.host.rootView
            rows = list.runs.map { .init(key: $0.conversation, label: list.names[$0.conversation] ?? $0.conversation) }
        case .history:
            rows = editor.recall.prompts().map { .init(key: $0, label: $0) }
        }
        let panel = ShortcutPanel(page, theme: look, rows: rows) { [weak self] choice in
            guard let self, shortcuts?.page == page else { return }
            closeShortcuts()
            guard let choice else { return }
            if page == .model { completions.confirmModel(choice) }
            else if page == .sessions { sidebar.onSelect?(choice) }
            else if page == .history, editor.input.isEditable {
                editor.attachments.items = []
                editor.replace(choice)
                editor.onEdit?(choice)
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
    func routeKey(_ event: NSEvent, shielded: Bool, inspector: Inspector, showInspector: Bool) -> Bool {
        if shielded {
            if event.keyCode == 53 { dismissOverlay(); return true }
            if let draft = outbox.draft, window?.firstResponder === draft.input { return true }
            if window?.firstResponder === editor.input && [36, 76].contains(event.keyCode) { return true }
        }
        if !shielded, card.state?.token == nil, state.review == nil {
            if outbox.handle(event) || reading.handle(event) { return true }
            if completions.handle(event) || handleEditing(event) { return true }
        }
        if event.keyCode == 53 && showInspector && (inspector.showingAppearance || !state.interruptible) {
            inspector.onClose?()
            return true
        }
        if !card.covered && card.key(event) { return true }
        let flags = event.modifierFlags.intersection([.control, .command, .shift, .option])
        if flags == .control || flags == .command {
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "b": toggleSidebar()
            case "t": transcript.toggleThinking()
            default: return false
            }
            return true
        }
        if event.keyCode == 53 {
            if !error.isHidden { error.present(nil); return true }
            if state.interruptible { editor.onCancel?(); return true }
            if window?.firstResponder === editor.input { window?.makeFirstResponder(nil); return true }
        }
        guard !shielded && card.state?.token == nil && state.review == nil else { return false }
        if let focus = window?.firstResponder as? NSView, !focus.isHiddenOrHasHiddenAncestor,
           focus is NSControl || focus.isDescendant(of: heading) || focus.isDescendant(of: sidebar) ||
            focus.isDescendant(of: inspector) || focus.isDescendant(of: editor) { return false }
        return scenery.handleKey(event)
    }
}
