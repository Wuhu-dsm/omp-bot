import AppKit

@MainActor
final class CatboyView: ArtView {
    var onTripleClick: (() -> Void)?
    private var lastTap: TimeInterval = -.infinity
    private var count = 0
    private var sceneID: String?

    override var intrinsicContentSize: NSSize { NSSize(width: 270, height: 160) }

    override init(_ look: DesktopAppearance) {
        super.init(look)
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel("Catboy")
        setAccessibilityHelp("连续轻点三次，播放风景彩蛋")
        appearanceChanged()
    }
    required init?(coder: NSCoder) { nil }

    override func appearanceChanged() {
        if sceneID != look.sceneID {
            sceneID = look.sceneID
            count = 0
        }
        install(.catboy, image: look.cat)
    }

    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
    override func mouseDown(with event: NSEvent) { tap(at: event.timestamp) }
    override func accessibilityPerformPress() -> Bool { tap(at: ProcessInfo.processInfo.systemUptime); return true }

    func tap(at instant: TimeInterval) {
        if !look.motion { look.toggleMotion() }
        look.clock.pet()
        count = instant - lastTap < 0.88 ? count + 1 : 1
        lastTap = instant
        if count == 3 {
            count = 0
            onTripleClick?()
        }
    }
}

@MainActor
final class GlassRimView: ArtView {
    var outer = true { didSet { if outer != oldValue { redraw() } } }
    var focused = false {
        didSet {
            if !look.animatesControls { focus = focused ? 1 : 0 }
            redraw()
        }
    }
    private var focus: Float = 0
    private var reflection = ArtVector.zero

    func align(in box: CGRect, crop: SceneCrop?) {
        var next = ArtVector.zero
        if let crop, let light = look.currentScene?.landmark, look.isDark {
            let start = crop.artPoint(box.origin)
            let end = crop.artPoint(CGPoint(x: box.maxX, y: box.maxY))
            next = ArtVector(Float(start.x), Float(end.x - start.x), Float(light.reflectionX ?? light.point.x), 1)
        }
        if reflection != next { reflection = next; needsLayout = true }
    }
    override var tracking: Bool { super.tracking || abs(focus - (focused ? 1 : 0)) > 0.001 }

    override init(_ look: DesktopAppearance) {
        super.init(look)
        setAccessibilityElement(false)
        appearanceChanged()
    }
    required init?(coder: NSCoder) { nil }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func appearanceChanged() {
        isHidden = !look.usesGlass
        if !look.animatesControls { focus = focused ? 1 : 0 }
        install(isHidden ? nil : .glass)
    }

    override func advance(_ dt: TimeInterval) {
        focus += ((focused ? 1 : 0) - focus) * Float(1 - exp(-14 * dt))
        super.advance(dt)
    }

    override func frameData() -> ArtFrame {
        var data = super.frameData()
        data.params[5].x = focus
        data.params[5].y = outer ? 1 : 0
        data.params[6] = reflection
        data.params[7] = ArtVector(1, 1, 0, 0)
        return data
    }
}
