import AppKit

class TitleStrip: Plane {
    override var mouseDownCanMoveWindow: Bool { true }

    static func lightsEdge(in window: NSWindow) -> CGFloat {
        [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton]
            .compactMap { window.standardWindowButton($0) }
            .filter { !$0.isHidden }
            .map { $0.convert($0.bounds, to: nil).maxX }.max() ?? 0
    }
}

/// The title and reserved gap for the live portrait use the same center as the conversation.
final class ConversationHeading: TitleStrip {
    private let look: DesktopAppearance
    private let workspace: String
    let openSide, activity, find, theme: Action
    let breadcrumb = caption()
    private var page = "新建会话"
    private var compact = false

    init(_ look: DesktopAppearance, workspace: String) {
        self.look = look
        self.workspace = workspace
        openSide = Action(look, "展开侧边栏")
        activity = Action(look, "动态", text: "动态", style: .subtle)
        find = Action(look, "搜索会话 ⌘K")
        theme = Action(look, "切换明暗主题")
        super.init(frame: .zero)
        install(openSide, find, breadcrumb, activity, theme)
        breadcrumb.lineBreakMode = .byTruncatingMiddle
        breadcrumb.font = look.font(.label)
        openSide.image = NianGaoIcon.columns.image(look, size: 20)
        activity.image = NianGaoIcon.activity.image(look, size: 18)
        find.image = NianGaoIcon.fieldSearch.image(look, size: 18)
        for action in [openSide, find, theme, activity] { action.radius = 18 }
        theme.perform = { [weak look] in look?.toggleTheme() }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        theme.setAccessibilityValue(look.isDark ? "深色" : "浅色")
        theme.image = (look.isDark ? NianGaoIcon.sun : .moon).image(look, size: 18)
        for action in [openSide, find, theme, activity] { action.needsDisplay = true }
        updateTitle()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        window?.title = "catboy · " + page
    }

    func updatePage(_ selected: String?, titles: [String: String]) {
        page = selected.map { titles[$0] ?? "会话 · " + String($0.prefix(8)) } ?? "新建会话"
        window?.title = "catboy · " + page
        updateTitle()
    }

    private func updateTitle() {
        let p = look.palette
        let title = NSMutableAttributedString()
        if !compact {
            title.append(NSAttributedString(string: workspace, attributes: [.foregroundColor: p.secondary]))
            title.append(NSAttributedString(string: "   /   ", attributes: [.foregroundColor: p.faint]))
        }
        title.append(NSAttributedString(string: page, attributes: [.foregroundColor: p.ink]))
        let style = NSMutableParagraphStyle()
        style.lineBreakMode = .byTruncatingMiddle
        title.addAttributes([.font: look.font(.label), .paragraphStyle: style],
                             range: NSRange(location: 0, length: title.length))
        breadcrumb.attributedStringValue = title
        breadcrumb.toolTip = workspace + " / " + page
        breadcrumb.setAccessibilityLabel(breadcrumb.toolTip)
    }

    func position(area: CGRect, leading: CGFloat, narrow: Bool, reserved: CGFloat) {
        frame = area
        let short = area.height < 48
        let small = short || area.width < 600
        if compact != (small || narrow) {
            compact = small || narrow
            updateTitle()
        }
        let inset: CGFloat = short ? 6 : 12
        let size: CGFloat = short ? 32 : 36
        let top = (area.height - size) / 2
        let start = max(inset, leading)
        openSide.isHidden = !narrow
        find.isHidden = !narrow
        openSide.place(start, top, size, size)
        find.place(openSide.frame.maxX + 2, top, size, size)
        theme.place(area.width - inset - size, top, size, size)
        if activity.title.isEmpty != small { activity.title = small ? "" : "动态" }
        let buttonWidth: CGFloat = small ? size : 78
        activity.place(theme.frame.minX - 6 - buttonWidth, top, buttonWidth, size)
        let x = narrow ? find.frame.maxX + 8 : start + 6
        let end = min(activity.frame.minX - 12, reserved > 0 ? area.width / 2 - reserved / 2 - 10 : .infinity)
        breadcrumb.isHidden = end - x < 46
        breadcrumb.placeLine(x: x, centerY: area.height / 2, width: min(end - x, breadcrumb.intrinsicContentSize.width + 4))
    }
}

final class PortraitName: Action {
    var waiting = false {
        didSet {
            guard waiting != oldValue else { return }
            identify(waiting ? "年糕，需要批准，查看资料" : "年糕，查看资料")
            needsDisplay = true
        }
    }

    init(_ look: DesktopAppearance) {
        super.init(look, "年糕，查看资料")
        radius = 16
    }

    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }

    override func drawFace(_ dirtyRect: NSRect) {
        let p = theme.palette
        p.control.setFill()
        NSBezierPath(roundedRect: bounds, xRadius: radius, yRadius: radius).fill()
        super.drawFace(dirtyRect)
        func center(_ text: String, y: CGFloat, font: NSFont, color: NSColor) {
            let label = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: color])
            let size = label.size()
            label.draw(at: CGPoint(x: ((bounds.width - size.width) / 2).rounded(), y: (y - size.height / 2).rounded()))
        }
        center("年糕", y: waiting ? bounds.midY - 7 : bounds.midY, font: theme.font(.labelStrong), color: p.ink)
        if waiting {
            center("需要批准", y: bounds.midY + 8, font: theme.font(.captionStrong), color: p.statusBlue)
        }
    }
}
