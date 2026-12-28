import AppKit

class ContentDrawer: Plane {
    let panel: Panel
    let theme: DesktopAppearance
    let zoom, closeButton: Action
    private let subject: String
    private(set) var expanded = false
    private(set) var presented = false
    private var compact = false
    private(set) var zooming = false
    var coversInput: Bool { presented && (compact || expanded) }
    var onPresent: (() -> Void)?
    var onClose: (() -> Void)?
    var onChange: ((ContentDrawer) -> Void)?

    init(_ theme: DesktopAppearance, subject: String) {
        self.theme = theme
        self.subject = subject
        panel = Panel(theme, .right)
        zoom = Action(theme, "放大\(subject)", icon: "arrow.up.left.and.arrow.down.right")
        closeButton = Action(theme, "关闭\(subject)", icon: "xmark")
        super.init(frame: .zero)
        isHidden = true
        install(panel, zoom, closeButton)
        closeButton.perform = { [weak self] in self?.onClose?() }
        zoom.perform = { [weak self] in
            guard let self else { return }
            expanded.toggle()
            updateZoom()
            onChange?(self)
        }
    }

    required init?(coder: NSCoder) { nil }

    private func updateZoom() {
        zoom.identify((expanded ? "还原" : "放大") + subject)
        zoom.image = symbol(expanded ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right", 13)
    }

    func apply() {
        panel.apply()
        zoom.needsDisplay = true
        closeButton.needsDisplay = true
    }

    func present() {
        onPresent?()
        presented = true
        isHidden = false
        needsLayout = true
        onChange?(self)
    }

    func dismissDrawer() {
        guard presented else { return }
        presented = false
        expanded = false
        updateZoom()
        onChange?(self)
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        presented ? super.hitTest(point) : nil
    }

    func position(left: CGFloat, width: CGFloat, bottom: CGFloat, progress: CGFloat, zoomLevel: CGFloat) -> CGFloat {
        if !presented && progress == 0 { isHidden = true; return 0 }
        compact = width < 710
        zoom.isHidden = compact
        zooming = zoomLevel > 0 && zoomLevel < 1
        let overlay = compact ? 1 : zoomLevel
        let gap = GlassMetrics.gutter
        let side = min(540, max(370, (width * 0.42).rounded()))
        let inset = side * (1 - overlay)
        let top = gap + ((left == 0 ? 66 : 44) - gap) * overlay
        let span = inset + (width - gap) * overlay
        let x = left + width - span + 32 * (1 - progress)
        place(x, top, span - gap, bottom - top - gap)
        alphaValue = progress
        return (inset * progress).rounded()
    }

    override func layout() {
        super.layout()
        panel.frame = bounds
        zoom.place(bounds.width - 73, 9, 30, 30)
        closeButton.place(bounds.width - 40, 9, 30, 30)
    }
}
