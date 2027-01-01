import AppKit

/// Keep native NSButton tracking, keyboard activation, focus ring and VoiceOver.
final class RailAction: Action {
    private let glyph: NianGaoRailIcon
    let hintText: String
    weak var hint: RailHint?
    private let size: CGFloat
    private var inside = false
    var selected = false {
        didSet {
            if selected != oldValue {
                setAccessibilitySelected(selected)
                needsDisplay = true
            }
        }
    }
    var pending = false {
        didSet {
            guard pending != oldValue else { return }
            setAccessibilityValue(pending ? "有待审批请求" : nil)
            needsDisplay = true
        }
    }

    init(_ look: DesktopAppearance, _ icon: NianGaoIcon, _ label: String) {
        glyph = NianGaoRailIcon(icon, look)
        hintText = label
        size = icon == .chat || icon == .search ? 32 : 24
        super.init(look, label)
        wantsLayer = true
        addSubview(glyph)
        radius = 22
    }

    required init?(coder: NSCoder) { nil }

    override func identify(_ name: String) {
        // The rail displays its own immediate hint. Do not also schedule a
        // native tooltip over it, but keep the full action available to AX.
        setAccessibilityLabel(name)
        setAccessibilityHelp(name)
    }

    override func layout() {
        super.layout()
        glyph.place((bounds.width - size) / 2, (bounds.height - size) / 2, size, size)
    }

    func refresh() {
        glyph.tint = isEnabled ? theme.palette.ink : theme.palette.muted
        let active = isEnabled && (inside || window?.firstResponder === self)
        glyph.hovered = active
        if active { hint?.show(self) } else { hint?.hide(self) }
        needsDisplay = true
    }

    override func mouseEntered(with event: NSEvent) {
        super.mouseEntered(with: event)
        inside = true
        refresh()
    }

    override func mouseExited(with event: NSEvent) {
        super.mouseExited(with: event)
        inside = false
        refresh()
    }

    override func viewDidHide() {
        super.viewDidHide()
        inside = false
        glyph.hovered = false
        hint?.hide(self)
    }

    override func becomeFirstResponder() -> Bool {
        guard super.becomeFirstResponder() else { return false }
        glyph.hovered = true
        hint?.show(self)
        return true
    }

    override func resignFirstResponder() -> Bool {
        guard super.resignFirstResponder() else { return false }
        glyph.hovered = inside
        if !inside { hint?.hide(self) }
        return true
    }

    override func drawFace(_ dirtyRect: NSRect) {
        let p = theme.palette
        if selected {
            p.panel.setFill()
            NSBezierPath(ovalIn: bounds).fill()
            if p.highContrast {
                p.ink.setStroke()
                NSBezierPath(ovalIn: bounds.insetBy(dx: 1, dy: 1)).stroke()
            }
        }
        super.drawFace(dirtyRect)
        if pending {
            p.statusBlue.setFill()
            let dot = NSRect(x: bounds.width - 12, y: isFlipped ? 0 : bounds.height - 8, width: 8, height: 8)
            NSBezierPath(ovalIn: dot).fill()
        }
    }
}

final class NavigationRail: TitleStrip {
    let avatar: CatboyView
    let hint: RailHint
    let chat, search, activity, aside, compose, settings: RailAction
    private let look: DesktopAppearance
    private let border = Plane()
    var portraitTop: CGFloat = 36 {
        didSet { if portraitTop != oldValue { needsLayout = true } }
    }

    init(_ look: DesktopAppearance) {
        self.look = look
        avatar = CatboyView(look)
        hint = RailHint(look)
        chat = RailAction(look, .chat, "对话")
        search = RailAction(look, .search, "搜索会话 ⌘K")
        activity = RailAction(look, .activity, "动态")
        aside = RailAction(look, .prChat, "侧边聊天")
        compose = RailAction(look, .compose, "新建会话")
        settings = RailAction(look, .gear, "设置")
        super.init(frame: .zero)
        wantsLayer = true
        border.wantsLayer = true
        border.passesClicks = true
        install(border, avatar, chat, search, activity, aside, compose, settings)
        for button in [chat, search, activity, aside, compose, settings] { button.hint = hint }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        layer?.backgroundColor = look.palette.stock.cgColor
        border.layer?.backgroundColor = look.palette.line.cgColor
        avatar.appearanceChanged()
        hint.apply()
        for button in [chat, search, activity, aside, compose, settings] { button.refresh() }
    }

    override func layout() {
        super.layout()
        let height = bounds.height
        let compact = height < 580
        avatar.place(bounds.midX - 24, portraitTop, 48, 48)
        settings.place(bounds.midX - 22, height - (compact ? 51 : 62), 44, 44)
        let step: CGFloat = compact ? 50 : 56
        let start = (avatar.frame.maxY + settings.frame.minY - (step * 4 + 44)) / 2
        for (i, action) in [chat, search, activity, aside, compose].enumerated() {
            action.place(bounds.midX - 22, start + CGFloat(i) * step, 44, 44)
        }
        border.place(bounds.width - 1, 0, 1, height)
        hint.align()
    }
}

/// A sibling of the rail, so a hint may cross its border without expanding
/// the rail hit area or stealing a click from the adjacent list.
final class RailHint: Plane {
    private let look: DesktopAppearance
    private let label = caption()
    private let clock = WindowFrameClock()
    private weak var anchor: RailAction?

    init(_ look: DesktopAppearance) {
        self.look = look
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 8
        if #available(macOS 14, *) { clipsToBounds = false }
        layer?.masksToBounds = false
        layer?.shadowRadius = 6
        layer?.shadowOffset = .init(width: 0, height: 2)
        setAccessibilityHidden(true)
        label.font = look.font(.caption)
        addSubview(label)
        alphaValue = 0
        isHidden = true
    }

    required init?(coder: NSCoder) { nil }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        super.viewWillMove(toWindow: newWindow)
        let center = NotificationCenter.default
        center.removeObserver(self, name: NSWindow.didResignKeyNotification, object: nil)
        if let newWindow {
            center.addObserver(self, selector: #selector(dismiss), name: NSWindow.didResignKeyNotification,
                               object: newWindow)
        }
    }

    func apply() {
        let p = look.palette
        label.textColor = p.ink
        layer?.backgroundColor = p.popover.cgColor
        layer?.shadowColor = p.shadow.cgColor
        layer?.shadowOpacity = p.highContrast ? 0 : 0.16
        layer?.borderColor = p.ink.cgColor
        layer?.borderWidth = p.highContrast ? DesktopStroke.contrast : 0
        if !look.animatesControls {
            clock.stop()
            alphaValue = anchor == nil ? 0 : 1
            align()
        }
    }

    func show(_ button: RailAction) {
        guard window?.isKeyWindow == true, !button.isHiddenOrHasHiddenAncestor, button !== anchor else { return }
        anchor = button
        label.stringValue = button.hintText
        isHidden = false
        fade(to: 1)
    }

    func hide(_ button: RailAction) {
        guard anchor === button else { return }
        anchor = nil
        fade(to: 0)
    }

    @objc private func dismiss() {
        clock.stop()
        anchor = nil
        alphaValue = 0
        isHidden = true
    }

    func align() {
        guard let anchor, let superview else { return }
        let rect = anchor.convert(anchor.bounds, to: superview)
        place(rect.maxX + 9 + 3 * alphaValue, rect.midY - 14, ceil(label.intrinsicContentSize.width) + 16, 28)
        label.placeLine(x: 8, centerY: 14, width: bounds.width - 16)
    }

    private func fade(to target: CGFloat) {
        clock.stop()
        let initial = alphaValue
        guard look.animatesControls, window?.isKeyWindow == true, target != initial else {
            alphaValue = target
            isHidden = target == 0
            align()
            return
        }
        let start = CACurrentMediaTime()
        clock.start(in: window) { [weak self] now, _ in
            guard let self else { return }
            let t = min(1, max(0, (now - start) / DesktopMotion.hoverDuration))
            alphaValue = target + (initial - target) * pow(1 - t, 3)
            align()
            if t == 1 { clock.stop(); isHidden = target == 0 }
        }
    }
}
