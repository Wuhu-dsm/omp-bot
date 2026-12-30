import AppKit
import Metal
import QuartzCore

@MainActor
final class ArtClock {
    static let inactive: TimeInterval = 100
    private let views = NSHashTable<ArtView>.weakObjects()
    private let frames = WindowFrameClock()
    private var previous: TimeInterval?
    private var nextFrame: TimeInterval = 0
    private(set) var time: TimeInterval = 0
    private(set) var egg = ArtClock.inactive
    private(set) var pat = ArtClock.inactive
    private(set) var pulse = ArtClock.inactive
    private(set) var impact = CGPoint.zero
    var motion = true

    // One slow change in the sunlight across the water, controls and welcome artwork.
    var sunlight: Float {
        Float(0.64 + 0.24 * sin(time * 1.32) + 0.12 * sin(time * 2.05 + 0.3))
    }

    func attach(_ view: ArtView) { views.add(view) }

    func reset() {
        egg = Self.inactive
        pulse = Self.inactive
        pat = Self.inactive
        impact = .zero
    }

    func tap(at point: CGPoint, reveal: Bool) {
        impact = point
        pulse = 0
        if reveal { egg = 0 }
        nextFrame = 0
    }

    func pet() { pat = 0; nextFrame = 0 }

    func appearanceChanged() {
        views.allObjects.forEach { $0.appearanceChanged() }
        updateRunState()
    }

    func updateRunState() {
        guard motion, let window = views.allObjects.first(where: { $0.canAnimate })?.window else {
            frames.stop()
            nextFrame = 0
            advance(to: CACurrentMediaTime(), focused: false)
            return
        }
        frames.start(in: window) { [weak self] now, interval in
            self?.step(now, interval: interval)
        }
    }

    private func step(_ now: TimeInterval, interval: TimeInterval) {
        let visible = views.allObjects.filter { $0.canAnimate }
        guard !visible.isEmpty else { updateRunState(); return }
        let active = egg < 7.4 || pulse < 2.8 || pat < 1.5 || visible.contains { $0.tracking }
        // Follow every refresh during interaction. Round ambient frames to the nearest refresh.
        if !active && now + interval * 0.5 < nextFrame { return }
        nextFrame = active ? 0 : now + 1.0 / 30
        advance(to: now, focused: true)
    }

    func advance(to now: TimeInterval, focused: Bool) {
        guard motion, focused else { previous = nil; return }
        let dt = min(0.1, max(0, now - (previous ?? now)))
        previous = now
        time += dt
        egg += dt
        pulse += dt
        pat += dt
        for view in views.allObjects where view.window == nil || view.canAnimate { view.advance(dt) }
    }
}

@MainActor
class ArtView: NSView {
    let look: DesktopAppearance
    private let canvas = CAMetalLayer()
    private static let windowEvents = [NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification,
                                      NSWindow.didChangeOcclusionStateNotification, NSWindow.didDeminiaturizeNotification]
    private var program: MTLRenderPipelineState?
    private var pending: Task<Void, Never>?
    private var area: NSTrackingArea?
    private var target = CGPoint(x: 0.5, y: 0.5)
    private var inside = false
    private(set) var pointer = CGPoint(x: 0.5, y: 0.5)
    private(set) var hover: Float = 0
    private(set) var image: NSImage?
    private(set) var source: MTLTexture?
    private(set) var shader: ArtShader?
    private(set) var failure: Error?

    init(_ look: DesktopAppearance) {
        self.look = look
        super.init(frame: .zero)
        wantsLayer = true
        canvas.device = look.renderer?.device
        canvas.pixelFormat = .bgra8Unorm
        canvas.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
        canvas.isOpaque = false
        canvas.isHidden = true
        canvas.allowsNextDrawableTimeout = true
        layer?.addSublayer(canvas)
        look.clock.attach(self)
    }

    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }
    var tracking: Bool {
        abs(hover - (inside ? 1 : 0)) > 0.001
            || abs(pointer.x - target.x) > 0.0002 || abs(pointer.y - target.y) > 0.0002
    }
    var canAnimate: Bool {
        guard let window, !isHiddenOrHasHiddenAncestor, !bounds.isEmpty, shader != nil, program != nil
        else { return false }
        return window.isKeyWindow && !window.isMiniaturized && window.occlusionState.contains(.visible)
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        let center = NotificationCenter.default
        for event in ArtView.windowEvents {
            center.removeObserver(self, name: event, object: nil)
            if let window {
                center.addObserver(self, selector: #selector(windowChanged), name: event, object: window)
            }
        }
        windowChanged()
    }

    @objc private func windowChanged() {
        if window?.isKeyWindow != true { track(nil) }
        look.clock.updateRunState()
        if window?.isKeyWindow == true { redraw() }
    }

    override func viewDidHide() { super.viewDidHide(); look.clock.updateRunState() }
    override func viewDidUnhide() { super.viewDidUnhide(); windowChanged() }
    override func viewDidChangeBackingProperties() { super.viewDidChangeBackingProperties(); needsLayout = true }

    override func layout() {
        super.layout()
        guard !bounds.isEmpty else { return }
        let scale = min(window?.backingScaleFactor ?? 1, 2, sqrt(4_300_000 / (bounds.width * bounds.height)))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        canvas.frame = bounds
        canvas.contentsScale = scale
        canvas.drawableSize = CGSize(width: (bounds.width * scale).rounded(), height: (bounds.height * scale).rounded())
        CATransaction.commit()
        look.clock.updateRunState()
        redraw()
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let area { removeTrackingArea(area) }
        let replacement = NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited,
            .activeInKeyWindow, .inVisibleRect], owner: self, userInfo: nil)
        area = replacement
        addTrackingArea(replacement)
    }

    override func mouseMoved(with event: NSEvent) { track(convert(event.locationInWindow, from: nil)) }
    override func mouseEntered(with event: NSEvent) { mouseMoved(with: event) }
    override func mouseExited(with event: NSEvent) { track(nil) }

    func track(_ point: CGPoint?) {
        inside = point != nil
        if let point, !bounds.isEmpty {
            target = CGPoint(x: point.x / bounds.width, y: point.y / bounds.height)
        }
    }

    func appearanceChanged() { redraw() }

    func advance(_ dt: TimeInterval) {
        let k = 1 - exp(-14 * dt)
        pointer.x += (target.x - pointer.x) * k
        pointer.y += (target.y - pointer.y) * k
        hover += ((inside ? 1 : 0) - hover) * Float(k)
        redraw()
    }

    func install(_ next: ArtShader?, image: NSImage? = nil) {
        if next == shader, self.image === image { redraw(); return }
        pending?.cancel()
        program = nil
        failure = nil
        source = nil
        shader = next
        self.image = image
        canvas.isHidden = true
        needsDisplay = true
        guard let next, let renderer = look.renderer else { look.clock.updateRunState(); return }
        pending = Task { [weak self] in
            do {
                let pipeline = try await renderer.pipeline(next)
                guard !Task.isCancelled, let self else { return }
                self.source = try image.map { try renderer.texture($0, backdrop: self.keepsBackdrop) }
                self.program = pipeline
                self.rendererDidChange()
                self.redraw()
                self.look.clock.updateRunState()
            } catch {
                if !Task.isCancelled { self?.report(error) }
            }
        }
    }

    func rendererDidChange() {}

    private func report(_ error: Error) {
        failure = error
        program = nil
        rendererDidChange()
        canvas.isHidden = true
        needsDisplay = true
        NSLog("外观绘制失败 [%@] %@", shader?.rawValue ?? "", error.localizedDescription)
        look.clock.updateRunState()
    }

    func frameData() -> ArtFrame { ArtFrame(look: look, pointer: pointer, hover: hover) }

    func ready() async throws {
        await pending?.value
        if let failure { throw failure }
        guard program != nil else { throw DesktopAssetError("Metal") }
    }

    func render(_ frame: ArtFrame, to target: MTLTexture) throws -> MTLCommandBuffer {
        guard let program, let renderer = look.renderer else { throw DesktopAssetError("Metal") }
        return try renderer.encode(frame: frame, size: bounds.size, source: source,
                                   pipeline: program, destination: target)
    }

    func redraw() {
        guard let window, !isHiddenOrHasHiddenAncestor, !bounds.isEmpty, program != nil,
              window.occlusionState.contains(.visible), let drawable = canvas.nextDrawable() else { return }
        do {
            let buffer = try render(frameData(), to: drawable.texture)
            buffer.present(drawable)
            buffer.commit()
            if canvas.isHidden {
                canvas.isHidden = false
                if !keepsBackdrop { needsDisplay = true }
            }
        } catch { report(error) }
    }

    // Opaque scenery can keep its still beneath the first drawable. Transparent
    // artwork (logo, rim) must clear its fallback when the canvas appears.
    var keepsBackdrop: Bool { false }
    var fallbackFrame: NSRect { bounds }

    override func draw(_ dirtyRect: NSRect) {
        guard canvas.isHidden || keepsBackdrop, let image else { return }
        image.draw(in: fallbackFrame, from: .zero, operation: .sourceOver, fraction: 1,
                   respectFlipped: true, hints: nil)
    }
}
