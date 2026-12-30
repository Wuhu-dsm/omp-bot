import AppKit

/// Back only visible text fragments. Both bubbles and inline code stay behind the selectable text.
@MainActor
final class TextGlass {
    private let radius: CGFloat
    private var surfaces = [NSView]()
    // Keep a few detached views for reversals, independent of the length of a code-heavy reply.
    private var spare = [NSView]()

    init(radius: CGFloat) { self.radius = radius }

    func position(_ frames: [NSRect], below pane: NSView) {
        while surfaces.count > frames.count {
            let surface = surfaces.removeLast()
            surface.removeFromSuperview()
            if spare.count < 8 { spare.append(surface) }
        }
        for (index, frame) in frames.enumerated() {
            if index == surfaces.count {
                let surface = spare.popLast() ?? makeSurface()
                pane.superview?.addSubview(surface, positioned: .below, relativeTo: pane)
                surfaces.append(surface)
            }
            if surfaces[index].frame != frame { surfaces[index].frame = frame }
        }
    }

    private func makeSurface() -> NSView {
        let surface: NSView
        if #available(macOS 26, *) {
            let glass = NSGlassEffectView()
            glass.style = .clear
            glass.cornerRadius = radius
            surface = glass
        } else {
            let material = NSVisualEffectView()
            material.blendingMode = .withinWindow
            material.material = .underWindowBackground
            material.state = .active
            material.wantsLayer = true
            material.layer?.cornerRadius = radius
            material.layer?.masksToBounds = true
            surface = material
        }
        surface.wantsLayer = true
        surface.setAccessibilityElement(false)
        return surface
    }
}

@MainActor
enum InlineCode {
    static let attribute = NSAttributedString.Key("catboy.inlineCode")
    static let radius: CGFloat = 6
    private static let padding: CGFloat = 4

    /// Reserve air next to a code span without inserting spaces into search, links or copied text.
    static func spaceRuns(in text: NSMutableAttributedString) {
        var edges = IndexSet()
        text.enumerateAttribute(attribute, in: NSRange(location: 0, length: text.length)) { size, range, _ in
            guard size != nil else { return }
            edges.insert(range.location)
            edges.insert(NSMaxRange(range))
        }
        let content = text.string as NSString
        for edge in edges where edge > 0 && edge < text.length {
            let previous = content.rangeOfComposedCharacterSequence(at: edge - 1)
            text.addAttribute(.kern, value: padding + 2, range: previous)
        }
    }

    static func frames(in text: NSTextView, range: NSRange) -> [NSRect] {
        guard let store = text.textStorage, let layout = text.layoutManager, let container = text.textContainer else { return [] }
        let origin = text.textContainerOrigin
        var frames = [NSRect]()
        store.enumerateAttribute(attribute, in: range) { value, span, _ in
            guard let size = value as? CGFloat else { return }
            let glyphs = layout.glyphRange(forCharacterRange: span, actualCharacterRange: nil)
            layout.enumerateLineFragments(forGlyphRange: glyphs) { line, _, _, fragment, _ in
                let part = NSIntersectionRange(fragment, glyphs)
                guard part.length > 0 else { return }
                let box = layout.boundingRect(forGlyphRange: part, in: container)
                let baseline = line.minY + layout.location(forGlyphAt: part.location).y
                let height = min(line.height - 2, size + 7)
                let midY = baseline - size * 0.36
                let end = layout.characterIndexForGlyph(at: NSMaxRange(part) - 1)
                let kern = (store.attribute(.kern, at: end, effectiveRange: nil) as? NSNumber)?.doubleValue ?? 0
                let rect = NSRect(x: origin.x + box.minX - padding, y: origin.y + (midY - height / 2).rounded(),
                                  width: box.width - kern + 2 * padding, height: height)
                if !rect.isEmpty { frames.append(rect) }
            }
        }
        return frames
    }

    /// Keep the same contour on solid themes and on the reader's shared glass pane.
    static func draw(_ frames: [NSRect], in dirty: NSRect, theme: DesktopAppearance) {
        guard !frames.isEmpty else { return }
        let p = theme.palette
        let contrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
        let glass = theme.usesGlass
        let fill = glass ? p.accent.withAlphaComponent(0.11) :
            (p.control.blended(withFraction: 0.12, of: p.accent) ?? p.control).withAlphaComponent(1)
        for frame in frames where frame.intersects(dirty) {
            let shape = NSBezierPath(roundedRect: frame, xRadius: radius, yRadius: radius)
            fill.setFill()
            shape.fill()
            if !glass {
                (contrast ? p.ink : p.border).setStroke()
                shape.lineWidth = contrast ? GlassStroke.contrast : GlassStroke.hairline
                shape.stroke()
            }
        }
    }
}
