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
}

final class Sidebar: Plane {
    private let theme: DesktopAppearance
    private let workspace: String
    private var runs = [Run]()
    private var current: String?
    private var titles = [String: String]()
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
                       motion: theme.animatesControls,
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
    private var secondary: Color { contrast == .increased ? ink : Color(nsColor: palette.secondary) }
    private var tile: RoundedRectangle { RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous) }
    private var highlight: some View {
        let tint = glass ? Color(nsColor: palette.picked) : accent.opacity(dark ? 0.16 : 0.12)
        return tile.fill(tint)
            .overlay { if contrast == .increased { tile.strokeBorder(ink, lineWidth: 1.5) } }
    }

    private var createFace: some View {
        let base = Color(nsColor: glass ? palette.stock : palette.control)
        let shine = Color(nsColor: palette.shine)
        let darkGlass = dark && glass
        let light = shine.opacity(darkGlass ? 0 : dark ? 0.34 : 0.58)
        return tile.fill(base.opacity(glass ? 0.72 : 1))
            .overlay(tile.fill(LinearGradient(colors: [light, .clear], startPoint: .top, endPoint: .bottom)))
            .overlay { if contrast == .increased { tile.strokeBorder(ink, lineWidth: 1.5) } }
            .shadow(color: Color(nsColor: palette.shadow).opacity(darkGlass ? 0.07 : 0.11), radius: 2, y: 1)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: create) {
                HStack(spacing: 9) {
                    Image(systemName: "plus").frame(width: 16).foregroundStyle(accent)
                    Text("新建会话")
                }
                .font(.system(size: 13, weight: .semibold))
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
        .font(.system(size: 13))
        .lineLimit(1)
        .buttonStyle(GlassPress(motion: motion))
        .environment(\.colorScheme, dark ? .dark : .light)
    }

    private func heading(_ label: String) -> some View {
        Text(label).font(.system(size: 12, weight: .medium))
            .foregroundStyle(contrast == .increased ? ink : Color(nsColor: palette.muted))
            .padding(.horizontal, 10).frame(height: 26)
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
                            Text("暂无会话").font(.system(size: 12)).foregroundStyle(secondary)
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
                Text(name).fontWeight(selected ? (dark && glass ? .medium : .semibold) : .regular)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if run.state != .completed {
                    Text(run.state.label).font(.system(size: 11, weight: .medium))
                        .foregroundStyle(activity(run.state)).fixedSize()
                }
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

    private func activity(_ state: RunState) -> Color {
        if contrast == .increased { return ink }
        switch state {
        case .waiting, .uncertain: return Color(nsColor: palette.warning)
        case .failed: return Color(nsColor: palette.error)
        case .running: return accent
        default: return Color(nsColor: palette.muted)
        }
    }
}
