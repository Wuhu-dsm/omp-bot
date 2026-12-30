import AppKit

class ContentDrawer: Plane {
    let panel: Panel
    private let headingGlass: GlassHost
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
        headingGlass = GlassHost(theme, radius: 16)
        zoom = Action(theme, "放大\(subject)", icon: "arrow.up.left.and.arrow.down.right")
        closeButton = Action(theme, "关闭\(subject)", icon: "xmark")
        super.init(frame: .zero)
        isHidden = true
        install(panel, zoom, closeButton)
        panel.install(headingGlass)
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
        headingGlass.apply(theme)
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

    private func sideWidth(in width: CGFloat) -> CGFloat {
        width < 710 ? 0 : min(540, max(370, (width * 0.42).rounded()))
    }

    func settledInset(in width: CGFloat) -> CGFloat {
        presented && !expanded ? sideWidth(in: width) : 0
    }

    func position(left: CGFloat, rail: CGFloat, width: CGFloat, bottom: CGFloat,
                  progress: CGFloat, zoomLevel: CGFloat) -> CGFloat {
        if !presented && progress == 0 { isHidden = true; return 0 }
        // If the sidebar forces an overlay, move both edges on the same slide.
        // Switching modes only at the width threshold would squeeze the text twice.
        let full = width + left
        let crossing = rail > 0 && sideWidth(in: full - rail) == 0 && sideWidth(in: full) > 0
        let side = sideWidth(in: crossing ? full : width)
        let slide = crossing ? left / rail : 0
        let overlay = side == 0 ? 1 : max(zoomLevel, slide)
        compact = side == 0 || slide > 0
        zoom.isHidden = compact
        zooming = overlay > 0 && overlay < 1
        let gap = GlassMetrics.gutter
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
        headingGlass.place(8, 8, bounds.width - 16, 32)
        zoom.place(bounds.width - 73, 9, 30, 30)
        closeButton.place(bounds.width - 40, 9, 30, 30)
    }
}
