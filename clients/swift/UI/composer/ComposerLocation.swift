import AppKit

/// The welcome title uses the same project and branch supplied to the composer.
/// Authorized project pickers still install their own action over the folder.
final class ComposerLocation: Plane {
    let project = ActionLabel()
    let branch = ActionLabel()
    let disclosure: LocationDisclosure
    private(set) var isExpanded = false
    var card: LocationCard? { isExpanded ? surface : nil }
    private var surface: LocationCard?
    private let frames = WindowFrameClock()
    private var compact = false
    private let device = "本机"

    init(directory: URL, branch name: String, look: DesktopAppearance) {
        disclosure = LocationDisclosure(look, "工作位置")
        super.init(frame: .zero)
        project.set(directory.lastPathComponent, image: NianGaoIcon.folder.image(look, size: 17))
        project.toolTip = directory.path
        branch.set(name, image: NianGaoIcon.branch.image(look, size: 15))
        branch.toolTip = name
        // The trigger already speaks the unabridged values. Keep an authorized
        // project-picker button independently reachable when it is installed.
        for label in [project, branch] {
            for view in label.subviews { view.setAccessibilityElement(false) }
        }
        install(disclosure, project, branch)
        disclosure.radius = 18
        disclosure.image = NianGaoIcon.down.image(look, size: 14)
        disclosure.identify(["工作位置", device, project.value, name].filter { !$0.isEmpty }.joined(separator: "，"))
        disclosure.setAccessibilityExpanded(false)
        disclosure.perform = { [weak self] in self?.toggle() }
        apply(look)
    }

    required init?(coder: NSCoder) { nil }

    func apply(_ look: DesktopAppearance) {
        project.apply(look, role: compact ? .labelStrong : .bodyStrong, foreground: look.palette.ink)
        branch.apply(look, role: compact ? .caption : .label)
        disclosure.needsDisplay = true
        surface?.apply(look)
    }

    func position(x: CGFloat, end: CGFloat, toolbar: CGSize) {
        let small = toolbar.width <= 590
        if compact != small {
            compact = small
            apply(disclosure.theme)
        }
        let limit = floor(max(0, min(440, toolbar.width * 0.62, end - x)))
        let solo = toolbar.width < 410 || limit < 124
        let start: CGFloat = solo ? 5 : compact ? 8 : 12
        let gap: CGFloat = solo ? 0 : compact ? 8 : 12
        let arrowGap: CGFloat = solo ? 2 : compact ? 4 : 6
        disclosure.trailing = solo ? 5 : compact ? 8 : 11
        project.icon(visible: toolbar.width >= 344 && limit >= 76, gap: compact ? 5 : 7)
        branch.icon(visible: true, gap: compact ? 5 : 4)
        branch.isHidden = solo

        // Share the remaining width. A short label gives its spare room to the other.
        let fixed = start + gap + arrowGap + 14 + disclosure.trailing
        // Leave room for NSTextField's cell insets before truncating either value.
        let secondary = solo ? 0 : branch.idealWidth
        let space = max(0, min(limit - fixed, project.idealWidth + secondary))
        let left = min(project.idealWidth, max(floor(space * 0.52), space - secondary))
        place(x, (toolbar.height - 36) / 2, min(limit, fixed + space), 36)
        disclosure.frame = bounds
        project.place(start, 0, left, 36)
        branch.place(project.frame.maxX + gap, 0, space - left, 36)
        if let card, let workspace = window?.contentView as? Workspace {
            if workspace.shielded || workspace.backdrop.coveredByPanel || bounds.isEmpty { reset() }
            else { card.position(below: self) }
        }
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard let hit = super.hitTest(point) else { return nil }
        return hit is Action ? hit : disclosure
    }

    private func toggle() {
        if isExpanded { dismiss(); return }
        guard let window, let workspace = window.contentView as? Workspace, !workspace.shielded,
              !isHiddenOrHasHiddenAncestor, !workspace.backdrop.coveredByPanel,
              window.attachedSheet == nil, (window.firstResponder as? NSTextView)?.hasMarkedText() != true,
              window.makeFirstResponder(disclosure) else { return }
        let card = surface ?? LocationCard(disclosure.theme, device: device, project: project.value, branch: branch.value)
        surface = card
        if card.superview == nil {
            workspace.backdrop.addSubview(card, positioned: .below, relativeTo: workspace.veil)
        }
        card.position(below: self)
        transition(open: true)
        NSAccessibility.post(element: card, notification: .created)
    }

    func dismiss() {
        guard isExpanded else { return }
        transition(open: false)
    }

    func dismissIfOutside(_ event: NSEvent) {
        guard let card, !card.bounds.contains(card.convert(event.locationInWindow, from: nil)) else { return }
        let point = superview?.convert(event.locationInWindow, from: nil)
        if let point, hitTest(point) === disclosure, event.type == .leftMouseDown { return }
        dismiss()
    }

    func handle(_ event: NSEvent) -> Bool {
        guard let window, !isHiddenOrHasHiddenAncestor,
              let workspace = window.contentView as? Workspace, !workspace.backdrop.coveredByPanel,
              !workspace.shielded else { return false }
        if isExpanded {
            if event.keyCode == 53 {
                window.makeFirstResponder(disclosure)
                dismiss()
                return true
            }
            if event.keyCode == 48 { dismiss(); return false }
        }
        guard window.firstResponder === disclosure, event.desktopModifiers.isEmpty else { return false }
        switch event.keyCode {
        case 125:
            if !isExpanded { toggle() }
        case 36, 76, 49:
            if !event.isARepeat { toggle() }
        default: return false
        }
        return true
    }

    override func viewWillMove(toWindow next: NSWindow?) {
        if let window {
            reset()
            NotificationCenter.default.removeObserver(self, name: NSWindow.didResignKeyNotification, object: window)
        }
        super.viewWillMove(toWindow: next)
        if let next {
            NotificationCenter.default.addObserver(self, selector: #selector(reset),
                name: NSWindow.didResignKeyNotification, object: next)
        }
    }

    override func viewDidHide() {
        super.viewDidHide()
        reset()
    }

    @objc private func reset() {
        if surface != nil { transition(open: false, animate: false) }
    }

    private func transition(open: Bool, animate: Bool = true) {
        frames.stop()
        isExpanded = open
        disclosure.setAccessibilityExpanded(open)
        surface?.setAccessibilityHidden(!open)
        let start = CACurrentMediaTime()
        let from = disclosure.progress
        let to: CGFloat = open ? 1 : 0
        guard animate, disclosure.theme.animatesControls, window?.isVisible == true, from != to else {
            render(to)
            return
        }
        render(from)
        frames.start(in: window) { [weak self] now, _ in
            guard let self else { return }
            let t = disclosure.theme.animatesControls ? min(1, max(0, (now - start) / (open ? 0.24 : 0.155))) : 1
            render(to + (from - to) * CGFloat(pow(1 - t, 3)))
            if t >= 1 { frames.stop() }
        }
    }

    private func render(_ amount: CGFloat) {
        disclosure.progress = amount
        if !isExpanded && amount == 0 {
            surface?.removeFromSuperview()
            surface = nil
        } else {
            surface?.reveal(amount)
        }
    }
}

final class LocationDisclosure: Action {
    var trailing: CGFloat = 11
    var progress: CGFloat = 0 { didSet { needsDisplay = true } }
    override var rolloverDuration: TimeInterval { 0.17 }
    override var acceptsFirstResponder: Bool { isEnabled }

    override func mouseDown(with event: NSEvent) {
        guard theme.animatesControls, let face = superview?.layer else { super.mouseDown(with: event); return }
        // Transform the whole title visually. The native click target stays fixed.
        func scale(_ amount: CGFloat) {
            let effect = CABasicAnimation(keyPath: "transform")
            effect.fromValue = NSValue(caTransform3D: (face.presentation() ?? face).transform)
            effect.duration = 0.17
            effect.timingFunction = CAMediaTimingFunction(name: .easeOut)
            var transform = CATransform3DMakeScale(amount, amount, 1)
            transform.m41 = (0.5 - face.anchorPoint.x) * bounds.width * (1 - amount)
            transform.m42 = (0.5 - face.anchorPoint.y) * bounds.height * (1 - amount)
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            effect.toValue = NSValue(caTransform3D: transform)
            face.transform = transform
            face.add(effect, forKey: "press")
            CATransaction.commit()
        }
        scale(0.975)
        defer { scale(1) }
        super.mouseDown(with: event)
    }

    override func resignFirstResponder() -> Bool {
        guard super.resignFirstResponder() else { return false }
        // AppKit assigns the new responder after this callback. Selecting text
        // inside the card must keep it open.
        DispatchQueue.main.async { [weak self] in
            guard let self, let location = superview as? ComposerLocation,
                  let card = location.card, let next = window?.firstResponder as? NSView,
                  next !== self, !next.isDescendant(of: card) else { return }
            location.dismiss()
        }
        return true
    }

    override func drawFace(_ dirtyRect: NSRect) {
        let p = theme.palette
        let strength = isHighlighted ? 1 : max(progress, rollover)
        let path = NSBezierPath(roundedRect: bounds, xRadius: radius, yRadius: radius)
        p.action.withAlphaComponent(p.action.alphaComponent * strength).setFill()
        path.fill()
        if p.highContrast && strength > 0 {
            p.ink.setStroke()
            path.lineWidth = DesktopStroke.contrast
            path.stroke()
        }
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        let context = NSGraphicsContext.current?.cgContext
        context?.translateBy(x: bounds.maxX - trailing - 7, y: bounds.midY)
        context?.rotate(by: .pi * progress)
        image?.tinted(p.secondary).draw(in: NSRect(x: -7, y: -7, width: 14, height: 14), from: .zero,
                                         operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
}

final class ActionLabel: Plane {
    private let glyph = NSImageView()
    private let label = caption()
    private var gap: CGFloat = 6
    private var size: CGFloat { glyph.image?.size.width ?? 16 }
    private var inset: CGFloat { glyph.isHidden ? 0 : size + gap }
    var value: String {
        get { label.stringValue }
        set { label.stringValue = newValue }
    }
    var contentWidth: CGFloat { ceil(label.intrinsicContentSize.width) + inset }
    var idealWidth: CGFloat { contentWidth + 8 }

    func set(_ title: String, symbol name: String) {
        set(title, image: symbol(name, 13, weight: .medium))
    }

    func set(_ title: String, image: NSImage?) {
        glyph.image = image
        label.lineBreakMode = .byTruncatingMiddle
        label.stringValue = title
        install(glyph, label)
    }

    func icon(visible: Bool, gap: CGFloat) {
        guard glyph.isHidden == visible || self.gap != gap else { return }
        glyph.isHidden = !visible
        self.gap = gap
        needsLayout = true
    }

    func apply(_ theme: DesktopAppearance, role: DesktopTextRole = .label, attention: Bool = false,
               foreground: NSColor? = nil) {
        label.font = theme.font(role)
        label.textColor = attention || NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
            ? theme.palette.ink : foreground ?? theme.palette.secondary
        glyph.contentTintColor = attention ? theme.palette.accent : label.textColor
    }

    override func layout() {
        super.layout()
        glyph.place(0, bounds.midY - size / 2, size, size)
        label.placeLine(x: inset, centerY: bounds.midY, width: bounds.width - inset)
    }
}
