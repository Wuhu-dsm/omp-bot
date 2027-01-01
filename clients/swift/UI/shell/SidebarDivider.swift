import AppKit

/// A drag previews a width in the window's coordinate system. Keep the user's
/// last choice separate so temporary constraints never overwrite it.
final class SidebarDivider: Plane {
    private struct Drag {
        let origin: CGPoint
        let width: CGFloat
        let open: Bool
        var moved = false
    }

    private unowned let workspace: Workspace
    private var preferred = DesktopMetrics.sidebarMin
    private var preview: CGFloat?
    private var drag: Drag?
    private var hovered = false { didSet { needsDisplay = true } }
    var dragging: Bool { drag != nil }
    private var active: Bool {
        !isHidden && !workspace.shielded && !workspace.backdrop.coveredByPanel && window?.attachedSheet == nil
    }

    init(_ body: Workspace) {
        workspace = body
        super.init(frame: .zero)
        setAccessibilityElement(true)
        setAccessibilityRole(.splitter)
        setAccessibilityOrientation(.vertical)
        setAccessibilityHelp("左右键调整，按住 Shift 加速。空格切换，Home 恢复默认宽度。")
        focusRingType = .exterior
        addTrackingArea(.init(rect: .zero, options: [.activeInKeyWindow, .mouseEnteredAndExited, .inVisibleRect],
                              owner: self))
    }

    required init?(coder: NSCoder) { nil }

    private func clamp(_ value: CGFloat, reserving right: CGFloat) -> CGFloat {
        let available = workspace.bounds.width - DesktopMetrics.railWidth - right - 420
        return max(DesktopMetrics.sidebarMin, min(value.rounded(), DesktopMetrics.sidebarMax, available))
    }

    func width(reserving right: CGFloat) -> CGFloat {
        clamp(preview ?? preferred, reserving: right)
    }

    private var current: CGFloat { width(reserving: workspace.profileInset) }
    private var maximum: CGFloat { clamp(DesktopMetrics.sidebarMax, reserving: workspace.profileInset) }

    func refresh() {
        let value = workspace.showSidebar ? current : 0
        let label = value == 0 ? "展开会话栏" : "调整会话栏宽度"
        if toolTip != label {
            toolTip = label
            setAccessibilityLabel(label)
        }
        setAccessibilityMinValue(value == 0 ? 0 : DesktopMetrics.sidebarMin)
        setAccessibilityMaxValue(maximum)
        setAccessibilityValue(value)
        setAccessibilityValueDescription(value == 0 ? "已收起" : "\(Int(value)) 点")
        needsDisplay = true
    }

    override var acceptsFirstResponder: Bool { active }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { active && event?.type == .leftMouseDown }
    override var mouseDownCanMoveWindow: Bool { false }
    override func resetCursorRects() { addCursorRect(visibleRect, cursor: .resizeLeftRight) }
    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }
    override func viewDidHide() {
        super.viewDidHide()
        hovered = false
    }

    override func draw(_ dirtyRect: NSRect) {
        guard dragging || hovered || window?.firstResponder === self else { return }
        let p = workspace.look.palette
        (dragging || p.highContrast ? p.focus : p.secondary).setFill()
        NSBezierPath(roundedRect: CGRect(x: bounds.midX - 1, y: 0, width: 2, height: bounds.height),
                     xRadius: 1, yRadius: 1).fill()
    }

    override func mouseDown(with event: NSEvent) {
        guard active, !dragging, event.buttonNumber == 0 else { return }
        let open = workspace.showSidebar
        drag = Drag(origin: event.locationInWindow, width: current, open: open)
        needsDisplay = true
    }

    private func updateDrag(_ location: CGPoint) {
        guard var gesture = drag else { return }
        let dx = location.x - gesture.origin.x
        guard gesture.moved || abs(dx) > 4 || abs(location.y - gesture.origin.y) > 4 else { return }
        gesture.moved = true
        drag = gesture
        if gesture.open {
            preview = clamp(gesture.width + dx, reserving: workspace.profileInset)
            workspace.previewSidebar(1)
        } else {
            workspace.previewSidebar(min(1, max(0, dx / gesture.width)))
        }
    }

    override func mouseDragged(with event: NSEvent) {
        guard active else { cancelDrag(); return }
        updateDrag(event.locationInWindow)
    }

    override func mouseUp(with event: NSEvent) {
        guard active else { cancelDrag(); return }
        updateDrag(event.locationInWindow)
        guard let gesture = drag else { return }
        let dx = event.locationInWindow.x - gesture.origin.x
        let toggle = !gesture.moved || (gesture.open ? gesture.width + dx <= 20 : dx >= 64)
        if !toggle, let preview { preferred = preview }
        reset()
        if toggle { workspace.toggleSidebar() }
        else { workspace.restoreSidebar() }
    }

    private func reset() {
        preview = nil
        drag = nil
        needsDisplay = true
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        super.viewWillMove(toWindow: newWindow)
        let center = NotificationCenter.default
        for name in [NSWindow.didResignKeyNotification, NSWindow.willBeginSheetNotification] {
            center.removeObserver(self, name: name, object: nil)
            if let newWindow {
                center.addObserver(self, selector: #selector(cancelDrag), name: name, object: newWindow)
            }
        }
    }

    @objc func cancelDrag() {
        guard dragging else { return }
        reset()
        workspace.previewSidebar(workspace.showSidebar ? 1 : 0)
    }

    private func resize(_ delta: CGFloat) {
        if !workspace.showSidebar {
            if delta > 0 { workspace.toggleSidebar() }
        } else {
            preferred = clamp(current + delta, reserving: workspace.profileInset)
            workspace.needsLayout = true
        }
    }

    func handle(_ event: NSEvent) -> Bool {
        if dragging {
            // The same key must not both abandon a resize and answer a request.
            cancelDrag()
            return true
        }
        guard active, window?.firstResponder === self,
              event.modifierFlags.intersection([.option, .control, .command]).isEmpty else { return false }
        let step: CGFloat = event.modifierFlags.contains(.shift) ? 96 : 24
        switch event.keyCode {
        case 123: resize(-step)
        case 124: resize(step)
        case 115:
            preferred = DesktopMetrics.sidebarMin
            if !workspace.showSidebar { workspace.toggleSidebar() }
            workspace.needsLayout = true
        case 36, 49, 76: if !event.isARepeat { workspace.toggleSidebar() }
        default: return false
        }
        return true
    }

    override func keyDown(with event: NSEvent) {
        if !handle(event) { super.keyDown(with: event) }
    }

    override func accessibilityPerformPress() -> Bool {
        guard active else { return false }
        workspace.toggleSidebar()
        return true
    }

    override func accessibilityPerformIncrement() -> Bool {
        guard active else { return false }
        resize(24)
        return true
    }

    override func accessibilityPerformDecrement() -> Bool {
        guard active else { return false }
        resize(-24)
        return true
    }
}
