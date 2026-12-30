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
    private var focused = false
    private(set) lazy var host = NSHostingView(rootView: content())
    var onCreate, onSettings: (() -> Void)?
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
        SidebarContent(workspace: workspace, runs: runs, current: current, names: titles,
                       settingsSelected: settingsSelected, visible: !isHiddenOrHasHiddenAncestor,
                       palette: theme.palette, dark: theme.isDark, glass: theme.usesGlass,
                       motion: theme.animatesControls && focused,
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
    let settingsSelected, visible: Bool
    let palette: Palette
    let dark, glass, motion: Bool
    let create, settings: () -> Void
    let select, title: (String) -> Void

    @Namespace var selection
    @Environment(\.colorSchemeContrast) var contrast
    private var ink: Color { Color(nsColor: palette.ink) }
    private var accent: Color { contrast == .increased ? ink : Color(nsColor: palette.accent) }
    private var secondary: Color { contrast == .increased || glass ? ink : Color(nsColor: palette.secondary) }
    private var tile: RoundedRectangle { RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous) }
    @ViewBuilder private var highlight: some View {
        let fill = LinearGradient(colors: [accent.opacity(dark ? 0.22 : 0.15), accent.opacity(0.055)],
                                  startPoint: .topLeading, endPoint: .bottomTrailing)
        if glass {
            tile.systemGlass()
                .overlay(tile.fill(Color(nsColor: palette.chrome).opacity(dark ? 0.28 : 0.16)))
                .overlay(tile.fill(fill))
        } else {
            tile.fill(fill).overlay {
                tile.strokeBorder(contrast == .increased ? ink : accent.opacity(0.24),
                                  lineWidth: contrast == .increased ? GlassStroke.contrast : GlassStroke.selection)
            }
        }
    }

    @ViewBuilder private var createFace: some View {
        if glass {
            tile.systemGlass().overlay(tile.fill(Color(nsColor: palette.chrome).opacity(dark ? 0.25 : 0.12)))
        } else {
            tile.fill(Color(nsColor: palette.popover))
                .overlay(tile.fill(LinearGradient(colors: [accent.opacity(0.075), accent.opacity(0.015)],
                                                  startPoint: .topLeading, endPoint: .bottomTrailing)))
                .overlay {
                    tile.strokeBorder(contrast == .increased ? ink : ink.opacity(0.16),
                                      lineWidth: contrast == .increased ? GlassStroke.contrast : GlassStroke.hairline)
                }
                .shadow(color: Color(nsColor: palette.shadow).opacity(dark ? 0.14 : 0.07), radius: 3, y: 1)
        }
    }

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
            .background { createFace }
            .accessibilityLabel("新建会话")
            heading("项目").padding(.top, 17)
            HStack(spacing: 9) {
                Image(systemName: "folder").frame(width: 16)
                Text(workspace).truncationMode(.middle)
            }
            .padding(.horizontal, 10).frame(height: 32).foregroundStyle(secondary)
            .help(workspace)
            heading("会话").padding(.top, 10)
            conversations
            Button(action: settings) {
                HStack(spacing: 9) {
                    Image(systemName: "gearshape").frame(width: 16)
                    Text("外观设置")
                    Spacer()
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .medium))
                }
                .padding(.horizontal, 10).frame(height: 34)
                .foregroundStyle(settingsSelected ? accent : secondary)
            }
            .background { if settingsSelected { highlight } }
            .accessibilityLabel("外观设置")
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
        Text(label).font(.glass(.title))
            .foregroundStyle(contrast == .increased ? ink : Color(nsColor: palette.secondary))
            .padding(.horizontal, 10).frame(height: 32)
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

    private func row(_ run: Run) -> some View {
        let key = run.conversation
        let name = names[key] ?? "会话 · " + String(key.prefix(8))
        let selected = current == key
        return Button { select(key) } label: {
            HStack(spacing: 9) {
                ZStack {
                    if selected {
                        Circle().fill(accent).frame(width: 6, height: 6)
                            .background(Circle().fill(accent.opacity(dark && glass ? 0 : 0.12)).padding(-3))
                    } else {
                        Image(systemName: "bubble.left").font(.system(size: 12))
                    }
                }
                .frame(width: 16)
                Text(name).font(.glass(selected ? .bodyStrong : .body))
                    .frame(maxWidth: .infinity, alignment: .leading)
                RunStatusMark(state: run.state, palette: palette, motion: motion)
                    .id(run.state)
                    .transition(.opacity)
                    .animation(motion ? GlassMotion.hover : nil, value: run.state)
            }
            .padding(.horizontal, 10).frame(height: 34)
            .foregroundStyle(selected ? ink : secondary)
        }
        .background {
            if selected { highlight.matchedGeometryEffect(id: "selected", in: selection) }
        }
        .help(name + " · " + run.state.label)
        .accessibilityLabel(Text(name))
        .accessibilityValue(Text(run.state.label))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

}
