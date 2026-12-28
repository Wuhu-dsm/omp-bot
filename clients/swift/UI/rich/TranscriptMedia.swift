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
    private var controls: [NSView] = []
    private var plates: [NSRect] = []

    func remove() {
        for control in controls { control.removeFromSuperview() }
        controls.removeAll()
        plates.removeAll()
    }

    func draw(_ dirty: NSRect, theme: DesktopAppearance) {
        let p = theme.palette
        for rect in plates where rect.intersects(dirty) {
            let body = NSBezierPath(roundedRect: rect, xRadius: 14, yRadius: 14)
            let solid = theme.reduceTransparency || NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
            p.control.withAlphaComponent(solid ? 1 : theme.hasScenery ? 0.84 : 0.72).setFill()
            body.fill()
            p.hover.setFill()
            let head = NSRect(x: rect.minX + 5, y: rect.minY + 4, width: max(0, rect.width - 10), height: 26)
            NSBezierPath(roundedRect: head, xRadius: 9, yRadius: 9).fill()
        }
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
            let first = layout.lineFragmentRect(forGlyphAt: glyphs.location, effectiveRange: nil)
            let last = layout.lineFragmentRect(forGlyphAt: NSMaxRange(glyphs) - 1, effectiveRange: nil)
            let y = doc.textContainerOrigin.y + first.minY
            switch part {
            case let .gallery(images, indices, side, names):
                for (j, index) in indices.enumerated() {
                    let button = TranscriptThumbnail(theme, data: images[index], index: index) { [weak doc] in
                        doc?.selectedImageNames = names
                        doc?.onImage?(images, index)
                    }
                    let frame = NSRect(x: x + (side + 3) * CGFloat(j), y: y, width: side, height: side * 4 / 3)
                    if names.indices.contains(index) {
                        let label = caption("#\(index + 1)  " + names[index])
                        label.font = theme.font(11)
                        label.textColor = .white
                        label.lineBreakMode = .byTruncatingMiddle
                        label.alignment = .center
                        label.drawsBackground = true
                        label.backgroundColor = .black.withAlphaComponent(0.56)
                        label.frame = .init(x: 4, y: 6, width: max(1, side - 8), height: 17)
                        button.addSubview(label)
                        button.toolTip = label.stringValue
                        button.setAccessibilityLabel(label.stringValue)
                    }
                    add(button, frame)
                }
            case let .code(language, source, preview, key):
                let height = last.maxY - first.minY
                plates.append(NSRect(x: x, y: y, width: width, height: height))
                let title = language == "chart" ? "图表" : language == "svg" ? "SVG" : language == "mermaid" ? "Mermaid" : language.isEmpty ? "代码" : language
                let label = caption(title)
                label.font = theme.font(12, weight: .medium)
                label.textColor = theme.palette.secondary
                label.lineBreakMode = .byTruncatingTail
                add(label, NSRect(x: x + 14, y: y + 9, width: max(0, width - 154), height: 18))
                let copy = Action(theme, "复制代码", icon: "doc.on.doc", text: "复制", size: 12)
                copy.perform = { [weak copy] in
                    board.clearContents()
                    if board.setString(source, forType: .string) {
                        copy?.image = symbol("checkmark", 13)
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.3) { [weak copy] in
                            copy?.image = symbol("doc.on.doc", 13)
                        }
                    }
                }
                add(copy, NSRect(x: x + max(0, width - 74), y: y + 4, width: min(67, width), height: 26))
                if let key {
                    let label = preview == nil ? "预览 \(title)" : "查看 \(title) 代码"
                    let toggle = Action(theme, label, text: preview == nil ? "预览" : "代码", size: 12)
                    toggle.perform = { [weak doc] in doc?.toggleSource(key) }
                    add(toggle, NSRect(x: x + max(0, width - 126), y: y + 4, width: 50, height: 26))
                }
                if let preview {
                    let picture = NSImageView(image: preview)
                    picture.setAccessibilityLabel(title)
                    picture.imageScaling = .scaleProportionallyUpOrDown
                    add(picture, NSRect(x: x + 12, y: y + 36, width: max(1, width - 24), height: max(1, height - 46)))
                }
            }
        }
    }
}
