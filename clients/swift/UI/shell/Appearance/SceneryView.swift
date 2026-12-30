import AppKit

struct SceneCrop {
    let size: CGSize
    let aspect: CGFloat
    let area: CGRect

    init(size: CGSize, art: CGSize, scene: Landscape, right: CGFloat?) {
        self.size = size
        aspect = art.width / max(art.height, 1)
        let ratio = max(size.width, 1) / max(size.height, 1)
        let sx = min(1, ratio / aspect), sy = min(1, aspect / ratio)
        let landmark = scene.landmark.point.x
        var x = max((1 - sx) / 2, min(1 - sx, landmark - 0.84 * sx))
        if let right, right > 0, right < size.width {
            x = max(x, landmark - sx * (right / size.width - 0.091))
        }
        let y = min(1 - sy, max(0, min((1 - sy) * 0.46, scene.landmark.point.y - sy * 0.08)))
        area = CGRect(x: x, y: y, width: sx, height: sy)
    }

    var vector: ArtVector {
        ArtVector(Float(area.width), Float(area.height), Float(area.minX), Float(area.minY))
    }

    func artPoint(_ view: CGPoint) -> CGPoint {
        CGPoint(x: view.x / size.width * area.width + area.minX,
                y: view.y / size.height * area.height + area.minY)
    }

    func viewPoint(_ art: CGPoint) -> CGPoint {
        CGPoint(x: (art.x - area.minX) * size.width / area.width,
                y: (art.y - area.minY) * size.height / area.height)
    }

    func hits(_ landmark: Landmark, at point: CGPoint) -> Bool {
        let p = artPoint(point)
        return hypot((p.x - landmark.point.x) * aspect, p.y - landmark.point.y) < landmark.radius
    }
}

@MainActor
class SceneryView: ArtView, NSPopoverDelegate {
    var onImmersiveChange: ((Bool) -> Void)?
    weak var pickerAnchor: NSView?
    // Workspace updates the crop and the reading mask separately. ArtView.layout
    // submits one frame with the final geometry, including when motion is paused.
    var readingRect: NSRect = .zero { didSet { if readingRect != oldValue { needsLayout = true } } }
    var workspaceRight: CGFloat? { didSet { if workspaceRight != oldValue { needsLayout = true } } }
    private var current: Landscape?
    private var previousCrop = ArtVector.zero
    private var fade: TimeInterval = 1
    private var pendingReveal = false
    private var picker: NSPopover?
    private var controls: ImmersiveControls?
    private(set) var immersive = false

    override init(_ look: DesktopAppearance) {
        super.init(look)
        appearanceChanged()
    }
    required init?(coder: NSCoder) { nil }

    var crop: SceneCrop? {
        guard let current, let image, !bounds.isEmpty else { return nil }
        return SceneCrop(size: bounds.size, art: image.size, scene: current,
                         right: immersive ? nil : workspaceRight)
    }

    override var keepsBackdrop: Bool { true }

    override var fallbackFrame: NSRect {
        guard let crop else { return bounds }
        return NSRect(origin: crop.viewPoint(.zero),
                      size: CGSize(width: bounds.width / crop.area.width, height: bounds.height / crop.area.height))
    }

    override func appearanceChanged() {
        layer?.backgroundColor = look.palette.stock.cgColor
        if current?.id != look.sceneID {
            let previous = crop?.vector
            prior = look.animatesControls && previous != nil && look.hasScenery ? source : nil
            previousCrop = previous ?? .zero
            fade = prior == nil ? 1 : 0
            look.clock.reset()
            pendingReveal = false
            current = look.currentScene
            if immersive && !look.hasScenery { setMode(immersive: false) }
            if let current, let art = NSImage(contentsOf: look.directory.appendingPathComponent("\(current.id).webp")) {
                install(current.landmark.shader, image: art)
                setAccessibilityLabel(current.label)
            } else {
                install(nil)
                setAccessibilityLabel("无背景")
            }
        }
        if !look.animatesControls { fade = 1; prior = nil }
        controls?.refresh()
        redraw()
    }

    override func layout() {
        super.layout()
        controls?.setFrameOrigin(NSPoint(x: (bounds.width - (controls?.frame.width ?? 0)) / 2,
                                         y: bounds.height - 64))
    }

    override func frameData() -> ArtFrame { frameData(revealingEgg: true) }

    func frameData(revealingEgg: Bool) -> ArtFrame {
        var data = ArtFrame()
        guard let current, let crop else { return data }
        let clock = look.clock
        let egg = revealingEgg ? clock.egg : ArtClock.inactive
        data.params[0] = ArtVector(0, Float(clock.time), hover, Float(egg))
        data.params[1] = crop.vector
        data.params[2] = ArtVector(Float(pointer.x), Float(pointer.y), Float(clock.impact.x), Float(clock.impact.y))
        data.params[3] = ArtVector(Float(clock.pulse), Float(crop.aspect), Float(fade), 0)
        let text = immersive ? .zero : readingRect
        data.params[4] = ArtVector(Float(text.minX), Float(text.width), Float(text.maxY), current.isDark ? 1 : 0)
        data.params[5] = look.palette.stock.rgba
        data.params[6] = previousCrop
        return data
    }

    override func advance(_ dt: TimeInterval) {
        if prior != nil {
            fade += dt
            if fade >= 0.32 { prior = nil }
        }
        super.advance(dt)
    }

    override func track(_ point: CGPoint?) {
        super.track(point)
        if point != nil { controls?.wake() }
    }

    override func mouseDown(with event: NSEvent) { click(at: convert(event.locationInWindow, from: nil)) }

    func click(at point: CGPoint) {
        guard look.motion, bounds.contains(point), let current, let crop else { return }
        if crop.hits(current.landmark, at: point) { triggerEgg() }
        else { look.clock.tap(at: crop.artPoint(point), reveal: false) }
    }

    override func rendererDidChange() {
        if failure == nil && pendingReveal && look.motion {
            triggerEgg()
        }
        pendingReveal = false
    }

    func triggerEgg() {
        if !look.hasScenery { look.restoreScene() }
        if !look.motion { look.toggleMotion() }
        guard let current, image != nil, failure == nil, look.renderer != nil else { return }
        guard source != nil else { pendingReveal = true; return }
        look.clock.tap(at: current.landmark.point, reveal: true)
    }

    private func setMode(immersive: Bool) {
        guard self.immersive != immersive else { return }
        self.immersive = immersive
        if immersive {
            let bar = ImmersiveControls(self)
            addSubview(bar)
            controls = bar
            needsLayout = true
        } else {
            controls?.removeFromSuperview()
            controls = nil
        }
        onImmersiveChange?(immersive)
        redraw()
    }

    func toggleImmersive() {
        if !look.hasScenery { look.restoreScene() }
        setMode(immersive: !immersive)
    }

    @discardableResult
    func revealWorkspace() -> Bool {
        guard pendingReveal || immersive else { return false }
        pendingReveal = false
        setMode(immersive: false)
        return true
    }

    func cycle(_ step: Int) {
        let choices = look.scenes
        let index = choices.firstIndex { $0.id == look.sceneID } ?? (step < 0 ? 0 : -1)
        look.select(choices[(index + step + choices.count) % choices.count].id)
    }

    func popoverWillClose(_ notification: Notification) {
        guard let closing = notification.object as? NSPopover, closing === picker else { return }
        picker = nil
    }

    func showPicker(from anchor: NSView) {
        if let picker, picker.isShown { picker.close(); return }
        let content = ScenePicker(look, includePlain: !immersive)
        let popover = NSPopover()
        let controller = NSViewController()
        controller.view = content
        popover.contentViewController = controller
        popover.contentSize = content.frame.size
        popover.delegate = self
        popover.behavior = .transient
        popover.animates = look.animatesControls
        popover.appearance = NSAppearance(named: look.isDark ? .darkAqua : .aqua)
        content.onDismiss = { [weak popover] in popover?.close() }
        picker = popover
        let below = anchor.isFlipped != immersive
        popover.show(relativeTo: anchor.bounds, of: anchor, preferredEdge: below ? .maxY : .minY)
        content.window?.makeFirstResponder(content)
    }

    @discardableResult
    func handleKey(_ event: NSEvent) -> Bool {
        guard event.type == .keyDown, !event.isARepeat, !event.modifierFlags.contains(.command),
              event.modifierFlags.isDisjoint(with: [.control, .option]), picker?.isShown != true,
              window?.attachedSheet == nil else { return false }
        if let text = window?.firstResponder as? NSTextView, text.isEditable || text.hasMarkedText() { return false }
        controls?.wake()
        switch event.keyCode {
        case 53: return revealWorkspace()
        case 123: cycle(-1)
        case 124: cycle(1)
        default:
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "f": toggleImmersive()
            case "e": triggerEgg()
            case " ": look.toggleMotion()
            case "g":
                guard let anchor = controls?.choice ?? pickerAnchor, anchor.window != nil else { return false }
                showPicker(from: anchor)
            default:
                guard let n = Int(event.charactersIgnoringModifiers ?? ""), (1...look.scenes.count).contains(n)
                else { return false }
                look.select(look.scenes[n - 1].id)
            }
        }
        return true
    }
}
