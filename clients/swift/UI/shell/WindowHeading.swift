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
    let openSide, stop, more: HeaderAction
    private let location: ComposerLocation
    private let wash = CAGradientLayer()
    private var page = "新建会话"

    init(_ look: DesktopAppearance, location: ComposerLocation) {
        self.location = location
        self.look = look
        openSide = HeaderAction(look, "切换会话栏")
        stop = HeaderAction(look, "停止本轮回复", text: "停止")
        more = HeaderAction(look, "更多选项")
        super.init(frame: .zero)
        wantsLayer = true
        if #available(macOS 14, *) { clipsToBounds = false }
        layer?.masksToBounds = false
        wash.startPoint = CGPoint(x: 0.5, y: 0)
        wash.endPoint = CGPoint(x: 0.5, y: 1)
        wash.locations = [0, 0.53, 1]
        layer?.addSublayer(wash)
        install(openSide, location, stop, more)
        openSide.image = NianGaoIcon.columns.image(look, size: 18)
        stop.image = NianGaoIcon.stop.image(look, size: 14)
        more.image = NianGaoIcon.more.image(look, size: 18)
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        let base = look.palette.stock
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        wash.colors = [base.cgColor, base.withAlphaComponent(0.86).cgColor, base.withAlphaComponent(0).cgColor]
        CATransaction.commit()
        for action in [openSide, stop, more] { action.needsDisplay = true; action.needsLayout = true }
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        window?.title = "catboy · " + page
    }

    func updatePage(_ selected: String?, titles: [String: String]) {
        page = selected.map { titles[$0] ?? "会话" } ?? "新建会话"
        window?.title = "catboy · " + page
    }

    func position(area: CGRect, leading: CGFloat, reserved: CGFloat, running: Bool, washHeight: CGFloat) {
        frame = area
        let short = area.height < 48
        let inset: CGFloat = short ? 6 : 12
        let size: CGFloat = short ? 32 : 36
        let center = (area.height - size) / 2
        openSide.place(max(inset, leading), center, size, size)
        more.place(area.width - inset - size, center, size, size)
        let stopWidth: CGFloat = short ? size : 76
        let stopX = more.frame.minX - 8 - stopWidth
        stop.isHidden = !running || stopX < (area.width + reserved) / 2 + 8
        if stop.title.isEmpty != short { stop.title = short ? "" : "停止" }
        stop.place(stopX, center, stopWidth, size)
        if !location.isHidden {
            location.position(x: openSide.frame.maxX + 4, end: more.frame.minX - 6, toolbar: area.size)
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        wash.frame = CGRect(x: 0, y: 0, width: area.width, height: washHeight)
        CATransaction.commit()
    }
}

/// A broad, low-contrast shadow for the toolbar, a shorter one for the
/// name under the portrait. Paths stay independent of changing glyphs.
class HeaderAction: Action {
    private let isName: Bool
    override var isFlipped: Bool { true }

    init(_ look: DesktopAppearance, _ label: String, text: String = "", isName: Bool = false) {
        self.isName = isName
        super.init(look, label, text: text, role: .bodyStrong)
        wantsLayer = true
        if #available(macOS 14, *) { clipsToBounds = false }
        layer?.masksToBounds = false
        radius = 18
    }

    required init?(coder: NSCoder) { nil }

    override func colors(_ p: Palette) -> (ink: NSColor, fill: NSColor) {
        (isEnabled ? p.ink : p.muted, isName ? p.profile : p.composer)
    }

    override func layout() {
        super.layout()
        let p = theme.palette
        let curve = min(bounds.height / 2, isName ? 18 : bounds.width / 2)
        if radius != curve { radius = curve }
        let shadow = isName ? DesktopShadow(radius: 6, offset: 2, opacity: p.dark ? 0.20 : 0.115)
                            : DesktopShadow(radius: 23, offset: 9, opacity: p.dark ? 0.20 : 0.12)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shadow.apply(to: layer, palette: p)
        layer?.shadowPath = CGPath(roundedRect: bounds, cornerWidth: radius, cornerHeight: radius, transform: nil)
        CATransaction.commit()
    }
}

/// The animated portrait must clip its frames. The shadow belongs to a
/// non-interactive sibling so it never clips or re-rasterizes the animation.
final class PortraitShadow: Plane {
    private var fill: NSColor = .white

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        passesClicks = true
        setAccessibilityElement(false)
        if #available(macOS 14, *) { clipsToBounds = false }
        layer?.masksToBounds = false
    }

    required init?(coder: NSCoder) { nil }

    func apply(_ palette: Palette) {
        fill = palette.dark ? .black : palette.profile
        needsDisplay = true
        DesktopShadow(radius: 25, offset: 4, opacity: palette.dark ? 0.20 : 0.18).apply(to: layer, palette: palette)
    }

    override func draw(_ dirtyRect: NSRect) {
        // An empty backing store drops the shadow in AppKit's offscreen pass.
        // Paint the silhouette once, independently of the live portrait frames.
        fill.setFill()
        NSBezierPath(ovalIn: bounds).fill()
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer?.shadowPath = CGPath(ellipseIn: bounds, transform: nil)
        CATransaction.commit()
    }
}

final class PortraitName: HeaderAction {
    let broadcast: PortraitBroadcast
    var waiting: Bool { broadcast.stage?.tone == .waiting }
    private let nameplateMargin: CGFloat = 11
    var nameWidth: CGFloat {
        guard hasStage else { return 54 }
        return min(238, max(76, broadcast.desiredWidth + 2 * nameplateMargin))
    }
    var hasStage: Bool { broadcast.stage != nil }

    init(_ look: DesktopAppearance) {
        broadcast = PortraitBroadcast(look)
        super.init(look, "年糕，查看资料", isName: true)
        install(broadcast)
    }

    required init?(coder: NSCoder) { nil }

    func update(_ stage: PortraitStage?, motion: Bool) {
        let changed = broadcast.stage?.text != stage?.text
        broadcast.set(stage, motion: motion)
        if changed {
            identify(stage.map { "年糕，" + $0.text + "，查看资料" } ?? "年糕，查看资料")
            needsLayout = true
            needsDisplay = true
        }
    }

    override func layout() {
        super.layout()
        let usable = max(0, bounds.width - 2 * nameplateMargin)
        let width = min(usable, broadcast.desiredWidth)
        broadcast.place(bounds.midX - width / 2, bounds.height - 23, width, 17)
    }

    override func drawFace(_ dirtyRect: NSRect) {
        super.drawFace(dirtyRect)
        let label = NSAttributedString(string: "年糕", attributes: [
            .font: theme.font(.labelStrong), .foregroundColor: theme.palette.ink
        ])
        let size = label.size()
        let center = hasStage ? 14 : bounds.midY
        label.draw(at: CGPoint(x: ((bounds.width - size.width) / 2).rounded(),
                              y: (center - size.height / 2).rounded()))
    }
}
