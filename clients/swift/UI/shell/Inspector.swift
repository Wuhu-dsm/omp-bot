import AppKit
import OmpClient

final class Inspector: Plane {
    private let look: DesktopAppearance
    private let surface: Panel
    private let title = caption("会话与服务")
    private let project = ActionLabel()
    private let branch = ActionLabel()
    private let permission = ActionLabel()
    private let progress = ActionLabel()
    private let service = ActionLabel()
    private let queue = caption()
    private let section = caption("后台服务")
    let display: AppearanceDrawer
    private let details = Plane()
    var showingAppearance = false {
        didSet {
            display.isHidden = !showingAppearance
            details.isHidden = showingAppearance
            title.stringValue = showingAppearance ? "外观设置" : "会话与服务"
            close.identify(showingAppearance ? "关闭外观设置" : "关闭详情")
            if showingAppearance { display.apply() }
        }
    }
    let close: Action
    let stop: Action
    let retry: Action
    let forget: Action

    init(_ look: DesktopAppearance, path: URL, branch name: String) {
        self.look = look
        surface = Panel(look, .right)
        display = AppearanceDrawer(look)
        close = Action(look, "关闭详情", icon: "xmark")
        stop = Action(look, "停止后台服务", text: "停止后台服务", style: .line)
        retry = Action(look, "重新连接服务", text: "重新连接", style: .accent)
        forget = Action(look, "清除本次失败请求的原文", text: "清除失败原文", style: .line)
        super.init(frame: .zero)
        install(surface, title, close, details, display)
        display.isHidden = true
        details.install(section, project, branch, permission, progress, service, queue, stop, retry, forget)
        project.set(path.lastPathComponent, symbol: "folder")
        project.toolTip = path.path
        branch.set(name, symbol: "point.3.connected.trianglepath.dotted")
        branch.toolTip = name
        permission.set("", symbol: "lock.shield")
        progress.set("", symbol: "bubble.left.and.text.bubble.right")
        service.set("", symbol: "desktopcomputer")
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        surface.apply()
        if showingAppearance { display.apply() }
        for label in [title, section] {
            label.font = look.font(14, weight: .semibold)
            label.textColor = look.palette.ink
        }
        for pill in [project, branch, permission, progress, service] { pill.apply(look) }
        for button in [close, stop, retry, forget] { button.needsDisplay = true }
        queue.font = look.font(12)
        queue.textColor = look.palette.muted
    }

    func update(_ state: WorkspaceState) {
        let info = state.service
        progress.value = state.active.map { $0.state.label + " · " + String($0.id.prefix(8)) } ?? "新建会话"
        progress.toolTip = state.active?.id
        if state.welcome && info?.chatOnly == true {
            permission.value = "纯对话 · 工具已关闭"
        } else if state.welcome {
            permission.value = "工具调用需确认"
        } else {
            switch state.rights {
            case .edit: permission.value = "本窗口可编辑"
            case .observe: permission.value = "只读"
            case .locked: permission.value = "外部程序占用"
            }
        }
        service.value = info.map { $0.stopping ? "正在停止" : $0.running ? "运行中" : "待机" } ?? "未连接"
        queue.stringValue = info.map { "当前有 \($0.active) 个任务" } ?? "连接后可继续对话"
        forget.isHidden = state.active?.state != .failed
        forget.isEnabled = state.connected && state.rights == .edit
        stop.isHidden = !state.connected
        stop.isEnabled = info?.stopping == false
        retry.isHidden = state.connected
    }

    override func layout() {
        super.layout()
        surface.frame = bounds
        let w = bounds.width - 32
        title.place(17, 9, w - 32, 22)
        close.place(w - 9, 5, 28, 28)
        for body in [details, display] { body.place(0, 46, bounds.width, bounds.height - 46) }
        for (i, pill) in [project, branch, permission, progress].enumerated() {
            pill.place(18, 18 + CGFloat(i * 34), w, 28)
        }
        forget.place(18, 160, w, 30)
        section.place(18, 214, w, 22)
        service.place(18, 244, w, 28)
        queue.place(18, 276, w, 20)
        for button in [retry, stop] { button.place(18, 314, w, 32) }
    }
}
