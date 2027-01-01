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
        case .running: palette.accent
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
                        Circle().frame(width: 3, height: 3)
                            .opacity(pulsing.wrappedValue ? 1 : 0.32)
                            .animation(animate ? .easeInOut(duration: 0.575).repeatForever(autoreverses: true)
                                .delay(Double(index) * 0.13) : nil, value: pulsing.wrappedValue)
                    }
                }
                .onAppear { pulsing.wrappedValue = true }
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
    private let workspace: String
    private var runs = [Run]()
    private var current: String?
    private var titles = [String: String]()
    private var repeated = Set<String>()
    private var focused = false
    private(set) lazy var host = NSHostingView(rootView: content())
    var onCreate, onSettings, onAccount: (() -> Void)?
    var settingsAvailable = false {
        didSet { if settingsAvailable != oldValue { host.rootView = content() } }
    }
    var accountsAvailable = false {
        didSet { if accountsAvailable != oldValue { host.rootView = content() } }
    }
    var onProject: (() -> Void)? { didSet { host.rootView = content() } }
    var onSelect, onTitle: ((String) -> Void)?
    var settingsSelected = false {
        didSet { if oldValue != settingsSelected { host.rootView = content() } }
    }

    init(_ theme: DesktopAppearance, workspace: String) {
        self.theme = theme
        self.workspace = workspace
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
        filter.setAccessibilityLabel("搜索会话标题或编号")
        filter.maximumNumberOfLines = 1
        filter.cell?.usesSingleLineMode = true
        filter.cell?.isScrollable = true
        more.image = NianGaoIcon.more.image(theme, size: 16)
        more.perform = { [weak self] in self?.showMenu() }
        clear.image = NianGaoIcon.close.image(theme, size: 13)
        clear.perform = { [weak self] in self?.resetFilter() }
        clear.isHidden = true
        apply()
    }

    required init?(coder: NSCoder) { nil }

    private func content() -> SidebarContent {
        SidebarContent(workspace: workspace, runs: runs, current: current, names: titles, repeated: repeated,
                       query: filter.stringValue, match: match, expanded: expanded, toggleGroup: { [weak self] in
                           guard let self else { return }
                           expanded.toggle()
                           match = nil
                           host.rootView = content()
                       },
                       settingsSelected: settingsSelected, visible: !isHiddenOrHasHiddenAncestor,
                       palette: theme.palette, dark: theme.isDark,
                       motion: theme.animatesControls && focused,
                       project: onProject, account: accountsAvailable ? onAccount : nil,
                       settingsAvailable: settingsAvailable,
                       newWindow: { [weak self] in self?.onWindow?() },
                       create: { [weak self] in self?.onCreate?() },
                       settings: { [weak self] in self?.onSettings?() },
                       select: { [weak self] in self?.onSelect?($0) },
                       title: { [weak self] in self?.onTitle?($0) })
    }

    func apply() {
        let p = theme.palette
        layer?.backgroundColor = p.chrome.cgColor
        rule.layer?.backgroundColor = p.line.cgColor
        styleInsetField(filter, in: theme, placeholder: "搜索")
        filter.font = theme.font(.bodyStrong)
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

    private func showMenu() {
        let list = NSMenu()
        func item(_ title: String, _ action: Selector) {
            list.addItem(withTitle: title, action: action, keyEquivalent: "").target = self
        }
        item("新建会话", #selector(createSession))
        item("新建窗口", #selector(newWindow))
        if onProject != nil { item("打开本地回环项目…", #selector(project)) }
        list.addItem(.separator())
        if accountsAvailable { item("供应商与账号", #selector(accounts)) }
        item(settingsAvailable ? "设置" : "外观设置", #selector(settings))
        list.popUp(positioning: nil, at: CGPoint(x: more.frame.minX, y: more.frame.maxY + 4), in: self)
    }

    @objc private func createSession() { onCreate?() }
    @objc private func newWindow() { onWindow?() }
    @objc private func project() { onProject?() }
    @objc private func accounts() { onAccount?() }
    @objc private func settings() { onSettings?() }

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
        if list != runs || names != titles {
            var seen = Set<String>()
            repeated.removeAll(keepingCapacity: true)
            for run in list {
                if let name = names[run.conversation], !seen.insert(name).inserted { repeated.insert(name) }
            }
        }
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
        more.place(width - 40, 18, 24, 24)
        searchBox.place(12, 12, width - 60, 36)
        searchIcon.place(25, 21, 18, 18)
        clear.place(searchBox.frame.maxX - 28, 19, 22, 22)
        let end = clear.isHidden ? searchBox.frame.maxX - 12 : clear.frame.minX - 2
        filter.placeLine(x: 50, centerY: 30, width: end - 50)
        host.place(0, 60, width, bounds.height - 68)
    }
}

struct SidebarContent: View {
    let workspace: String
    let runs: [Run]
    let current: String?
    let names: [String: String]
    let repeated: Set<String>
    let query: String
    let match: String?
    let expanded: Bool
    let toggleGroup: () -> Void
    let settingsSelected, visible: Bool
    let palette: Palette
    let dark, motion: Bool
    let project, account: (() -> Void)?
    let settingsAvailable: Bool
    let newWindow, create, settings: () -> Void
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
        VStack(alignment: .leading, spacing: 1) {
            if query.isEmpty {
                if let project {
                    Button(action: project) {
                        HStack(spacing: 8) {
                            Image(systemName: "folder").foregroundStyle(secondary)
                            Text(workspace).truncationMode(.middle)
                            Spacer()
                            Image(systemName: "chevron.down").font(.desktop(.captionStrong, size: 10))
                        }.padding(.horizontal, 12).frame(height: DesktopMetrics.rowHeight)
                    }
                    .help("在新窗口打开本地回环项目…")
                    .accessibilityLabel("打开本地回环项目，当前为" + workspace)
                } else {
                    Text(workspace).truncationMode(.middle)
                        .padding(.horizontal, 12).frame(height: DesktopMetrics.rowHeight)
                        .help(workspace)
                }
                HStack(spacing: 0) {
                    Button {
                        withAnimation(motion ? DesktopMotion.selection : nil) { toggleGroup() }
                    } label: {
                        HStack(spacing: 6) {
                            Text("会话")
                            Image(systemName: "chevron.right").font(.desktop(.captionStrong, size: 10))
                                .rotationEffect(.degrees(expanded ? 90 : 0))
                        }.padding(.horizontal, 10).frame(height: 30)
                    }
                    .accessibilityLabel(expanded ? "收起会话列表" : "展开会话列表")
                    Spacer()
                    Button(action: create) {
                        Image(systemName: "plus").frame(width: 24, height: 24)
                    }
                    .help("新建会话")
                    .accessibilityLabel("新建会话")
                }
                .font(.desktop(.bodyStrong))
                .foregroundStyle(Color(nsColor: contrast == .increased ? palette.ink : palette.section))
                .padding(.trailing, 4)
                .frame(height: DesktopMetrics.rowHeight)
            }
            if expanded || !query.isEmpty { conversations }
            else { Spacer() }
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
                    LazyVStack(alignment: .leading, spacing: 1) {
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

    func detail(for key: String) -> String? {
        guard let name = names[key], repeated.contains(name) else { return nil }
        let siblings = runs.lazy.map(\.conversation).filter { $0 != key && names[$0] == name }
        var length = 6
        while length < key.count, siblings.contains(where: { $0.hasPrefix(key.prefix(length)) }) {
            length += 1
        }
        return String(key.prefix(length))
    }

    private func row(_ run: Run) -> some View {
        let key = run.conversation
        let name = names[key] ?? "会话 · " + String(key.prefix(8))
        let detail = detail(for: key)
        let label = detail.map { name + " · " + $0 } ?? name
        let selected = current == key
        let state = run.sidebarStatus
        return Button { select(key) } label: {
            HStack(spacing: 9) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(.desktop(.body))
                    if !query.isEmpty {
                        Text(key).font(.desktop(.caption)).foregroundStyle(secondary).truncationMode(.middle)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
                if let detail, query.isEmpty {
                    Text(detail).font(.desktop(.caption)).foregroundStyle(secondary).fixedSize()
                }
                RunStatusMark(state: state, palette: palette, motion: motion)
                    .id(state)
                    .transition(.opacity)
                    .animation(motion ? DesktopMotion.hover : nil, value: state)
            }
            .padding(.horizontal, 12).frame(height: query.isEmpty ? DesktopMetrics.rowHeight : 48)
            .foregroundStyle(ink)
        }
        .background {
            if selected {
                DesktopSurface(palette: palette, role: .row).matchedGeometryEffect(id: "selected", in: selection)
            }
            if match == key {
                RoundedRectangle(cornerRadius: DesktopMetrics.controlRadius)
                    .strokeBorder(Color(nsColor: palette.focus), lineWidth: DesktopStroke.focus)
            }
        }
        .help(label + " · " + state.label)
        .accessibilityLabel(Text(label))
        .accessibilityValue(Text(state.label))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

}
