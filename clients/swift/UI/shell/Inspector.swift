import OmpClient
import SwiftUI

enum InspectorPage: String, CaseIterable {
    case activity = "动态"
    case approval = "权限"
    case identity = "会话信息"
    case sessions = "消息"
    case appearance = "外观"

    static let tabs: [Self] = [.activity, .approval, .identity, .sessions]
}

struct InspectorGeometry {
    let portrait, edit: NSRect
    let tabTop: CGFloat
    let compact, inline: Bool

    init(size: NSSize, floating: Bool, appearance: Bool = false) {
        compact = size.height < 660
        inline = appearance && size.height < 555
        let short = size.height < 520
        let diameter: CGFloat = inline ? 64 : short ? 68 : compact ? 92 : 128
        let top: CGFloat
        if inline || short { top = floating ? 13 : 16 }
        else if compact { top = floating ? 19 : 32 }
        else { top = floating ? 28 : 70 }
        let left = inline ? max(24, min(48, (size.width - 260) / 2)) : (size.width - diameter) / 2
        portrait = CGRect(x: left, y: top, width: diameter, height: diameter)
        let control: CGFloat = compact ? 26 : 32
        edit = CGRect(x: portrait.midX + diameter * 0.4 - control / 2,
                      y: portrait.minY + diameter * 0.9 - control / 2,
                      width: control, height: control)
        tabTop = portrait.maxY + (inline ? 16 : compact ? 74 : floating ? 88 : 104)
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
    private var selected: String?
    private var permissionValue: ComposerPermission = .unknown
    private var feed = InspectorFeed()
    private var usage: UsageReport?
    private var provider, model: String?
    private var floating = false
    private var detailTrail: [InspectorDetailPage] = []
    private var drill: InspectorDetailPage? { detailTrail.last }
    private var returnPage: InspectorPage?
    let profileEdit: Action
    private(set) lazy var host = NSHostingView(rootView: content())
    var onClose, onStop, onRetry, onForget, onPage: (() -> Void)?
    var onSelect, onReveal: ((String) -> Void)?
    var maximumHeight: CGFloat { .infinity }

    var page: InspectorPage = .activity {
        didSet {
            guard oldValue != page else { return }
            if page != .appearance { returnPage = nil }
            detailTrail.removeAll()
            refresh()
            onPage?()
        }
    }
    var showingAppearance: Bool {
        get { page == .appearance }
        set { page = newValue ? .appearance : .activity }
    }
    var profilePortraitFrame: NSRect { geometry.portrait }
    var profileEditFrame: NSRect { geometry.edit }
    private var geometry: InspectorGeometry {
        InspectorGeometry(size: bounds.size, floating: floating, appearance: showingAppearance)
    }

    init(_ look: DesktopAppearance, path: URL, branch: String) {
        self.look = look
        self.path = path
        self.branch = branch
        surface = Panel(look, .right)
        profileEdit = InspectorEdit(look, "为年糕换睡衣", style: .picked)
        super.init(frame: .zero)
        profileEdit.radius = 16
        profileEdit.image = NianGaoIcon.prPen.image(look, size: 16)
        profileEdit.isHidden = true
        profileEdit.perform = { [weak self] in self?.openAppearance() }
        host.matchContainer()
        install(surface, host)
        setAccessibilityLabel("年糕资料")
    }

    required init?(coder: NSCoder) { nil }

    func position(frame: NSRect, floating: Bool, alpha: CGFloat) {
        if self.frame != frame { self.frame = frame }
        if alphaValue != alpha { alphaValue = alpha }
        guard floating != self.floating else { return }
        self.floating = floating
        surface.present(floating ? .profile : .right)
        refresh()
    }

    func permission(_ value: ComposerPermission) {
        guard permissionValue != value else { return }
        permissionValue = value
        refresh()
    }

    func updateActivity(lines: [TranscriptLine], usage: UsageReport?, provider: String?, model: String? = nil) {
        let next = InspectorFeed(lines)
        guard feed != next || self.usage != usage || self.provider != provider || self.model != model else { return }
        feed = next
        self.usage = usage
        self.provider = provider
        self.model = model
        refresh()
    }

    func slideBack() -> Bool {
        if let returnPage, showingAppearance {
            page = returnPage
            return true
        }
        guard detailTrail.popLast() != nil else { return false }
        refresh()
        return true
    }

    private func openAppearance() {
        guard !showingAppearance else { _ = slideBack(); return }
        returnPage = page
        page = .appearance
    }

    private func content() -> InspectorContent {
        let scope = selected
        let failedRun = details.failedRun
        return InspectorContent(path: path, branch: branch, details: details, page: page,
                         runs: runs, current: current, names: names, selected: selected,
                         permission: permissionValue, feed: feed, drill: drill, usage: usage,
                         provider: provider, model: model ?? usage?.model, floating: floating,
                         appearance: AppearanceControls(look),
                         navigate: { [weak self] in self?.page = $0 },
                         select: { [weak self] key in
                             guard let self else { return }
                             if key == current { onClose?() } else { onSelect?(key) }
                         },
                         open: { [weak self] value in
                             guard let self, selected == scope, drill != value else { return }
                             if case .result(let id) = value, feed.results[id] == nil { return }
                             detailTrail.append(value)
                             refresh()
                         },
                         back: { [weak self] in
                             guard let self, !slideBack() else { return }
                             page = .activity
                         },
                         reveal: { [weak self] id in
                             guard let self, selected == scope, feed.contains(id) else { return }
                             onReveal?(id)
                         },
                         close: { [weak self] in self?.onClose?() },
                         retry: { [weak self] in self?.onRetry?() },
                         forget: { [weak self] in
                             guard let self, details.canForget, details.failedRun == failedRun else { return }
                             onForget?()
                         })
    }

    private func refresh() { host.rootView = content() }

    func apply() {
        surface.apply()
        profileEdit.needsDisplay = true
        refresh()
    }

    func update(_ state: WorkspaceState) {
        let next = InspectorDetails(state)
        let switched = selected != state.selected
        guard switched || details != next else { return }
        details = next
        if switched {
            selected = state.selected
            feed = InspectorFeed()
            usage = nil
            provider = nil
            model = nil
            detailTrail.removeAll()
        }
        refresh()
    }

    func list(_ runs: [Run], current: String?, names: [String: String]) {
        guard self.runs != runs || self.current != current || self.names != names else { return }
        self.runs = runs
        self.current = current
        self.names = names
        refresh()
    }

    override func layout() {
        super.layout()
        surface.frame = bounds
        host.frame = bounds
    }
}

private final class InspectorEdit: Action {
    override func colors(_ palette: Palette) -> (ink: NSColor, fill: NSColor) {
        (palette.ink, palette.track)
    }
}

struct InspectorDetails: Equatable {
    enum Status: String {
        case offline = "未连接"
        case stopping = "正在停止"
        case review = "等待核对"
        case waiting = "待确认"
        case working = "努力工作中"
        case online = "已连接"
    }

    let status: Status
    let failedRun: String?
    let connected, canStop, failed, canForget, waiting: Bool
    let service, queue: String

    init(_ state: WorkspaceState) {
        connected = state.connected
        let info = state.connected ? state.service : nil
        service = info.map { $0.stopping ? "正在停止" : $0.running ? "运行中" : "待机" }
            ?? (state.connected ? "等待服务信息" : "未连接")
        queue = info.map { "当前有 \($0.active) 个任务" }
            ?? (state.connected ? "正在读取任务状态" : "连接后可继续对话")
        canStop = connected && info?.stopping == false
        failed = state.active?.state == .failed
        failedRun = failed ? state.active?.id : nil
        canForget = failed && connected && state.rights == .edit
        waiting = connected && (state.approval != nil || state.active?.state == .waiting)
        if !connected { status = .offline }
        else if info?.stopping == true { status = .stopping }
        else if state.review != nil || state.active?.state == .uncertain { status = .review }
        else if waiting { status = .waiting }
        else if state.active?.state.inFlight == true || state.waitingForReceipt { status = .working }
        else { status = .online }
    }
}
