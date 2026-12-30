import AppKit
import ImageIO

final class TranscriptThumbnail: MotionButton {
    private let thumbnail: NSImage?
    private let open: () -> Void
    var imageScale: CGFloat { 1 + 0.075 * rollover }

    init(_ theme: DesktopAppearance, data: Data, index: Int, open: @escaping () -> Void) {
        self.open = open
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                       kCGImageSourceCreateThumbnailWithTransform: true,
                                       kCGImageSourceThumbnailMaxPixelSize: 560]
        if let source = CGImageSourceCreateWithData(data as CFData, nil),
           let type = CGImageSourceGetType(source) as String?, type != "public.svg-image",
           let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) {
            thumbnail = NSImage(cgImage: image, size: .zero)
        } else { thumbnail = nil }
        super.init(theme)
        setButtonType(.momentaryChange)
        focusRingType = .exterior
        title = ""
        isEnabled = thumbnail != nil
        toolTip = isEnabled ? "预览图片 \(index + 1)" : "图片 \(index + 1) 无法读取"
        setAccessibilityLabel(toolTip)
        target = self
        action = #selector(showImage)
    }

    required init?(coder: NSCoder) { nil }

    @objc private func showImage() {
        guard isEnabled else { return }
        window?.makeFirstResponder(self)
        open()
    }

    override func drawFace(_ dirtyRect: NSRect) {
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        let clip = NSBezierPath(roundedRect: bounds, xRadius: 11, yRadius: 11)
        theme.palette.hover.setFill()
        clip.fill()
        clip.addClip()
        guard let thumbnail else {
            "无法预览".draw(at: .init(x: 4, y: bounds.midY), withAttributes: [.foregroundColor: theme.palette.secondary])
            return
        }
        let size = thumbnail.size
        let zoom = theme.animatesControls ? imageScale : 1
        let scale = max(bounds.width / size.width, bounds.height / size.height) * zoom
        let rect = NSRect(x: bounds.midX - size.width * scale / 2, y: bounds.midY - size.height * scale / 2,
                          width: size.width * scale, height: size.height * scale)
        thumbnail.draw(in: rect, from: .zero, operation: .sourceOver, fraction: isHighlighted ? 0.75 : 1,
                       respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high])
    }
}

@MainActor
final class RichControls {
    private struct Card {
        let rect: NSRect
        let header: CGFloat
        let stripes: [NSRect]
    }
    private var controls: [NSView] = []
    private var cards: [Card] = []
    static let radius = GlassMetrics.controlRadius + 4
    var cardFrames: [NSRect] { cards.map(\.rect) }
    var cardBounds: NSRect { cards.reduce(.null) { $0.union($1.rect) } }

    func openImage(at index: Int) {
        let photos = controls.compactMap { $0 as? TranscriptThumbnail }
        if photos.indices.contains(index) { photos[index].performClick(nil) }
    }

    func remove() {
        for control in controls { control.removeFromSuperview() }
        controls.removeAll()
        cards.removeAll()
    }

    func draw(_ dirty: NSRect, theme: DesktopAppearance) {
        let p = theme.palette
        let contrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
        let radius = Self.radius
        for card in cards where card.rect.intersects(dirty) {
            let rect = card.rect
            let body = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
            NSGraphicsContext.saveGraphicsState()
            if theme.usesGlass {
                body.addClip()
                NSGradient(colors: p.glassWash)?.draw(from: rect.origin, to: NSPoint(x: rect.minX, y: rect.maxY), options: [])
            } else {
                NSGraphicsContext.saveGraphicsState()
                let shadow = NSShadow()
                shadow.shadowColor = p.shadow.withAlphaComponent(theme.isDark ? 0.16 : 0.08)
                shadow.shadowOffset = .init(width: 0, height: -2)
                shadow.shadowBlurRadius = 7
                shadow.set()
                p.control.setFill()
                body.fill()
                NSGraphicsContext.restoreGraphicsState()
                body.addClip()
                NSGradient(starting: p.shine.withAlphaComponent(theme.isDark ? 0.06 : 0.46),
                           ending: p.accent.withAlphaComponent(0.025))?
                    .draw(from: rect.origin, to: NSPoint(x: rect.maxX, y: rect.maxY), options: [])
            }
            p.accent.withAlphaComponent(theme.isDark ? 0.085 : 0.07).setFill()
            NSRect(x: rect.minX, y: rect.minY, width: rect.width, height: card.header).fill()
            p.ink.withAlphaComponent(contrast ? 0.1 : 0.045).setFill()
            for band in card.stripes where band.intersects(dirty) { band.fill() }
            if contrast {
                p.ink.setStroke()
                body.lineWidth = GlassStroke.contrast
                body.stroke()
            } else if !theme.usesGlass {
                let edge = NSBezierPath()
                edge.move(to: NSPoint(x: rect.minX + radius, y: rect.minY + GlassStroke.hairline))
                edge.line(to: NSPoint(x: rect.maxX - radius, y: rect.minY + GlassStroke.hairline))
                p.shine.withAlphaComponent(theme.isDark ? 0.13 : 0.48).setStroke()
                edge.lineWidth = GlassStroke.hairline
                edge.stroke()
            }
            NSGraphicsContext.restoreGraphicsState()
        }
    }

    func installTable(_ rows: [Int], in doc: NSTextView, start: Int, width: CGFloat) {
        guard let layout = doc.layoutManager, let storage = doc.textStorage else { return }
        let x = doc.textContainerOrigin.x
        let bands: [NSRect] = rows.compactMap { index in
            let character = start + index
            guard character < storage.length,
                  let style = storage.attribute(.paragraphStyle, at: character, effectiveRange: nil) as? NSParagraphStyle,
                  let block = style.textBlocks.first else { return nil }
            let glyph = layout.glyphIndexForCharacter(at: character)
            let bounds = layout.boundsRect(for: block, at: glyph, effectiveRange: nil)
            return NSRect(x: x, y: doc.textContainerOrigin.y + bounds.minY, width: width, height: bounds.height)
        }
        guard let head = bands.first, let foot = bands.last else { return }
        let top = head.minY + TranscriptTable.before
        let height = foot.maxY - top - TranscriptTable.after
        let stripes = stride(from: 2, to: bands.count, by: 2).map { bands[$0] }
        cards.append(Card(rect: NSRect(x: x, y: top, width: width, height: height),
                          header: head.maxY - top, stripes: stripes))
    }

    func install(_ rich: ReadingMarkup, in doc: TranscriptDocument, start: Int,
                 theme: DesktopAppearance, board: NSPasteboard) {
        guard let layout = doc.layoutManager else { return }
        let x = doc.textContainerOrigin.x
        let width = doc.columnWidth
        func add(_ view: NSView, _ rect: NSRect) {
            controls.append(view)
            view.frame = rect
            doc.addSubview(view)
        }
        for (range, part) in rich.parts {
            let chars = NSRange(location: start + range.location, length: range.length)
            let glyphs = layout.glyphRange(forCharacterRange: chars, actualCharacterRange: nil)
            guard glyphs.length > 0 else { continue }
            let first = layout.lineFragmentUsedRect(forGlyphAt: glyphs.location, effectiveRange: nil)
            let last = layout.lineFragmentUsedRect(forGlyphAt: NSMaxRange(glyphs) - 1, effectiveRange: nil)
            let y = doc.textContainerOrigin.y + first.minY
            switch part {
            case let .table(rows):
                installTable(rows, in: doc, start: start, width: width)
            case let .gallery(images, indices, size, names, numbers, alignedRight):
                let leading = alignedRight ? x + width - (size.width + 3) * CGFloat(indices.count) + 3 : x
                for (j, index) in indices.enumerated() {
                    let button = TranscriptThumbnail(theme, data: images[index], index: index) { [weak doc] in
                        doc?.selectedImageNames = names
                        doc?.selectedImageNumbers = numbers
                        doc?.onImage?(images, index)
                    }
                    let frame = NSRect(x: leading + (size.width + 3) * CGFloat(j), y: y, width: size.width, height: size.height)
                    if let number = numbers[index] ?? (names[index].isEmpty ? nil : index + 1) {
                        let description = names[index].isEmpty ? "#\(number)" : "#\(number)  " + names[index]
                        button.toolTip = description
                        button.setAccessibilityLabel(description)
                    }
                    add(button, frame)
                }
            case let .code(language, source, preview, key):
                let height = last.maxY - first.minY
                cards.append(Card(rect: NSRect(x: x, y: y, width: width, height: height), header: 35, stripes: []))
                let title = language == "chart" ? "图表" : language == "svg" ? "SVG" : language == "mermaid" ? "Mermaid" : language.isEmpty ? "代码" : language
                let label = caption(title)
                label.font = theme.font(.captionStrong)
                label.textColor = theme.palette.secondary
                label.lineBreakMode = .byTruncatingTail
                add(label, NSRect(x: x + 14, y: y + 10, width: max(0, width - (key == nil ? 96 : 154)), height: 18))
                let copy = TranscriptCopy(theme, "复制代码", text: "复制", source: source, board: board)
                add(copy, NSRect(x: x + max(0, width - 74), y: y + 4, width: min(67, width), height: 26))
                if let key {
                    let label = preview == nil ? "预览 \(title)" : "查看 \(title) 代码"
                    let toggle = Action(theme, label, text: preview == nil ? "预览" : "代码", role: .caption)
                    toggle.perform = { [weak doc] in doc?.toggleSource(key) }
                    add(toggle, NSRect(x: x + max(0, width - 126), y: y + 4, width: 50, height: 26))
                }
                if let preview {
                    let picture = NSImageView(image: preview)
                    picture.setAccessibilityLabel(title)
                    picture.imageScaling = .scaleProportionallyUpOrDown
                    add(picture, NSRect(x: x + 12, y: y + 40, width: max(1, width - 24), height: max(1, height - 52)))
                }
            }
        }
    }
}
