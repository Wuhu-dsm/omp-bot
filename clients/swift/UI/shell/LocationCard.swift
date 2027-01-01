import AppKit

/// A nonmodal, read-only copy of the welcome title's full values. It sits
/// above the workspace content and below any sidebar scrim or active sheet.
final class LocationCard: Plane {
    private let background: DesktopHost
    private let ambient = CALayer(), contact = CALayer()
    private let scroll = NSScrollView()
    private let document = Plane()
    private let heading = caption("工作位置")
    private let rows: [(icon: NSImageView, key: NSTextField, value: NSTextField)]

    init(_ look: DesktopAppearance, device: String, project: String, branch: String) {
        background = DesktopHost(look, role: .menu, radius: 22)
        let entries: [(NianGaoIcon, String, String)] = [
            (.desktop, "设备", device), (.folder, "项目", project), (.branch, "分支", branch)
        ]
        rows = entries.map { glyph, key, value in
            let icon = NSImageView(image: glyph.image(look, size: 17))
            icon.setAccessibilityElement(false)
            let field = NSTextField(wrappingLabelWithString: value)
            field.isSelectable = true
            field.lineBreakMode = .byCharWrapping
            field.alignment = .right
            field.font = look.font(.label)
            let label = caption(key)
            label.font = look.font(.label)
            return (icon, label, field)
        }
        super.init(frame: .zero)
        wantsLayer = true
        for shadow in [ambient, contact] {
            shadow.zPosition = -1
            layer?.addSublayer(shadow)
        }
        install(background, scroll)
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.documentView = document
        heading.font = look.font(.title, size: 15)
        document.install(heading)
        for row in rows { document.install(row.icon, row.key, row.value) }
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel(heading.stringValue)
        apply(look)
    }

    required init?(coder: NSCoder) { nil }

    func apply(_ look: DesktopAppearance) {
        let p = look.palette
        background.apply(look)
        DesktopShadow.menuSoft.apply(to: ambient, palette: p)
        DesktopShadow.menuContact.apply(to: contact, palette: p)
        heading.textColor = p.ink
        for row in rows {
            row.key.textColor = p.secondary
            row.icon.contentTintColor = p.secondary
            row.value.textColor = p.ink
        }
    }

    func position(below anchor: NSView) {
        guard let parent = superview else { return }
        let key = anchor.convert(anchor.bounds, to: parent)
        let width = min(298, parent.bounds.width - 74)
        let x = min(key.minX, parent.bounds.width - width - 12)
        let y = key.maxY + 7
        let column = width - 36
        let textX: CGFloat = 17 + 7 + ceil(rows.map { $0.key.intrinsicContentSize.width }.max() ?? 0) + 18
        let room = NSRect(x: 0, y: 0, width: column - textX, height: .greatestFiniteMagnitude)
        heading.placeLine(x: 0, centerY: 11, width: column)
        var top: CGFloat = 22 + 12
        for row in rows {
            row.icon.place(0, top + 1, 17, 17)
            row.key.placeLine(x: 24, centerY: top + 10, width: textX - 24 - 18)
            let height = ceil(row.value.cell?.cellSize(forBounds: room).height ?? 20)
            row.value.place(textX, top + max(0, (20 - height) / 2), room.width, height)
            top += max(20, height) + 11
        }
        let content = top - 11
        let height = min(content + 33, parent.bounds.height - 90)
        place(x, y, width, height)
        background.frame = bounds
        document.place(0, 0, column, content)
        scroll.place(18, 16, column, height - 33)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let shape = CGPath(roundedRect: bounds, cornerWidth: background.radius, cornerHeight: background.radius,
                           transform: nil)
        for shadow in [ambient, contact] {
            shadow.frame = bounds
            shadow.shadowPath = shape
        }
        CATransaction.commit()
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        isAccessibilityHidden() ? nil : super.hitTest(point)
    }

    func reveal(_ progress: CGFloat) {
        guard let layer else { return }
        let shift = 1 - progress
        let scale = 1 - 0.026 * shift
        var transform = CATransform3DMakeScale(scale, scale, 1)
        transform.m41 = (26 - layer.anchorPoint.x * bounds.width) * (1 - scale)
        transform.m42 = -5 * shift - layer.anchorPoint.y * bounds.height * (1 - scale)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.transform = transform
        alphaValue = progress
        CATransaction.commit()
    }
}
