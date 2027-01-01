import OmpClient
import SwiftUI

enum InspectorPage: String, CaseIterable {
    case activity = "活动"
    case approval = "审批"
    case appearance = "外观"
    case sessions = "会话"

    var index: Int { Self.allCases.firstIndex(of: self)! }

    var icon: NianGaoIcon {
        switch self {
        case .activity: .prList
        case .approval: .prShield
        case .appearance: .paw
        case .sessions: .prChat
        }
    }
}

final class Inspector: Plane {
    private let look: DesktopAppearance
    private let surface: Panel
    private let path: URL
    private let branch: String
    private var details = InspectorDetails(WorkspaceState())
    private var runs = [Run]()
    private var current: String?
    private var names = [String: String]()
    private(set) lazy var host = NSHostingView(rootView: content())
    var onClose, onStop, onRetry, onForget, onPage: (() -> Void)?
    var onSelect: ((String) -> Void)?
    var maximumHeight: CGFloat { .infinity }
    private var forward = true
    var page: InspectorPage = .activity {
        didSet {
            guard oldValue != page else { return }
            forward = page.index > oldValue.index
            host.rootView = content()
            onPage?()
        }
    }
    var showingAppearance: Bool {
        get { page == .appearance }
        set { page = newValue ? .appearance : .activity }
    }

    init(_ look: DesktopAppearance, path: URL, branch: String) {
        self.look = look
        self.path = path
        self.branch = branch
        surface = Panel(look, .right)
        super.init(frame: .zero)
        host.matchContainer()
        install(surface, host)
        setAccessibilityLabel("年糕资料")
    }

    required init?(coder: NSCoder) { nil }

    private func content() -> InspectorContent {
        InspectorContent(path: path, branch: branch, details: details, page: page,
                         runs: runs, current: current, names: names, forward: forward,
                         animateSwitch: !isHidden && window?.isKeyWindow == true && look.animatesControls,
                         appearance: AppearanceControls(look),
                         navigate: { [weak self] in self?.page = $0 },
                         select: { [weak self] key in
                             guard let self else { return }
                             if key == current { onClose?() } else { onSelect?(key) }
                         },
                         close: { [weak self] in self?.onClose?() },
                         stop: { [weak self] in self?.onStop?() },
                         retry: { [weak self] in self?.onRetry?() },
                         forget: { [weak self] in self?.onForget?() })
    }

    func apply() {
        surface.apply()
        host.rootView = content()
    }

    func update(_ state: WorkspaceState) {
        let next = InspectorDetails(state)
        guard details != next else { return }
        details = next
        host.rootView = content()
    }

    func list(_ runs: [Run], current: String?, names: [String: String]) {
        guard self.runs != runs || self.current != current || self.names != names else { return }
        self.runs = runs
        self.current = current
        self.names = names
        host.rootView = content()
    }

    override func layout() {
        super.layout()
        surface.frame = bounds
        host.frame = bounds
    }
}

struct InspectorDetails: Equatable {
    let runID: String?
    let progress, permission, service, queue: String
    let connected, canStop, failed, canForget, waiting: Bool
    let active: Int?
    let portrait: NianGaoPose

    init(_ state: WorkspaceState) {
        connected = state.connected
        let info = state.connected ? state.service : nil
        portrait = state.portrait
        runID = state.active?.id
        progress = state.active.map { $0.state.label + " · " + String($0.id.prefix(8)) } ?? "新建会话"
        if state.welcome {
            permission = "工具调用需确认"
        } else {
            switch state.rights {
            case .edit: permission = "本窗口可编辑"
            case .observe: permission = "只读"
            case .locked: permission = "外部程序占用"
            }
        }
        active = info?.active
        service = info.map { $0.stopping ? "正在停止" : $0.running ? "运行中" : "待机" }
            ?? (state.connected ? "等待服务信息" : "未连接")
        queue = info.map { "当前有 \($0.active) 个任务" }
            ?? (state.connected ? "正在读取任务状态" : "连接后可继续对话")
        canStop = connected && info?.stopping == false
        failed = state.active?.state == .failed
        canForget = failed && connected && state.rights == .edit
        waiting = connected && (state.approval != nil || state.active?.state == .waiting)
    }
}

struct InspectorContent: View {
    let path: URL
    let branch: String
    let details: InspectorDetails
    let page: InspectorPage
    let runs: [Run]
    let current: String?
    let names: [String: String]
    let forward, animateSwitch: Bool
    let appearance: AppearanceControls
    let navigate: (InspectorPage) -> Void
    let select: (String) -> Void
    let close, stop, retry, forget: () -> Void

    var showingAppearance: Bool { page == .appearance }
    @Namespace private var highlight
    @FocusState private var focusedTab: InspectorPage?
    private var folded = State(initialValue: Set<String>())
    private var look: DesktopAppearance { appearance.look }
    private var p: Palette { appearance.palette }
    private var ink: Color { Color(nsColor: p.ink) }
    private var secondary: Color { Color(nsColor: p.highContrast ? p.ink : p.secondary) }
    private var motion: Bool { appearance.motion }
    private func awaitingApproval(_ run: Run) -> Bool {
        details.connected && (run.conversation == current ? details.waiting : run.sidebarStatus == .waiting)
    }

    private var slide: AnyTransition {
        .asymmetric(insertion: .move(edge: forward ? .trailing : .leading),
                    removal: .move(edge: forward ? .leading : .trailing)).combined(with: .opacity)
    }

    var body: some View {
        GeometryReader { frame in
            VStack(spacing: 0) {
                heading(height: frame.size.height)
                tabs
                ZStack {
                    ScrollView {
                        section
                            .padding(.horizontal, 10)
                            .padding(.bottom, 20)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .id(page)
                    .transition(slide)
                }
                .clipped()
                .padding(.top, 9)
                .animation(animateSwitch ? .timingCurve(0.15, 1, 0.4, 1, duration: DesktopMotion.panelDuration) : nil,
                           value: page)
            }
            .overlay(alignment: .topTrailing) { closeButton }
            .animation(animateSwitch ? DesktopMotion.selection : nil, value: page)
        }
        .font(.desktop(.label))
        .foregroundStyle(ink)
        .tint(Color(nsColor: p.accent))
        .environment(\.colorScheme, appearance.dark ? .dark : .light)
    }

    private var closeButton: some View {
        let name = showingAppearance ? "关闭外观设置" : "关闭详情"
        return Button(action: close) {
            NianGaoSymbol(.close, look, size: 22)
                .foregroundStyle(secondary)
                .frame(width: 32, height: 32)
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 16, palette: p))
        .accessibilityLabel(name).help(name)
        .padding(12)
    }

    private func heading(height: CGFloat) -> some View {
        let short = height <= 555, medium = height <= 730
        let diameter: CGFloat = short ? 65 : medium ? 104 : 128
        let top: CGFloat = short ? 17 : medium ? 32 : min(70, max(30, 0.16 * height - 74))
        let bottom: CGFloat = short ? 14 : min(44, max(18, 0.13 * height - 73))
        let layout = short ? AnyLayout(HStackLayout(spacing: 16)) : AnyLayout(VStackLayout(spacing: 10))
        return layout {
            Button { navigate(.appearance) } label: {
                NianGaoAvatar(look, pose: details.portrait, size: diameter)
                    .overlay(alignment: .bottomTrailing) {
                        NianGaoSymbol(.prPen, look, size: short ? 13 : 16)
                            .frame(width: short ? 24 : 32, height: short ? 24 : 32)
                            .background(Color(nsColor: p.panel), in: Circle())
                            .overlay(Circle().stroke(Color(nsColor: p.stock), lineWidth: 3))
                            .offset(x: 3, y: 3)
                    }
            }
            .buttonStyle(DesktopPress(motion: motion, radius: diameter / 2, palette: p))
            .accessibilityLabel("为年糕换睡衣").help("为年糕换睡衣")
            VStack(alignment: short ? .leading : .center, spacing: 2) {
                Text("年糕").font(.desktop(.title, size: medium ? 19 : 22))
                    .accessibilityAddTraits(.isHeader)
                HStack(spacing: 4) {
                    NianGaoSymbol(details.canStop ? .prBolt : .prAlert, look, size: 16)
                        .foregroundStyle(Color(nsColor: details.canStop ? p.success : p.warning))
                    Text("后台服务 · " + details.service)
                        .font(.desktop(.body, size: medium ? 14 : 17))
                        .foregroundStyle(secondary)
                }
            }
        }
        .padding(.top, top).padding(.bottom, bottom)
        .frame(maxWidth: .infinity)
    }

    private var tabs: some View {
        let waiting = details.waiting || runs.contains { awaitingApproval($0) }
        return HStack(spacing: 0) {
            ForEach(InspectorPage.allCases, id: \.self) { tab in
                tabButton(tab, attention: tab == .approval && waiting)
            }
        }
        .padding(4)
        .background(Color(nsColor: p.track), in: Capsule())
        .padding(.horizontal, 16)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("资料页签")
    }

    private func tabButton(_ tab: InspectorPage, attention: Bool) -> some View {
        let selected = tab == page
        return Button { navigate(tab) } label: {
            NianGaoSymbol(tab.icon, look, size: 20)
                .foregroundStyle(selected ? ink : secondary)
                .overlay(alignment: .topTrailing) {
                    if attention {
                        Circle().fill(Color(nsColor: p.statusBlue)).frame(width: 6, height: 6)
                            .offset(x: 4, y: -1)
                    }
                }
                .frame(maxWidth: .infinity).frame(height: 28)
                .background {
                    if selected {
                        DesktopSurface(palette: p, role: .thumb, radius: 18)
                            .matchedGeometryEffect(id: "page", in: highlight)
                    }
                }
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 18, palette: p))
        .accessibilityLabel(tab.rawValue)
        .accessibilityValue(attention ? "有待审批的请求" : "")
        .accessibilityAddTraits(selected ? .isSelected : [])
        .help(tab.rawValue)
        .focused($focusedTab, equals: tab)
        .onMoveCommand { direction in
            guard direction == .left || direction == .right else { return }
            let tabs = InspectorPage.allCases
            let step = direction == .left ? -1 : 1
            let target = tabs[(tab.index + step + tabs.count) % tabs.count]
            focusedTab = target
            navigate(target)
        }
    }

    @ViewBuilder private var section: some View {
        switch page {
        case .activity: activity
        case .approval:
            let waiting = runs.filter { awaitingApproval($0) }
            if !waiting.isEmpty { conversations(waiting) }
            else if details.waiting {
                action("返回当前会话查看审批", .prShield, close)
            } else {
                empty(.prShield, details.connected ? "暂无待审批的请求" : "重新连接后查看审批")
            }
        case .appearance: appearance
        case .sessions:
            if runs.isEmpty { empty(.prChat, "还没有会话") }
            else { conversations(runs) }
        }
    }

    private var activity: some View {
        VStack(alignment: .leading, spacing: 13) {
            group("当前会话") {
                row(.folder, path.lastPathComponent, branch).help(path.path + "\n" + branch)
                row(.lock, details.permission, details.progress).help(details.runID ?? details.progress)
                if details.failed {
                    action("清除失败原文", .prSkip, forget)
                        .accessibilityLabel("清除本次失败请求的原文")
                        .disabled(!details.canForget)
                }
            }
            group("后台服务") {
                row(.desktop, details.service, details.active == 0 ? "当前没有任务" : details.queue)
                if details.connected {
                    action("停止后台服务", .stop, stop).disabled(!details.canStop)
                } else {
                    action("重新连接", .replay, retry).accessibilityLabel("重新连接服务")
                }
            }
        }
    }

    private func group<Rows: View>(_ title: String, @ViewBuilder rows: () -> Rows) -> some View {
        let open = !folded.wrappedValue.contains(title)
        return VStack(alignment: .leading, spacing: 4) {
            Button {
                if open { folded.wrappedValue.insert(title) } else { folded.wrappedValue.remove(title) }
            } label: {
                HStack {
                    Text(title).font(.desktop(.labelStrong))
                    Spacer()
                    NianGaoSymbol(.down, look, size: 18).rotationEffect(.degrees(open ? 0 : -90))
                }
                .foregroundStyle(Color(nsColor: p.section))
                .padding(.horizontal, 6).frame(height: 32)
            }
            .buttonStyle(DesktopPress(motion: motion, palette: p))
            .accessibilityValue(open ? "已展开" : "已收起")
            if open { rows() }
        }
        .animation(motion ? DesktopMotion.selection : nil, value: open)
    }

    private func row(_ icon: NianGaoIcon, _ name: String, _ detail: String) -> some View {
        HStack(spacing: 10) {
            NianGaoSymbol(icon, look, size: 19)
                .frame(width: 40, height: 40)
                .background(DesktopSurface(palette: p, role: .panel, radius: 11))
            VStack(alignment: .leading, spacing: 1) {
                Text(name).font(.desktop(.bodyStrong)).truncationMode(.middle)
                Text(detail).font(.desktop(.caption)).foregroundStyle(secondary).truncationMode(.middle)
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(6)
        .accessibilityElement(children: .combine)
    }

    private func conversations(_ entries: [Run]) -> some View {
        LazyVStack(spacing: 4) {
            ForEach(entries, id: \.conversation) { run in
                let key = run.conversation, selected = current == key
                let name = names[key] ?? "会话"
                let detail = run.sidebarStatus.label + " · " + String(key.prefix(8))
                Button { select(key) } label: {
                    row(page == .approval ? .prShield : .bubble, name, detail)
                        .background { if selected { DesktopSelection(palette: p) } }
                }
                .buttonStyle(DesktopPress(motion: motion, palette: p))
                .accessibilityLabel(name + "，" + detail)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .help(name + " · " + detail)
            }
        }
    }

    private func empty(_ icon: NianGaoIcon, _ label: String) -> some View {
        VStack(spacing: 9) {
            NianGaoSymbol(icon, look, size: 29)
            Text(label).font(.desktop(.body))
        }
        .foregroundStyle(secondary).frame(maxWidth: .infinity).padding(.top, 32)
    }

    private func action(_ name: String, _ icon: NianGaoIcon, _ command: @escaping () -> Void) -> some View {
        Button(action: command) {
            HStack(spacing: 8) {
                NianGaoSymbol(icon, look, size: 16)
                Text(name)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(DesktopButtonStyle(palette: p, motion: motion, kind: .secondary))
        .padding(.horizontal, 6)
    }
}
