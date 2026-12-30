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
    struct Surfaces: Equatable {
        let editor: CGRect
        let radius, rail: CGFloat
    }
    var surfaces: Surfaces? { didSet { if surfaces != oldValue { needsLayout = true } } }
    struct Pane: Equatable {
        let frame: CGRect
        let radius, opacity: CGFloat
    }
    func pane(_ view: NSView?, radius: CGFloat = GlassMetrics.railRadius, opacity: CGFloat = 1) -> Pane? {
        guard let view, !view.isHidden, !view.bounds.isEmpty, opacity > 0, view.alphaValue > 0 else { return nil }
        return .init(frame: convert(view.bounds, from: view), radius: radius, opacity: view.alphaValue * opacity)
    }
    var panels = [Pane]() { didSet { if panels != oldValue { needsLayout = true } } }
    var overlays = [Pane]() { didSet { if overlays != oldValue { needsLayout = true } } }
    private var visiblePanes: [Pane] { overlays + panels }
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
        controls?.refresh()
        redraw()
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        super.draw(dirtyRect)
        // Match scene() where the drawer shifts the right edge past the original image.
        let frame = fallbackFrame
        if frame.maxX < bounds.maxX {
            context.saveGState()
            context.translateBy(x: 2 * frame.maxX, y: 0)
            context.scaleBy(x: -1, y: 1)
            super.draw(dirtyRect)
            context.restoreGState()
        }
        // The still is visible only until Metal presents its first opaque frame.
        guard !immersive, look.usesGlass, let surfaces else { return }
        let path = CGMutablePath()
        path.addRect(CGRect(x: 0, y: 0, width: surfaces.rail, height: bounds.height))
        path.addRect(CGRect(x: 0, y: bounds.height - GlassMetrics.footer, width: bounds.width, height: GlassMetrics.footer))
        path.addRoundedRect(in: surfaces.editor, cornerWidth: surfaces.radius, cornerHeight: surfaces.radius)
        for pane in visiblePanes where pane.opacity > 0 {
            path.addRoundedRect(in: pane.frame, cornerWidth: pane.radius, cornerHeight: pane.radius)
        }
        context.saveGState()
        context.addPath(path)
        context.setFillColor(look.palette.stock.withAlphaComponent(look.isDark ? 0.72 : 0.64).cgColor)
        context.fillPath()
        context.restoreGState()
    }

    override func layout() {
        super.layout()
        needsDisplay = true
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
        data.params[3] = ArtVector(Float(clock.pulse), Float(crop.aspect),
                                   Float(current.landmark.point.x), Float(current.landmark.point.y))
        let text = immersive ? .zero : readingRect
        data.params[4] = ArtVector(Float(text.minX), Float(text.width), Float(text.maxY), current.isDark ? 1 : 0)
        data.params[5] = look.palette.stock.rgba
        data.params[6] = current.palette.prism[0].rgba
        if let sun = current.landmark.reflectionX {
            data.params[0].x = clock.sunlight
            data.params[6].w = Float(sun)
        }
        if !immersive, look.usesGlass, let surfaces {
            let box = surfaces.editor
            data.params[7] = ArtVector(Float(box.midX), Float(box.midY), Float(box.width / 2), Float(box.height / 2))
            let visible = visiblePanes
            let count = min(visible.count, ArtFrame.paneCapacity)
            data.params[8] = ArtVector(Float(surfaces.rail), Float(surfaces.radius), Float(GlassMetrics.footer), Float(1 + count))
            for (i, pane) in visible.prefix(count).enumerated() {
                let slot = ArtFrame.paneStart + 2 * i
                let rect = pane.frame
                data.params[slot] = ArtVector(Float(rect.midX), Float(rect.midY), Float(rect.width / 2), Float(rect.height / 2))
                data.params[slot + 1] = ArtVector(Float(pane.radius), Float(pane.opacity), 0, 0)
            }
        }
        return data
    }

    override func track(_ point: CGPoint?) {
        super.track(point)
        if point != nil { controls?.wake() }
    }

    override func mouseDown(with event: NSEvent) { click(at: convert(event.locationInWindow, from: nil)) }

    func click(at point: CGPoint) {
        guard look.animatesControls, bounds.contains(point), let current, let crop else { return }
        if crop.hits(current.landmark, at: point) { triggerEgg() }
        else { look.clock.tap(at: crop.artPoint(point), reveal: false) }
    }

    override func rendererDidChange() {
        if failure == nil && pendingReveal && look.animatesControls {
            triggerEgg()
        }
        pendingReveal = false
    }

    func triggerEgg() {
        if !look.hasScenery { look.restoreScene() }
        if !look.motion { look.toggleMotion() }
        guard look.animatesControls, let current, image != nil, failure == nil, look.renderer != nil else { return }
        guard source != nil else { pendingReveal = true; return }
        look.clock.tap(at: current.landmark.point, reveal: true)
    }

    private func setMode(immersive: Bool) {
        guard self.immersive != immersive else { return }
        self.immersive = immersive
        needsLayout = true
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
        (closing.contentViewController?.view as? ScenePicker)?.cancel()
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
              event.modifierFlags.isDisjoint(with: [.control, .option, .shift]), picker?.isShown != true,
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
