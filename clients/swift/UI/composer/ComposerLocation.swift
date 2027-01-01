import AppKit

/// The three values form a single breadcrumb. The project label still owns
/// the native project-picker button when the running service supports it.
final class ComposerLocation: Plane {
    let project = ActionLabel()
    let branch = ActionLabel()
    private let machine = ActionLabel()
    private let rules = [CALayer(), CALayer()]

    init(directory: URL, branch name: String, look: DesktopAppearance) {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 14
        layer?.cornerCurve = .continuous
        machine.set("本机", image: NianGaoIcon.desktop.image(look, size: 16))
        project.set(directory.lastPathComponent, image: NianGaoIcon.folder.image(look, size: 16))
        project.toolTip = directory.path
        branch.set(name, image: NianGaoIcon.branch.image(look, size: 16))
        branch.toolTip = name
        install(machine, project, branch)
        for rule in rules { layer?.addSublayer(rule) }
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel("工作位置")
        apply(look)
    }

    required init?(coder: NSCoder) { nil }

    func apply(_ look: DesktopAppearance) {
        let p = look.palette
        for label in [machine, project, branch] { label.apply(look, role: .label) }
        layer?.backgroundColor = p.panel.cgColor
        layer?.borderColor = p.ink.cgColor
        layer?.borderWidth = p.highContrast ? 1 : 0
        for rule in rules { rule.backgroundColor = (p.highContrast ? p.ink : p.border).cgColor }
        needsLayout = true
    }

    func position(in width: CGFloat) {
        let ideal = 30 + machine.idealWidth + project.idealWidth + branch.idealWidth
        let length = max(0, min(width - 12, ideal))
        place((width - length) / 2, 0, length, 28)
    }

    override func layout() {
        super.layout()
        // Reserve the icons before dividing the remaining width. A short
        // branch can give its unused space back to a long project and vice versa.
        let lead = machine.idealWidth
        let available = max(0, bounds.width - 30 - lead)
        let left = min(project.idealWidth, max(floor(available * 0.52), available - branch.idealWidth))
        machine.place(11, 0, lead, 28)
        project.place(machine.frame.maxX + 8, 0, left, 28)
        branch.place(project.frame.maxX + 8, 0, available - left, 28)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for (rule, view) in zip(rules, [project, branch]) {
            rule.frame = NSRect(x: view.frame.minX - 8, y: 8, width: 1, height: 12)
        }
        CATransaction.commit()
    }
}

final class ActionLabel: Plane {
    private let glyph = NSImageView()
    private let label = caption()
    var value: String {
        get { label.stringValue }
        set { label.stringValue = newValue }
    }
    var idealWidth: CGFloat { ceil(label.intrinsicContentSize.width) + 30 }

    func set(_ title: String, symbol name: String) {
        set(title, image: symbol(name, 13, weight: .medium))
    }

    func set(_ title: String, image: NSImage?) {
        glyph.image = image
        label.lineBreakMode = .byTruncatingMiddle
        label.stringValue = title
        install(glyph, label)
    }

    func apply(_ theme: DesktopAppearance, role: DesktopTextRole = .label, attention: Bool = false) {
        label.font = theme.font(role)
        label.textColor = attention || NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
            ? theme.palette.ink : theme.palette.secondary
        glyph.contentTintColor = attention ? theme.palette.accent : label.textColor
    }

    override func layout() {
        super.layout()
        glyph.place(0, 6, 16, 16)
        label.placeLine(x: 22, centerY: bounds.midY, width: bounds.width - 22)
    }
}
