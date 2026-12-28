import AppKit

@MainActor
func emblem(_ name: String, size: CGFloat = 28) -> NSImage? {
    let paths: String
    switch name {
    case "toussaint": paths = #"<path d="M10 8C11 4 15 1 18 1M12 6Q6 1 3 3q1 6 8 4M13 5q7-3 9 4-6 2-9-4"/><circle cx="7.4" cy="11" r="2.4"/><circle cx="12.2" cy="11" r="2.4"/><circle cx="17" cy="11" r="2.4"/><circle cx="9.8" cy="15.5" r="2.4"/><circle cx="14.6" cy="15.5" r="2.4"/><circle cx="12.2" cy="20" r="2.25"/>"#
    case "commonwealth": paths = #"<circle cx="12" cy="12" r="1.5" fill="black"/><ellipse cx="12" cy="12" rx="10.7" ry="4"/><ellipse cx="12" cy="12" rx="10.7" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10.7" ry="4" transform="rotate(120 12 12)"/>"#
    case "wulin": paths = #"<path d="m4 2 12 13-1 1L5 7 4 2Zm16 0L8 15l1 1L19 7l1-5ZM4 13l7 7m2 0 7-7M3 21l4-4m10 0 4 4M12 2v5"/>"#
    case "unity": paths = #"<path d="M3 21V4h6v6h6V4h6v17Zm0-11h18M6 6v1m12-1v1M6 21v-5m12 0v5m-8 0v-2l2-1.8 2 1.8v2M12 10V3m-1 2h2"/><circle cx="12" cy="13.6" r="1.9"/>"#
    case "stars": paths = #"<path d="M10 4c1.4 6.3 2.5 7.5 8.5 8.7C12.4 14 11.6 15 10 21.5 8.7 15.3 7.6 14.1 1.7 12.7 7.8 11.3 8.8 10.1 10 4ZM18.5 2v6m-3-3h6"/>"#
    default: paths = #"<path d="m2 19 7-13 5 9 3-5 5 9z"/><circle cx="15.5" cy="5" r="1.8"/>"#
    }
    let svg = """
    <svg xmlns="http://www.w3.org/2000/svg" width="\(size)" height="\(size)" viewBox="0 0 24 24"
         fill="none" stroke="black" stroke-width="\(size > 20 ? 1.3 : 1.7)"
         stroke-linecap="round" stroke-linejoin="round">\(paths)</svg>
    """
    let image = NSImage(data: Data(svg.utf8))
    image?.isTemplate = true
    return image
}

final class ScenicButton: Action {
    var scene: Landscape? { didSet { needsDisplay = true } }
    var postcard = false
    override var rolloverDuration: TimeInterval { 0.4 }

    override func drawFace(_ dirtyRect: NSRect) {
        guard let scene else { super.drawFace(dirtyRect); return }
        let selected = !postcard && scene.id == theme.sceneID
        let p = theme.palette
        let rect = postcard ? bounds : bounds.insetBy(dx: 3, dy: 3)
        let r: CGFloat = postcard ? 12 : 8
        let path = NSBezierPath(roundedRect: rect, xRadius: r, yRadius: r)
        NSGraphicsContext.saveGraphicsState()
        if selected {
            p.accent.setFill()
            NSBezierPath(roundedRect: bounds, xRadius: r + 3, yRadius: r + 3).fill()
            p.chrome.setFill()
            NSBezierPath(roundedRect: rect.insetBy(dx: -1.5, dy: -1.5), xRadius: r + 1.5, yRadius: r + 1.5).fill()
        } else {
            let shadow = NSShadow()
            shadow.shadowColor = p.shadow.withAlphaComponent(0.16)
            shadow.shadowBlurRadius = 3
            shadow.shadowOffset = .init(width: 0, height: -1)
            shadow.set()
            p.chrome.setFill()
            path.fill()
        }
        NSGraphicsContext.restoreGraphicsState()
        NSGraphicsContext.saveGraphicsState()
        path.addClip()
        scene.drawPreview(in: rect, zoom: theme.animatesControls ? 1 + 0.09 * rollover : 1,
                          bias: postcard ? 0.5 : scene.id == "unity" ? 0 : 0.85, pressed: isHighlighted)
        if postcard {
            let badge = NSRect(x: rect.maxX - 34, y: isFlipped ? rect.maxY - 34 : 8, width: 26, height: 26)
            NSColor.black.withAlphaComponent(0.48).setFill()
            NSBezierPath(roundedRect: badge, xRadius: 6, yRadius: 6).fill()
            symbol("arrow.up.left.and.arrow.down.right", 12)?.tinted(.white).draw(in: badge.insetBy(dx: 6, dy: 6))
        }
        NSGraphicsContext.restoreGraphicsState()
    }
}
