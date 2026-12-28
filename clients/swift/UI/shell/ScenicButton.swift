import AppKit

enum Emblem: String {
    case stars = #"<path d="M10 4c1.4 6.3 2.5 7.5 8.5 8.7C12.4 14 11.6 15 10 21.5 8.7 15.3 7.6 14.1 1.7 12.7 7.8 11.3 8.8 10.1 10 4ZM18.5 2v6m-3-3h6"/>"#
    case mountains = #"<path d="m2 19 7-13 5 9 3-5 5 9z"/><circle cx="15.5" cy="5" r="1.8"/>"#

    @MainActor var image: NSImage? {
        let svg = """
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
             fill="none" stroke="black" stroke-width="1.7"
             stroke-linecap="round" stroke-linejoin="round">\(rawValue)</svg>
        """
        let image = NSImage(data: Data(svg.utf8))
        image?.isTemplate = true
        return image
    }
}

final class ScenicButton: Action {
    var scene: Landscape? { didSet { needsDisplay = true } }
    override var rolloverDuration: TimeInterval { 0.4 }

    override func drawFace(_ dirtyRect: NSRect) {
        guard let scene else { super.drawFace(dirtyRect); return }
        let path = NSBezierPath(roundedRect: bounds, xRadius: 12, yRadius: 12)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = theme.palette.shadow.withAlphaComponent(0.16)
        shadow.shadowBlurRadius = 3
        shadow.shadowOffset = .init(width: 0, height: -1)
        shadow.set()
        theme.palette.chrome.setFill()
        path.fill()
        NSGraphicsContext.restoreGraphicsState()
        NSGraphicsContext.saveGraphicsState()
        path.addClip()
        scene.drawPreview(in: bounds, zoom: theme.animatesControls ? 1 + 0.09 * rollover : 1,
                          bias: 0.5, pressed: isHighlighted)
        let badge = NSRect(x: bounds.maxX - 34, y: isFlipped ? bounds.maxY - 34 : 8, width: 26, height: 26)
        NSColor.black.withAlphaComponent(0.48 + (isEnabled ? 0.25 * rollover : 0)).setFill()
        NSBezierPath(roundedRect: badge, xRadius: 6, yRadius: 6).fill()
        symbol("arrow.up.left.and.arrow.down.right", 12)?.tinted(.white).draw(in: badge.insetBy(dx: 6, dy: 6))
        NSGraphicsContext.restoreGraphicsState()
    }
}
