import AppKit
import OmpClient

enum Card: Equatable {
    case setup(Bool)
    case observer(Bool)
    case locked, checking
    case approve(token: String, description: String, session: Bool = false)
    case unknown(String)
    case review(id: String, evidence: String, canRetry: Bool)
    case risk(String)

    var height: CGFloat {
        switch self {
        case .setup(false), .observer(false), .locked, .unknown, .checking: return 44
        case .setup(true), .risk: return 120
        case .approve, .review, .observer(true): return 156
        }
    }

    var token: String? {
        if case .approve(let token, _, _) = self { return token }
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
    private var more: Action?
    private var scope: Action?
    private var sent = false
    private var pausedReview: Card?
    private weak var predecessor: NSView?
    var setupAvailable = false
    var onChoice: ((Choice) -> Void)?
    var onLayout: (() -> Void)?
    var visible: ((String?) -> Void)?
    var height: CGFloat { state?.height ?? 0 }
    var confirmingTakeover: Bool { state == .observer(true) }
    var waiting = false {
        didSet { if state == .observer(false) { updateObserver() } }
    }
    var notice: CGFloat { confirmingTakeover ? 52 : height > 0 ? height + 8 : 0 }
    var covered = false {
        didSet {
            guard covered != oldValue else { return }
            if covered { cancelTakeover(); showScope(false) }
            for button in buttons { button.isEnabled = !covered && !sent && button !== allow && button !== scope }
            reportVisibility()
        }
    }

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        surface = Panel(theme, .notice)
        super.init(frame: .zero)
        isHidden = true
        wantsLayer = true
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
        layer?.backgroundColor = confirmingTakeover ? p.scrim.cgColor : nil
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
        scope?.isEnabled = canApprove && !sent && !covered && scope?.isHidden == false
        refusal?.isEnabled = !covered && !sent
        if state?.token != nil { hint.stringValue = canApprove ? "仅本次有效" : "请先核对请求" }
    }

    private func show(_ next: Card?) {
        if state?.token != nil { visible?(nil) }
        pausedReview = nil
        sent = false
        let wasConfirming = confirmingTakeover
        state = next
        if confirmingTakeover != wasConfirming, let parent = superview {
            if confirmingTakeover, let index = parent.subviews.firstIndex(of: self), index > 0 {
                predecessor = parent.subviews[index - 1]
            }
            parent.addSubview(self, positioned: .above, relativeTo: confirmingTakeover ? nil : predecessor)
        }
        for button in buttons { button.removeFromSuperview() }
        buttons.removeAll()
        allow = nil
        refusal = nil
        scope = nil
        more = nil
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
            preview.string = setupAvailable ? "" : "当前版本不在窗口中接收密钥。可先浏览会话，或使用已配置的本机服务。"
            add(setupAvailable ? "连接供应商" : expanded ? "取消" : "配置凭据", .accent) { [weak self] in self?.onChoice?(.setup(!expanded)) }
        case .observer(false):
            icon.image = symbol("eye")
            updateObserver()
            add("接管编辑", .accent) { [weak self] in self?.show(.observer(true)) }
        case .observer(true):
            heading.stringValue = "在此窗口接管编辑？"
            preview.string = "另一窗口将变为只读。两边的草稿各自保留，待审批请求转到这里。"
            add("确认接管", .primary) { [weak self] in
                self?.cancelTakeover()
                self?.onChoice?(.takeover)
            }
            add("取消") { [weak self] in self?.cancelTakeover() }
            pausedReview = .observer(false)
        case .checking:
            icon.image = symbol("eye")
            heading.stringValue = "只读 · 等待服务核对结果后可以接管"
        case .locked:
            icon.image = symbol("lock")
            heading.stringValue = "只读 · 其他程序正在写入此会话"
            add("重新检查", .accent) { [weak self] in self?.onChoice?(.refreshLock) }
        case .approve(let token, let description, let session):
            icon.image = symbol("checkmark.shield")
            heading.stringValue = session || description.hasPrefix("bash\n") ? "允许运行这条命令吗？" : "允许本次工具请求吗？"
            preview.string = description
            allow = add("允许一次  ⌃↵", .primary) { [weak self] in self?.answer(.once, token) }
            allow?.isEnabled = false
            refusal = add("拒绝") { [weak self] in self?.answer(.deny, token) }
            if session {
                more = add("更多范围", .accent) { [weak self] in self?.toggleScope() }
                scope = add("本会话允许受限命令", .line) { [weak self] in self?.answer(.session, token) }
                scope?.isHidden = true
                scope?.isEnabled = false
            }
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

    private func updateObserver() {
        heading.stringValue = waiting ? "只读 · 另一窗口正在等待审批" : "只读 · 另一窗口正在编辑"
    }

    func cancelTakeover() {
        if confirmingTakeover { show(.observer(false)) }
    }

    func position(x: CGFloat, y: CGFloat, width: CGFloat) {
        if confirmingTakeover, let host = superview { frame = host.bounds }
        else { place(x, y, width, height) }
    }

    private func toggleScope() {
        guard let scope, !covered, !sent else { return }
        showScope(scope.isHidden)
    }

    private func showScope(_ expanded: Bool) {
        guard let scope, let more else { return }
        scope.isHidden = !expanded
        scope.isEnabled = expanded && allow?.isEnabled == true && !sent && !covered
        more.title = expanded ? "收起范围" : "更多范围"
        more.identify(more.title)
        more.setAccessibilityExpanded(expanded)
        needsLayout = true
    }

    private func answer(_ decision: ApprovalDecision, _ token: String) {
        guard !sent, !covered, state?.token == token, decision == .deny || allow?.isEnabled == true else { return }
        guard decision != .session || scope?.isEnabled == true && scope?.isHidden == false else { return }
        sent = true
        for action in buttons { action.isEnabled = false }
        onChoice?(.respond(decision, token))
    }

    func key(_ event: NSEvent) -> Bool {
        if confirmingTakeover {
            if event.modifierFlags.contains(.command) { return false }
            if event.keyCode == 53 { cancelTakeover() }
            if event.keyCode == 48 && !event.isARepeat {
                let focused = buttons.first { window?.firstResponder === $0 }
                window?.makeFirstResponder(focused === buttons.last ? buttons.first : buttons.last)
            }
            if [36, 49, 76].contains(event.keyCode), !event.isARepeat {
                if window?.firstResponder === buttons.first { buttons.first?.performClick(nil) }
                else { cancelTakeover() }
            }
            return true
        }
        guard let allow, let refusal else { return false }
        let flags = event.modifierFlags.intersection([.shift, .option, .control, .command])
        if event.keyCode == 53 && flags.isEmpty {
            if !event.isARepeat { refusal.performClick(nil) }
            return true
        }
        if event.keyCode == 31 && flags == .control && scope != nil {
            if !event.isARepeat { toggleScope() }
            return true
        }
        if (event.keyCode == 36 || event.keyCode == 12) && flags == .control {
            if allow.isEnabled && !event.isARepeat { allow.performClick(nil) }
            return true
        }
        if event.keyCode == 36 || event.keyCode == 76 { return flags != .shift }
        return event.keyCode == 49 && buttons.contains { window?.firstResponder === $0 }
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
        let w = confirmingTakeover ? max(0, min(440, bounds.width - 32)) : bounds.width
        let h = confirmingTakeover ? height : bounds.height
        surface.place((bounds.width - w) / 2, (bounds.height - h) / 2, w, h)
        var edge = w - 10
        for button in buttons where button !== scope {
            let width = max(54, ceil((button.title as NSString).size(withAttributes: [.font: button.font!]).width) + 26)
            edge -= width
            button.place(edge, h - 37, width, 30)
            edge -= 4
        }
        icon.place(14, 12, 18, 18)
        heading.place(38, 12, (h > 44 ? w - 14 : edge) - 38, 21)
        hint.isHidden = edge < 118
        hint.place(16, h - 31, max(0, edge - 20), 20)
        let expanded = scope?.isHidden == false
        if expanded { scope?.place(w - 184, h - 72, 172, 30) }
        document.place(12, 39, w - 24, h - (expanded ? 116 : 82))
        documentGlass.frame = document.frame
        if state?.token != nil { reportVisibility() }
    }
}
