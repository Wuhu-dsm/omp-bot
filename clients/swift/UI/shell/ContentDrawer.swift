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
    private(set) var portraitCover: CGFloat = 0
    var coversInput: Bool { presented && (compact || expanded) }
    var onPresent: (() -> Void)?
    var onClose: (() -> Void)?
    var onChange: ((ContentDrawer) -> Void)?

    init(_ theme: DesktopAppearance, subject: String) {
        self.theme = theme
        self.subject = subject
        panel = Panel(theme, .right)
        zoom = Action(theme, "放大\(subject)", icon: "arrow.up.left.and.arrow.down.right")
        closeButton = Action(theme, "关闭\(subject)")
        super.init(frame: .zero)
        closeButton.image = NianGaoIcon.close.image(theme, size: 20)
        closeButton.radius = 16
        zoom.radius = 16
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

    func restoreSplit() {
        guard expanded else { return }
        expanded = false
        updateZoom()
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

    func sideWidth(in width: CGFloat, available: CGFloat) -> CGFloat {
        width < 710 ? 0 : min(540, max(370, (width * 0.42).rounded()))
    }

    func settledInset(in width: CGFloat, available: CGFloat? = nil) -> CGFloat {
        presented && !expanded ? sideWidth(in: width, available: available ?? width) : 0
    }

    func position(left: CGFloat, rail: CGFloat, width: CGFloat, bottom: CGFloat,
                  progress: CGFloat, zoomLevel: CGFloat,
                  fixedRail: CGFloat = 0, top: CGFloat = 0) -> CGFloat {
        if !presented && progress == 0 {
            portraitCover = 0
            isHidden = true
            return 0
        }
        // Only the conversation list travels. The navigation rail stays fixed.
        let listWidth = max(0, rail - fixedRail)
        let visible = max(0, left - fixedRail)
        let full = width + visible
        let crossing = listWidth > 0 && sideWidth(in: full - listWidth, available: full) == 0
            && sideWidth(in: full, available: full) > 0
        let side = sideWidth(in: crossing ? full : width, available: full)
        let slide = crossing ? min(1, visible / listWidth) : 0
        let overlay = side == 0 ? 1 : max(zoomLevel, slide)
        compact = side == 0 || slide > 0
        zoom.isHidden = compact
        zooming = overlay > 0 && overlay < 1
        let inset = side * (1 - overlay)
        portraitCover = overlay * progress
        let header = max(44, top) * overlay
        let span = inset + (width + visible * zoomLevel) * overlay
        let x = left + width - span + 32 * (1 - progress)
        place(x, header, span, bottom - header)
        alphaValue = progress
        return (inset * progress).rounded()
    }

    override func layout() {
        super.layout()
        panel.frame = bounds
        zoom.place(bounds.width - 79, 8, 32, 32)
        closeButton.place(bounds.width - 42, 8, 32, 32)
    }
}
