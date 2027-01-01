import SwiftUI
import OmpClient

extension RunState {
    var label: String {
        switch self {
        case .queued: "排队中"
        case .preparing: "准备中"
        case .running: "生成中"
        case .waiting: "待审批"
        case .cancelling: "正在中断"
        case .completed: "已完成"
        case .failed: "失败"
        case .cancelled: "已中断"
        case .uncertain: "待核对"
        case .resolved: "已处理"
        }
    }

    var statusSymbol: String? {
        switch self {
        case .queued: "clock"
        case .preparing: "circle.dotted"
        case .waiting: "hand.raised.fill"
        case .cancelling: "stop.circle"
        case .failed: "exclamationmark.circle.fill"
        case .cancelled: "slash.circle"
        case .uncertain: "questionmark.circle.fill"
        case .running, .completed, .resolved: nil
        }
    }
}

extension Run {
    var sidebarStatus: RunState { summaryState ?? state }
}

struct RunStatusMark: View {
    static let slotWidth: CGFloat = 16
    let state: RunState
    let palette: Palette
    let motion: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorSchemeContrast) private var contrast
    private var pulsing = State(initialValue: false)

    private var animate: Bool { motion && !reduceMotion && contrast != .increased }
    private var tint: NSColor {
        if contrast == .increased { return palette.ink }
        return switch state {
        case .waiting: palette.statusBlue
        case .uncertain: palette.warning
        case .failed: palette.error
        case .running: palette.secondary
        case .preparing, .cancelling: palette.secondary
        default: palette.muted
        }
    }

    var body: some View {
        Group {
            switch state {
            case .preparing:
                if animate {
                    ProgressView().controlSize(.small).scaleEffect(0.55)
                } else {
                    Image(systemName: state.statusSymbol!)
                }
            case .running:
                HStack(spacing: 2) {
                    ForEach(0..<3, id: \.self) { index in
                        let height: CGFloat = animate ? (pulsing.wrappedValue ? 10 : 4) : 3
                        Capsule().frame(width: 3, height: height)
                            .opacity(animate && !pulsing.wrappedValue ? 0.52 : 1)
                            .animation(animate ? .easeInOut(duration: 0.58).repeatForever(autoreverses: true)
                                .delay(Double(index) * 0.14) : nil, value: pulsing.wrappedValue)
                    }
                }
                .onAppear { pulsing.wrappedValue = animate }
                .onChange(of: animate) { allowed in pulsing.wrappedValue = allowed }
                .onDisappear { pulsing.wrappedValue = false }
            case .completed, .resolved:
                EmptyView()
            default:
                if let symbol = state.statusSymbol { Image(systemName: symbol) }
            }
        }
        .font(.desktop(.captionStrong))
        .foregroundStyle(Color(nsColor: tint))
        .frame(width: Self.slotWidth, height: Self.slotWidth)
        .accessibilityHidden(true)
    }
}

final class Sidebar: Plane, NSTextFieldDelegate {
    let filter = NSTextField()
    private let searchBox = Plane()
    private let searchIcon = NSImageView()
    private let more, clear: Action
    private let rule = Plane()
    private var match: String?
    private var expanded = true
    var onWindow: (() -> Void)?
    var onFilterFocus: (() -> Void)?
    var filtering: Bool { filter.currentEditor() != nil }

    private let theme: DesktopAppearance
    private var runs = [Run]()
    private var current: String?
    private var titles = [String: String]()
    private var focused = false
    private(set) lazy var host = NSHostingView(rootView: content())
    var onCreate, onSettings, onAccount: (() -> Void)?
    var settingsAvailable = false
    var accountsAvailable = false
    var onWorkspace: (() -> Void)?
    var onSelect, onTitle: ((String) -> Void)?
    init(_ theme: DesktopAppearance) {
        self.theme = theme
        more = Action(theme, "更多会话操作")
        clear = Action(theme, "清空搜索")
        super.init(frame: .zero)
        wantsLayer = true
        install(searchBox, searchIcon, filter, clear, more, host, rule)
        rule.wantsLayer = true
        rule.passesClicks = true
        host.matchContainer()
        searchBox.wantsLayer = true
        searchBox.layer?.cornerRadius = 18
        searchIcon.image = NianGaoIcon.fieldSearch.image(theme, size: 18)
        searchIcon.setAccessibilityElement(false)
        filter.delegate = self
        filter.setAccessibilityLabel("搜索会话")
        filter.maximumNumberOfLines = 1
        filter.cell?.usesSingleLineMode = true
        filter.cell?.isScrollable = true
        more.image = NianGaoIcon.more.image(theme, size: 16)
        more.perform = { [weak self] in
            guard let self else { return }
            showMenu(from: more)
        }
        clear.image = NianGaoIcon.close.image(theme, size: 13)
        clear.perform = { [weak self] in self?.resetFilter() }
        clear.isHidden = true
        apply()
    }

    required init?(coder: NSCoder) { nil }

    private func content() -> SidebarContent {
        SidebarContent(runs: runs, current: current, names: titles,
                       query: filter.stringValue, match: match, expanded: expanded, visible: !isHiddenOrHasHiddenAncestor,
                       palette: theme.palette, dark: theme.isDark,
                       motion: theme.animatesControls && focused,
                       select: { [weak self] in self?.onSelect?($0) },
                       title: { [weak self] in self?.onTitle?($0) })
    }

    func apply() {
        let p = theme.palette
        layer?.backgroundColor = p.stock.cgColor
        rule.layer?.backgroundColor = p.line.cgColor
        styleInsetField(filter, in: theme, placeholder: "搜索")
        filter.font = theme.font(.labelStrong, size: 13.5)
        filter.focusRingType = .none
        filter.layer?.borderWidth = 0
        searchIcon.contentTintColor = p.section
        updateFocus(filtering)
        more.needsDisplay = true
        clear.needsDisplay = true
        host.rootView = content()
    }

    private func updateFocus(_ active: Bool) {
        let p = theme.palette
        searchBox.layer?.backgroundColor = (active ? p.panel : p.composer).cgColor
        searchBox.layer?.borderColor = (active ? p.focus : p.highContrast ? p.ink : p.line).cgColor
        searchBox.layer?.borderWidth = p.highContrast || active ? DesktopStroke.focus : 1
    }

    func showMenu(from anchor: NSView) {
        optionsMenu().popUp(positioning: nil, at: CGPoint(x: 0, y: anchor.isFlipped ? anchor.bounds.maxY + 4 : -4), in: anchor)
    }

    func optionsMenu() -> NSMenu {
        let list = NSMenu()
        list.autoenablesItems = false
        func item(_ title: String, _ action: Selector, enabled: Bool = true) {
            let option = list.addItem(withTitle: title, action: action, keyEquivalent: "")
            option.target = self
            option.isEnabled = enabled
        }
        item("新建会话", #selector(createSession))
        item("新建窗口", #selector(newWindow))
        if onWorkspace != nil { item("打开工作区…", #selector(openWorkspace)) }
        list.addItem(.separator())
        if let body = window?.contentView as? Workspace {
            let canBrowse = body.state.approval == nil && body.state.review == nil
            item("搜索会话", #selector(searchSessions), enabled: canBrowse)
            item(body.sidebar.isHidden ? "展开会话栏" : "收起会话栏", #selector(toggleSidebar))
            item(expanded ? "折叠会话列表" : "展开会话列表", #selector(toggleGroup))
            item("会话动态", #selector(activity))
            item(body.aside.presented ? "收起侧边聊天" : "侧边聊天", #selector(sideChat),
                 enabled: body.state.connected && canBrowse)
            item("查看用量", #selector(usage), enabled: canBrowse)
            if theme.options.controls.showMemory && !body.status.memory.value.isEmpty {
                list.addItem(withTitle: body.status.memory.value, action: nil, keyEquivalent: "").isEnabled = false
            }
            list.addItem(.separator())
        }
        item(theme.isDark ? "切换到浅色" : "切换到深色", #selector(toggleTheme))
        if accountsAvailable { item("供应商与账号", #selector(accounts)) }
        item(settingsAvailable ? "设置" : "外观设置", #selector(settings))
        return list
    }

    @objc private func createSession() { onCreate?() }
    @objc private func newWindow() { onWindow?() }
    @objc private func openWorkspace() { onWorkspace?() }
    @objc private func accounts() { onAccount?() }
    @objc private func settings() { onSettings?() }
    @objc private func toggleTheme() { theme.toggleTheme() }
    @objc private func toggleSidebar() { (window?.contentView as? Workspace)?.toggleSidebar() }
    @objc private func activity() { (window?.contentView as? Workspace)?.toggleInspector() }
    @objc private func searchSessions() { (window?.contentView as? Workspace)?.rail.search.perform?() }
    @objc private func usage() {
        guard let body = window?.contentView as? Workspace, !body.backdrop.coveredByPanel else { return }
        body.dismissOverlay()
        body.status.showUsage()
    }
    @objc private func sideChat() {
        guard let body = window?.contentView as? Workspace, body.state.connected,
              !body.backdrop.coveredByPanel, body.state.approval == nil, body.state.review == nil else { return }
        if body.aside.presented { body.aside.close() } else { body.aside.open() }
    }
    @objc private func toggleGroup() {
        expanded.toggle()
        match = nil
        host.rootView = content()
    }

    func controlTextDidBeginEditing(_ obj: Notification) {
        onFilterFocus?()
        updateFocus(true)
    }

    func controlTextDidEndEditing(_ obj: Notification) {
        match = nil
        updateFocus(false)
        host.rootView = content()
    }

    func controlTextDidChange(_ obj: Notification) {
        filterChanged()
    }

    private func resetFilter() {
        filter.stringValue = ""
        filterChanged()
        window?.makeFirstResponder(filter)
    }

    private func filterChanged() {
        match = nil
        clear.isHidden = filter.stringValue.isEmpty
        host.rootView = content()
        needsLayout = true
    }

    func handleFilter(_ event: NSEvent) -> Bool {
        guard let editor = filter.currentEditor() as? NSTextView, !editor.hasMarkedText() else { return false }
        // Return false to the native field editor, never to chat shortcuts.
        if let workspace = window?.contentView as? Workspace, workspace.handleNavigation(event) { return true }
        let flags = event.modifierFlags.intersection([.command, .control, .option, .shift])
        if !flags.isEmpty { return event.keyCode == 36 || event.keyCode == 76 }
        switch event.keyCode {
        case 53:
            if filter.stringValue.isEmpty { window?.makeFirstResponder(nil) } else { resetFilter() }
        case 125, 126:
            let hits = host.rootView.visibleRuns
            guard !hits.isEmpty else { return true }
            let current = hits.firstIndex { $0.conversation == match } ?? -1
            let next = min(hits.count - 1, max(0, current + (event.keyCode == 125 ? 1 : -1)))
            match = hits[next].conversation
            host.rootView = content()
        case 36, 76:
            let hits = host.rootView.visibleRuns
            guard !event.isARepeat else { return true }
            // A refresh can remove the keyboard selection. Never substitute
            // a different conversation for a previously highlighted one.
            let selected = match == nil ? hits.first : hits.first { $0.conversation == match }
            if let selected { onSelect?(selected.conversation) }
        default: return false
        }
        return true
    }

    func update(_ list: [Run], current: String?, names: [String: String]) {
        guard list != runs || current != self.current || names != titles else { return }
        runs = list
        self.current = current
        titles = names
        host.rootView = content()
    }

    func setFocused(_ value: Bool) {
        guard focused != value else { return }
        focused = value
        host.rootView = content()
    }

    override func viewDidHide() { super.viewDidHide(); host.rootView = content() }
    override func viewDidUnhide() { super.viewDidUnhide(); host.rootView = content() }

    override func layout() {
        super.layout()
        let width = bounds.width
        rule.place(width - 1, 0, 1, bounds.height)
        more.place(width - 39, 18, 24, 24)
        searchBox.place(12, 12, width - 60, 36)
        searchIcon.place(25, 21, 18, 18)
        clear.place(searchBox.frame.maxX - 28, 19, 22, 22)
        let end = clear.isHidden ? searchBox.frame.maxX - 12 : clear.frame.minX - 2
        filter.placeLine(x: 50, centerY: 30, width: end - 50)
        host.place(0, 60, width, bounds.height - 68)
    }
}

struct SidebarContent: View {
    let runs: [Run]
    let current: String?
    let names: [String: String]
    let query: String
    let match: String?
    let expanded: Bool
    let visible: Bool
    let palette: Palette
    let dark, motion: Bool
    let select, title: (String) -> Void

    @Namespace var selection
    @Environment(\.colorSchemeContrast) var contrast
    private var ink: Color { Color(nsColor: palette.ink) }
    private var secondary: Color { contrast == .increased ? ink : Color(nsColor: palette.secondary) }
    var visibleRuns: [Run] { expanded || !query.isEmpty ? filtered(query) : [] }

    func filtered(_ query: String) -> [Run] {
        guard !query.isEmpty else { return runs }
        return runs.filter { run in
            run.conversation.localizedCaseInsensitiveContains(query) ||
                names[run.conversation]?.localizedCaseInsensitiveContains(query) == true
        }
    }

    var body: some View {
        Group {
            if expanded || !query.isEmpty { conversations }
            else { Color.clear.accessibilityHidden(true) }
        }
        .padding(.horizontal, 12)
        .foregroundStyle(ink)
        .font(.desktop(.body))
        .lineLimit(1)
        .buttonStyle(DesktopPress(motion: motion, palette: palette))
        .environment(\.colorScheme, dark ? .dark : .light)
    }

    private var conversations: some View {
        GeometryReader { viewport in
            let frame = CGRect(origin: .zero, size: viewport.size)
            let matches = visibleRuns
            let target = (match ?? current).flatMap { key in matches.first { $0.conversation == key } }
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 3) {
                        if matches.isEmpty {
                            Text(query.isEmpty ? "暂无会话" : "没有匹配的会话").font(.desktop(.caption)).foregroundStyle(secondary)
                                .padding(.horizontal, 10).frame(height: 32)
                        }
                        ForEach(matches, id: \.conversation) { run in
                            row(run)
                                .onGeometryChange(for: Bool.self) { [visible] cell in
                                    visible && cell.frame(in: .named("sessions")).intersects(frame)
                                } action: { shown in
                                    if shown, names[run.conversation] == nil { title(run.conversation) }
                                }
                                .transition(.opacity.combined(with: .offset(y: -5)))
                        }
                    }
                    .animation(motion ? DesktopMotion.selection : nil, value: current)
                    .animation(motion ? DesktopMotion.selection : nil, value: runs.count)
                }
                .coordinateSpace(name: "sessions")
                .accessibilityLabel("会话列表")
                .task(id: target?.id) {
                    if let target { proxy.scrollTo(target.conversation) }
                }
            }
        }
    }

    func rowTitle(for key: String) -> String { names[key] ?? "会话" }

    @ViewBuilder
    private func status(for state: RunState, selected: Bool) -> some View {
        if selected && state == .completed {
            Image(systemName: "checkmark")
                .font(.desktop(.captionStrong, size: 11))
                .foregroundStyle(ink)
                .frame(width: RunStatusMark.slotWidth, height: RunStatusMark.slotWidth)
                .accessibilityHidden(true)
        } else {
            RunStatusMark(state: state, palette: palette, motion: motion)
        }
    }

    private func row(_ run: Run) -> some View {
        let key = run.conversation
        let name = rowTitle(for: key)
        let selected = current == key
        let state = run.sidebarStatus
        return Button { select(key) } label: {
            HStack(spacing: 10) {
                SessionArtwork(conversation: key)
                Text(name).font(.desktop(selected ? .labelStrong : .label, size: 13.5))
                    .frame(maxWidth: .infinity, alignment: .leading)
                status(for: state, selected: selected)
                    .id(state)
                    .transition(.opacity)
                    .animation(motion ? DesktopMotion.hover : nil, value: state)
            }
            .padding(.leading, 8).padding(.trailing, 10).frame(height: 45)
            .foregroundStyle(ink)
        }
        .background {
            if selected {
                DesktopSurface(palette: palette, role: dark ? .row : .badge)
                    .matchedGeometryEffect(id: "selected", in: selection)
            }
            if match == key {
                RoundedRectangle(cornerRadius: DesktopMetrics.controlRadius)
                    .strokeBorder(Color(nsColor: palette.focus), lineWidth: DesktopStroke.focus)
            }
        }
        .help(name + " · " + state.label)
        .accessibilityLabel(Text(name))
        .accessibilityValue(Text(state.label))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

}
