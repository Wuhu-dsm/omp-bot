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
        case .setup(true), .risk, .observer(true): return 156
        case .approve, .review: return 172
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
    let disclosure: Action
    private let folding = WindowFrameClock()
    private var expanded = true
    private var reveal: CGFloat = 1
    private let heading = caption()
    private let icon = NSImageView()
    private let preview = NSTextView()
    private let document = NSScrollView()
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
    var height: CGFloat {
        guard let state else { return 0 }
        guard state.token != nil else { return state.height }
        let details = ((state.height - 96) * reveal).rounded()
        return 96 + details + (scope?.isHidden == false ? 40 : 0)
    }
    var confirmingTakeover: Bool { state == .observer(true) }
    var waiting = false {
        didSet { if state == .observer(false) { updateObserver() } }
    }
    var notice: CGFloat {
        if confirmingTakeover { return 52 }
        if state?.token != nil { return height + 12 }
        return height > 0 ? height + 8 : 0
    }
    var covered = false {
        didSet {
            guard covered != oldValue else { return }
            if covered { cancelTakeover(); showScope(false) }
            for button in buttons { button.isEnabled = !covered && !sent && button !== allow && button !== scope }
            disclosure.isEnabled = !covered && !sent
            updateHint()
            reportVisibility()
        }
    }

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        surface = Panel(theme, .notice)
        disclosure = Action(theme, "收起请求详情")
        super.init(frame: .zero)
        isHidden = true
        wantsLayer = true
        preview.isEditable = false
        preview.isSelectable = true
        preview.drawsBackground = false
        preview.isHorizontallyResizable = false
        preview.isVerticallyResizable = true
        preview.textContainerInset = NSSize(width: 12, height: 12)
        preview.textContainer?.lineFragmentPadding = 0
        preview.setAccessibilityLabel("请求详情")
        preview.textContainer?.widthTracksTextView = true
        preview.autoresizingMask = .width
        document.hasVerticalScroller = true
        document.scrollerStyle = .overlay
        document.autohidesScrollers = true
        document.drawsBackground = false
        document.documentView = preview
        install(surface)
        surface.install(heading, icon, document, hint, disclosure)
        disclosure.radius = 14
        disclosure.perform = { [weak self] in self?.toggleDetails() }
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        let p = theme.palette
        layer?.backgroundColor = confirmingTakeover ? p.scrim.cgColor : nil
        surface.apply()
        heading.font = theme.font(.bodyStrong)
        heading.textColor = p.ink
        hint.font = theme.font(.caption)
        hint.textColor = p.secondary
        icon.contentTintColor = state?.token == nil ? p.accent : p.ink
        preview.textColor = p.ink
        preview.font = state?.token == nil ? theme.font(.label) : theme.font(.code, size: 13)
        if !theme.animatesControls {
            surface.layer?.removeAnimation(forKey: "arrival")
            if folding.isRunning { fold(to: expanded ? 1 : 0) }
        }
        disclosure.needsDisplay = true
        document.stylePreview(in: theme)
        for button in buttons { button.needsDisplay = true }
    }

    func update(_ next: Card?, canApprove: Bool = false) {
        if next != state && (pausedReview == nil || next != pausedReview) {
            show(next)
        }
        allow?.isEnabled = canApprove && !sent && !covered
        scope?.isEnabled = canApprove && !sent && !covered && scope?.isHidden == false
        refusal?.isEnabled = !covered && !sent
        updateHint()
    }

    private func updateHint() {
        guard let allow else { return }
        let description = scope?.isHidden == false ? "选择授权范围" : "仅本次有效"
        hint.stringValue = allow.isEnabled ? description : "请先核对请求"
    }

    private func show(_ next: Card?) {
        if state?.token != nil { visible?(nil) }
        folding.stop()
        expanded = true
        reveal = 1
        surface.layer?.removeAnimation(forKey: "arrival")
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
        disclosure.isHidden = next?.token == nil
        disclosure.isEnabled = !covered
        hint.stringValue = ""
        preview.string = ""
        defer {
            apply()
            needsLayout = true
            onLayout?()
        }
        guard let next else { return }
        switch next {
        case .approve: surface.present(.approval)
        case .observer(true), .risk, .review: surface.present(.dialog)
        case .setup, .observer(false), .checking, .locked, .unknown: surface.present(.notice)
        }
        icon.image = NianGaoIcon.infoRound.image(theme, size: 22)
        document.alphaValue = 1
        document.isHidden = next.height <= 44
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
            icon.image = NianGaoIcon.lock.image(theme, size: 20)
            heading.stringValue = "只读 · 其他程序正在写入此会话"
            add("重新检查", .accent) { [weak self] in self?.onChoice?(.refreshLock) }
        case .approve(let token, let description, let session):
            icon.image = NianGaoIcon.shield.image(theme, size: 24)
            updateDisclosure()
            arrive()
            heading.stringValue = session || description.hasPrefix("bash\n") ? "允许运行这条命令吗？" : "允许本次工具请求吗？"
            preview.string = description
            preview.setSelectedRange(.init(location: 0, length: 0))
            document.contentView.scroll(to: .zero)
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
        updateHint()
        onLayout?()
        needsLayout = true
    }

    private func answer(_ decision: ApprovalDecision, _ token: String) {
        guard !sent, !covered, state?.token == token, decision == .deny || allow?.isEnabled == true else { return }
        guard decision != .session || scope?.isEnabled == true && scope?.isHidden == false else { return }
        sent = true
        disclosure.isEnabled = false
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
    private func add(_ label: String, _ look: Action.Look = .subtle, action: @escaping () -> Void) -> Action {
        let button = Action(theme, label, text: label, style: look, role: .bodyStrong)
        button.radius = 16
        button.perform = { [weak self, weak button] in
            guard let self, !covered, let button, button.isEnabled, buttons.contains(button) else { return }
            action()
        }
        button.isEnabled = !covered
        surface.addSubview(button)
        buttons.append(button)
        return button
    }

    // Animate the panel independently of the token's visibility lease.
    private func arrive() {
        guard theme.animatesControls else { return }
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0.35
        fade.toValue = 1
        let slide = CABasicAnimation(keyPath: "transform.translation.y")
        slide.fromValue = 7
        slide.toValue = 0
        let group = CAAnimationGroup()
        group.duration = 0.38
        group.timingFunction = CAMediaTimingFunction(name: .easeOut)
        group.animations = [slide, fade]
        surface.layer?.add(group, forKey: "arrival")
    }

    private func updateDisclosure() {
        disclosure.identify(expanded ? "收起请求详情" : "展开请求详情")
        disclosure.image = symbol(expanded ? "chevron.up" : "chevron.down", 12, weight: .medium)
        disclosure.setAccessibilityExpanded(expanded)
    }

    private func fold(to value: CGFloat) {
        if value == 0 || value == 1 { folding.stop() }
        reveal = value
        document.alphaValue = value
        document.isHidden = value == 0
        needsLayout = true
        onLayout?()
    }

    private func toggleDetails() {
        guard state?.token != nil, !covered, !sent else { return }
        expanded.toggle()
        updateDisclosure()
        folding.stop()
        let from = reveal
        let target: CGFloat = expanded ? 1 : 0
        guard theme.animatesControls, window?.isKeyWindow == true, from != target else {
            fold(to: target)
            return
        }
        let start = CACurrentMediaTime()
        folding.start(in: window) { [weak self] now, _ in
            guard let self else { return }
            let t = now - start
            if t >= DesktopMotion.panelDuration || !theme.animatesControls || window?.isKeyWindow != true {
                fold(to: target)
            } else if t > 0 {
                // Overdamped disclosure spring, k = 1000, c = 70, mass = 1.
                let decay = (5 * exp(-20 * t) - 2 * exp(-50 * t)) / 3
                fold(to: target + (from - target) * CGFloat(decay))
            }
        }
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
        guard let state else { return }
        if state.height == 44 {
            let edge = buttons.first.map { button -> CGFloat in
                let width = max(84, ceil(button.intrinsicContentSize.width) + 22)
                button.place(w - 10 - width, 6, width, 32)
                return button.frame.minX - 6
            } ?? w - 16
            icon.place(14, 12, 20, 20)
            heading.placeLine(x: 40, centerY: 22, width: edge - 40)
            hint.isHidden = true
            return
        }

        let approval = state.token != nil
        let gap: CGFloat = approval ? 12 : 8
        let inset: CGFloat = approval ? 16 : 12
        let row = h - inset - 32
        let scopeHeight: CGFloat = scope?.isHidden == false ? 40 : 0
        let textTop = inset + 20 + gap
        let titleEnd = w - inset - (approval ? 32 : 0)

        icon.place(inset, inset - 2, 24, 24)
        disclosure.place(w - inset - 28, inset - 4, 28, 28)
        hint.isHidden = !approval || titleEnd < 300
        hint.alignment = .right
        hint.placeLine(x: titleEnd - 90, centerY: inset + 10, width: 90)
        heading.placeLine(x: inset + 32, centerY: inset + 10,
                          width: titleEnd - inset - 32 - (hint.isHidden ? 0 : 96))
        document.place(inset, textTop, w - 2 * inset, row - scopeHeight - gap - textTop)

        // Expanding a larger grant never moves the one-shot and deny targets.
        if scopeHeight > 0 { scope?.place(inset, row - scopeHeight, 176, 32) }
        var x = inset
        for button in buttons where button !== scope {
            let title = (button.title as NSString).size(withAttributes: [.font: button.font!])
            let width = max(100, ceil(title.width) + 24)
            button.place(x, row, width, 32)
            x += width + 8
        }
        if approval { reportVisibility() }
    }
}
