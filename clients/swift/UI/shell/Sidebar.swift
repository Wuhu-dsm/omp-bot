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
        case .waiting, .uncertain: palette.warning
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
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(Color(nsColor: tint))
        .frame(width: Self.slotWidth, height: Self.slotWidth)
        .accessibilityHidden(true)
    }
}

final class Sidebar: Plane {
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
        super.init(frame: .zero)
        host.matchContainer()
        install(host)
    }

    required init?(coder: NSCoder) { nil }

    private func content() -> SidebarContent {
        SidebarContent(workspace: workspace, runs: runs, current: current, names: titles, repeated: repeated,
                       settingsSelected: settingsSelected, visible: !isHiddenOrHasHiddenAncestor,
                       palette: theme.palette, dark: theme.isDark, glass: theme.usesGlass,
                       motion: theme.animatesControls && focused,
                       project: onProject, account: accountsAvailable ? onAccount : nil,
                       settingsAvailable: settingsAvailable,
                       create: { [weak self] in self?.onCreate?() },
                       settings: { [weak self] in self?.onSettings?() },
                       select: { [weak self] in self?.onSelect?($0) },
                       title: { [weak self] in self?.onTitle?($0) })
    }

    func apply() {
        host.rootView = content()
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
        host.frame = bounds
    }
}

struct SidebarContent: View {
    let workspace: String
    let runs: [Run]
    let current: String?
    let names: [String: String]
    let repeated: Set<String>
    let settingsSelected, visible: Bool
    let palette: Palette
    let dark, glass, motion: Bool
    let project, account: (() -> Void)?
    let settingsAvailable: Bool
    let create, settings: () -> Void
    let select, title: (String) -> Void

    @Namespace var selection
    @Environment(\.colorSchemeContrast) var contrast
    private var ink: Color { Color(nsColor: palette.ink) }
    private var accent: Color { contrast == .increased ? ink : Color(nsColor: palette.accent) }
    private var secondary: Color { contrast == .increased ? ink : Color(nsColor: palette.secondary) }
    private var highlight: some View { GlassSelection(palette: palette) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: create) {
                HStack(spacing: 9) {
                    Image(systemName: "plus").frame(width: 16).foregroundStyle(accent)
                    Text("新建会话")
                }
                .font(.glass(.bodyStrong))
                .padding(.horizontal, 10)
                .frame(maxWidth: .infinity, minHeight: 37, alignment: .leading)
            }
            .background { GlassInset(palette: palette) }
            .accessibilityLabel("新建会话")
            heading("项目").padding(.top, 17)
            let workspaceName = Text(workspace).font(.glass(.bodyStrong)).foregroundStyle(ink)
                .lineLimit(1).truncationMode(.middle)
            if let project {
                Button(action: project) {
                    HStack(spacing: 9) {
                        Image(systemName: "folder").frame(width: 16).foregroundStyle(accent)
                        workspaceName
                        Spacer()
                        Image(systemName: "chevron.down").font(.system(size: 10, weight: .medium))
                    }.padding(.horizontal, 10).frame(height: 32)
                }
                .help("在新窗口打开本地回环项目…")
                .accessibilityLabel("打开本地回环项目，当前为" + workspace)
            } else {
                HStack(spacing: 9) {
                    Image(systemName: "folder").frame(width: 16)
                    workspaceName
                }
                .padding(.horizontal, 10).frame(height: 32).foregroundStyle(secondary)
                .help(workspace)
            }
            heading("会话").padding(.top, 10)
            conversations
            if let account {
                Button(action: account) {
                    HStack(spacing: 9) {
                        Image(systemName: "person.crop.circle").frame(width: 16)
                        Text("供应商与账号")
                        Spacer()
                    }.padding(.horizontal, 10).frame(height: 32).foregroundStyle(secondary)
                }
            }
            let settingsTitle = settingsAvailable ? "设置" : "外观设置"
            Button(action: settings) {
                HStack(spacing: 9) {
                    Image(systemName: "gearshape").frame(width: 16)
                    Text(settingsTitle)
                    Spacer()
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .medium))
                }
                .padding(.horizontal, 10).frame(height: 34)
                .foregroundStyle(settingsSelected ? accent : secondary)
            }
            .background { if settingsSelected { highlight } }
            .accessibilityLabel(settingsTitle)
            .accessibilityAddTraits(settingsSelected ? .isSelected : [])
            .padding(.top, 8)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, GlassMetrics.gutter)
        .foregroundStyle(ink)
        .font(.glass(.body))
        .lineLimit(1)
        .buttonStyle(GlassPress(motion: motion))
        .environment(\.colorScheme, dark ? .dark : .light)
    }

    private func heading(_ label: String) -> some View {
        Text(label).font(.glass(.captionStrong))
            .foregroundStyle(contrast == .increased ? ink : Color(nsColor: palette.secondary))
            .padding(.horizontal, 10).frame(height: 28)
            .accessibilityAddTraits(.isHeader)
    }

    private var conversations: some View {
        GeometryReader { viewport in
            let frame = CGRect(origin: .zero, size: viewport.size)
            let target = current.flatMap { key in runs.first { $0.conversation == key } }
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 2) {
                        if runs.isEmpty {
                            Text("暂无会话").font(.glass(.caption)).foregroundStyle(secondary)
                                .padding(.horizontal, 10).frame(height: 32)
                        }
                        ForEach(runs, id: \.conversation) { run in
                            row(run)
                                .onGeometryChange(for: Bool.self) { [visible] cell in
                                    visible && cell.frame(in: .named("sessions")).intersects(frame)
                                } action: { shown in
                                    if shown, names[run.conversation] == nil { title(run.conversation) }
                                }
                                .transition(.opacity.combined(with: .offset(y: -5)))
                        }
                    }
                    .animation(motion ? GlassMotion.selection : nil, value: current)
                    .animation(motion ? GlassMotion.selection : nil, value: runs.count)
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
        return String(key.prefix(6))
    }

    private func row(_ run: Run) -> some View {
        let key = run.conversation
        let name = names[key] ?? "会话 · " + String(key.prefix(8))
        let detail = detail(for: key)
        let label = detail.map { name + " · " + $0 } ?? name
        let selected = current == key
        return Button { select(key) } label: {
            HStack(spacing: 9) {
                ZStack {
                    if selected {
                        Circle().fill(accent).frame(width: 6, height: 6)
                            .background(Circle().fill(accent.opacity(dark && glass ? 0 : 0.12)).padding(-3))
                    } else {
                        Image(systemName: "bubble.left").font(.system(size: 12)).foregroundStyle(secondary)
                    }
                }
                .frame(width: 16)
                Text(name).font(.glass(selected ? .bodyStrong : .body))
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let detail {
                    Text(detail).font(.glass(.caption)).foregroundStyle(secondary).fixedSize()
                }
                RunStatusMark(state: run.state, palette: palette, motion: motion)
                    .id(run.state)
                    .transition(.opacity)
                    .animation(motion ? GlassMotion.hover : nil, value: run.state)
            }
            .padding(.horizontal, 10).frame(height: 32)
            .foregroundStyle(ink)
        }
        .background {
            if selected { highlight.matchedGeometryEffect(id: "selected", in: selection) }
        }
        .help(label + " · " + run.state.label)
        .accessibilityLabel(Text(label))
        .accessibilityValue(Text(run.state.label))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

}
