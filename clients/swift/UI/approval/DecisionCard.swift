import AppKit
import OmpClient

enum Card: Equatable {
    case setup(Bool)
    case observer(Bool)
    case locked
    case approve(token: String, description: String)
    case unknown(String)
    case review(id: String, evidence: String, canRetry: Bool)
    case risk(String)

    var height: CGFloat {
        switch self {
        case .setup(false), .observer(false), .locked, .unknown: return 44
        case .setup(true), .observer(true), .risk: return 120
        case .approve, .review: return 156
        }
    }

    var token: String? {
        if case .approve(let token, _) = self { return token }
        return nil
    }
}

enum Choice: Equatable {
    case setup(Bool), takeover, refreshLock, inspect(String)
    case respond(ApprovalDecision, String), resolve(ReviewAction, String, Bool)
}

final class DecisionCard: Plane {
    private let theme: DesktopAppearance
    private let surface: Panel
    private let heading = caption()
    private let icon = NSImageView()
    private let preview = NSTextView()
    private let document = NSScrollView()
    private lazy var documentGlass = GlassHost(theme, radius: 9)
    private let hint = caption()
    private(set) var state: Card?
    private(set) var buttons: [Action] = []
    private var allow: Action?
    private var refusal: Action?
    private var sent = false
    private var pausedReview: Card?
    var onChoice: ((Choice) -> Void)?
    var onLayout: (() -> Void)?
    var visible: ((String?) -> Void)?
    var height: CGFloat { state?.height ?? 0 }
    var covered = false {
        didSet {
            guard covered != oldValue else { return }
            for button in buttons { button.isEnabled = !covered && !sent && button !== allow }
            reportVisibility()
        }
    }

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        surface = Panel(theme, .notice)
        super.init(frame: .zero)
        isHidden = true
        preview.isEditable = false
        preview.isSelectable = true
        preview.drawsBackground = false
        preview.isHorizontallyResizable = false
        preview.isVerticallyResizable = true
        preview.textContainerInset = NSSize(width: 6, height: 5)
        preview.textContainer?.widthTracksTextView = true
        preview.autoresizingMask = .width
        document.hasVerticalScroller = true
        document.scrollerStyle = .overlay
        document.autohidesScrollers = true
        document.drawsBackground = false
        document.wantsLayer = true
        document.layer?.cornerRadius = 9
        document.documentView = preview
        install(surface)
        surface.install(heading, icon, documentGlass, document, hint)
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        let p = theme.palette
        surface.apply()
        heading.font = theme.font(.labelStrong)
        heading.textColor = p.ink
        hint.font = theme.font(.caption)
        hint.textColor = p.muted
        icon.contentTintColor = p.accent
        preview.textColor = p.ink
        preview.font = theme.font(state?.token != nil ? .code : .label)
        documentGlass.apply(theme)
        for button in buttons { button.needsDisplay = true }
    }

    func update(_ next: Card?, canApprove: Bool = false) {
        if next != state && (pausedReview == nil || next != pausedReview) {
            show(next)
        }
        allow?.isEnabled = canApprove && !sent && !covered
        refusal?.isEnabled = !covered && !sent
        if state?.token != nil { hint.stringValue = canApprove ? "仅本次有效" : "请先核对请求" }
    }

    private func show(_ next: Card?) {
        if state?.token != nil { visible?(nil) }
        pausedReview = nil
        sent = false
        state = next
        for button in buttons { button.removeFromSuperview() }
        buttons.removeAll()
        allow = nil
        refusal = nil
        isHidden = next == nil
        hint.stringValue = ""
        preview.string = ""
        defer {
            apply()
            needsLayout = true
            onLayout?()
        }
        guard let next else { return }
        icon.image = symbol("info.circle")
        document.isHidden = next.height <= 44
        documentGlass.isHidden = document.isHidden
        switch next {
        case .setup(let expanded):
            heading.stringValue = expanded ? "还没有配置模型" : "未配置模型，可以浏览已有会话"
            preview.string = "当前版本不在窗口中接收密钥。可先浏览会话，或使用已配置的本机服务。"
            add(expanded ? "取消" : "配置凭据", .accent) { [weak self] in self?.onChoice?(.setup(!expanded)) }
        case .observer(false):
            icon.image = symbol("eye")
            heading.stringValue = "只读 · 另一窗口正在编辑"
            add("接管编辑", .accent) { [weak self] in self?.show(.observer(true)) }
        case .observer(true):
            heading.stringValue = "在此窗口接管编辑？"
            preview.string = "另一窗口将变为只读。两边的草稿各自保留，待审批请求转到这里。"
            add("确认接管", .primary) { [weak self] in self?.onChoice?(.takeover) }
            add("取消") { [weak self] in self?.show(.observer(false)) }
            pausedReview = .observer(false)
        case .locked:
            icon.image = symbol("lock")
            heading.stringValue = "只读 · 其他程序正在写入此会话"
            add("重新检查", .accent) { [weak self] in self?.onChoice?(.refreshLock) }
        case .approve(let token, let description):
            icon.image = symbol("checkmark.shield")
            heading.stringValue = description.hasPrefix("bash\n") ? "允许运行这条命令吗？" : "允许本次工具请求吗？"
            preview.string = description
            allow = add("允许一次  ⌃↵", .primary) { [weak self] in self?.answer(.once, token) }
            allow?.isEnabled = false
            refusal = add("拒绝") { [weak self] in self?.answer(.deny, token) }
        case .unknown(let id):
            icon.image = symbol("exclamationmark.triangle")
            heading.stringValue = "执行结果待核对，已暂停发送"
            add("核对结果", .accent) { [weak self] in self?.onChoice?(.inspect(id)) }
        case .review(let id, let evidence, let canRetry):
            heading.stringValue = "核对上次执行"
            preview.string = evidence
            add("确认已完成", .primary) { [weak self] in self?.onChoice?(.resolve(.confirm, id, false)) }
            add("放弃") { [weak self] in self?.onChoice?(.resolve(.abandon, id, false)) }
            if canRetry {
                add("重试…", .danger) { [weak self] in
                    self?.show(.risk(id))
                    self?.pausedReview = next
                }
            }
        case .risk(let id):
            heading.stringValue = "重试可能重复执行"
            preview.string = "上次请求可能已经写入文件。再次发送可能重复这些操作，且无法撤销。"
            add("知晓风险，仍要重试", .danger) { [weak self] in self?.onChoice?(.resolve(.retry, id, true)) }
            add("返回") { [weak self] in self?.show(self?.pausedReview) }
        }
    }

    private func answer(_ decision: ApprovalDecision, _ token: String) {
        guard !sent, !covered, state?.token == token, decision == .deny || allow?.isEnabled == true else { return }
        sent = true
        for action in buttons { action.isEnabled = false }
        onChoice?(.respond(decision, token))
    }

    func key(_ event: NSEvent) -> Bool {
        guard let allow, let refusal else { return false }
        let flags = event.modifierFlags.intersection([.shift, .option, .control, .command])
        if event.keyCode == 53 && flags.isEmpty {
            if !event.isARepeat { refusal.performClick(nil) }
            return true
        }
        if event.keyCode == 36 && flags == .control {
            if allow.isEnabled && !event.isARepeat { allow.performClick(nil) }
            return true
        }
        if event.keyCode == 36 || event.keyCode == 76 { return flags != .shift }
        return event.keyCode == 49 && (window?.firstResponder === allow || window?.firstResponder === refusal)
    }

    @discardableResult
    private func add(_ label: String, _ look: Action.Look = .plain, action: @escaping () -> Void) -> Action {
        let button = Action(theme, label, text: label, style: look)
        button.radius = 15
        button.perform = { [weak self, weak button] in
            guard let self, !covered, let button, button.isEnabled, buttons.contains(button) else { return }
            action()
        }
        button.isEnabled = !covered
        surface.addSubview(button)
        buttons.append(button)
        return button
    }

    func reportVisibility() {
        let displayed = !covered && window?.isKeyWindow == true && window?.occlusionState.contains(.visible) == true
            && !isHiddenOrHasHiddenAncestor && visibleRect.contains(bounds) && !bounds.isEmpty
        visible?(displayed ? state?.token : nil)
    }

    override func layout() {
        super.layout()
        surface.frame = bounds
        let w = bounds.width, h = bounds.height
        var edge = w - 10
        for button in buttons {
            let width = max(54, ceil((button.title as NSString).size(withAttributes: [.font: button.font!]).width) + 26)
            edge -= width
            button.place(edge, h - 37, width, 30)
            edge -= 4
        }
        icon.place(14, 12, 18, 18)
        heading.place(38, 12, (h > 44 ? w - 14 : edge) - 38, 21)
        hint.place(16, h - 31, edge - 20, 20)
        document.place(12, 39, w - 24, h - 82)
        documentGlass.frame = document.frame
        if state?.token != nil { reportVisibility() }
    }
}
