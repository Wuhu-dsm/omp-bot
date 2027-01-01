import AppKit
import Combine

// Only the actual tracks used by these two native symbols are bundled.
// Points are [start, control, control, end, …] on a 320-unit grid at 60 Hz.
struct NianGaoRailMotion: Decodable {
    struct Key<Value: Decodable>: Decodable {
        let at: Double
        let value: Value
        let ease: [Float]?
    }

    struct Dot: Decodable {
        let position: [Key<CGPoint>]
        let scale: [Key<Double>]
    }

    struct Chat: Decodable {
        let scale, width: CGFloat
        let anchor: CGPoint
        let path: [CGPoint]
        let position: [Key<CGPoint>]
        let angle: [Key<Double>]
        let dots: [Dot]
    }

    struct Search: Decodable {
        let scale, width: CGFloat
        let handle: [CGPoint]
        let handleCenter, lensCenter: CGPoint
        let lens: [Key<[CGPoint]>]
    }

    let chat: Chat
    let search: Search
}

@MainActor
final class NianGaoRailIcon: NSView {
    let icon: NianGaoIcon
    private let look: DesktopAppearance
    private var rail: NianGaoRailMotion { look.niangao.rail }
    private let drawing = CALayer()
    private let moving = CALayer()
    private var outlines: [CAShapeLayer] = []
    private var masks: [CALayer] = []
    private var dots: [CAShapeLayer] = []
    private var lens: CAShapeLayer?
    private var ink: CAShapeLayer?
    private var finish = 0.0
    private var preferences: AnyCancellable?

    var hovered = false {
        didSet { if hovered && !oldValue { play() } }
    }
    var tint: NSColor {
        didSet { recolor() }
    }

    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    init(_ icon: NianGaoIcon, _ look: DesktopAppearance) {
        self.icon = icon
        self.look = look
        tint = look.palette.ink
        super.init(frame: .zero)
        setAccessibilityElement(false)
        wantsLayer = true
        layer?.addSublayer(drawing)
        drawing.addSublayer(moving)
        let units: CGFloat = icon == .chat || icon == .search ? 320 : 24
        drawing.bounds = CGRect(x: 0, y: 0, width: units, height: units)
        switch icon {
        case .chat: buildChat()
        case .search: buildSearch()
        case .compose: buildPencil()
        default: mask(icon, on: moving)
        }
        recolor()
        preferences = look.objectWillChange.sink { [weak self] in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if !look.animatesControls { self.stop() }
            }
        }
    }

    required init?(coder: NSCoder) { nil }

    override func layout() {
        super.layout()
        let scale: CGFloat = switch icon {
        case .chat: rail.chat.scale
        case .search: rail.search.scale
        default: 1
        }
        let size = scale * min(bounds.width, bounds.height) / drawing.bounds.width
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        drawing.position = CGPoint(x: bounds.midX, y: bounds.midY)
        drawing.setAffineTransform(CGAffineTransform(scaleX: size, y: size))
        CATransaction.commit()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        stop()
        let center = NotificationCenter.default
        center.removeObserver(self, name: NSWindow.didResignKeyNotification, object: nil)
        if let window {
            center.addObserver(self, selector: #selector(stop), name: NSWindow.didResignKeyNotification, object: window)
        }
    }

    override func viewDidHide() { super.viewDidHide(); stop() }

    private func recolor() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for outline in outlines { outline.strokeColor = tint.cgColor }
        for dot in dots { dot.fillColor = tint.cgColor }
        for mask in masks { mask.backgroundColor = tint.cgColor }
        CATransaction.commit()
    }

    private func mask(_ icon: NianGaoIcon, on part: CALayer) {
        let stencil = CALayer()
        stencil.contents = icon.image(look, size: 24).layerContents(forContentsScale: 3)
        part.frame = drawing.bounds
        stencil.frame = part.bounds
        part.mask = stencil
        masks.append(part)
    }

    private func path(_ points: [CGPoint], closed: Bool = true) -> CGPath {
        let path = CGMutablePath()
        path.move(to: points[0])
        for i in stride(from: 3, to: points.count, by: 3) {
            path.addCurve(to: points[i], control1: points[i - 2], control2: points[i - 1])
        }
        if closed { path.closeSubpath() }
        return path
    }

    private func line(_ path: CGPath, width: CGFloat, at position: CGPoint, on parent: CALayer) -> CAShapeLayer {
        let line = CAShapeLayer()
        line.position = position
        line.fillColor = nil
        line.path = path
        line.lineWidth = width
        line.lineJoin = .round
        line.lineCap = .round
        line.contentsScale = 2
        parent.addSublayer(line)
        outlines.append(line)
        return line
    }

    private func buildChat() {
        let chat = rail.chat
        moving.position = chat.position[0].value
        let center = CGPoint(x: -chat.anchor.x, y: -chat.anchor.y)
        let bubble = line(path(chat.path), width: chat.width, at: center, on: moving)
        for dot in chat.dots {
            let circle = CAShapeLayer()
            circle.path = CGPath(ellipseIn: CGRect(x: -15, y: -15, width: 30, height: 30), transform: nil)
            circle.position = dot.position[0].value
            circle.transform = CATransform3DMakeScale(0, 0, 1)
            bubble.addSublayer(circle)
            dots.append(circle)
        }
    }

    private func buildSearch() {
        let search = rail.search
        _ = line(path(search.handle, closed: false), width: search.width, at: search.handleCenter, on: drawing)
        let glass = line(path(search.lens[0].value), width: search.width, at: search.lensCenter, on: drawing)
        glass.setAffineTransform(CGAffineTransform(rotationAngle: -.pi / 4))
        lens = glass
    }

    private func buildPencil() {
        let sheet = CALayer()
        drawing.insertSublayer(sheet, below: moving)
        mask(.sheet, on: sheet)
        let stroke = CGMutablePath()
        stroke.addLines(between: [CGPoint(x: 6.7, y: 15.5), CGPoint(x: 8.5, y: 16.5),
                                  CGPoint(x: 10.3, y: 15.5), CGPoint(x: 12.1, y: 16)])
        ink = line(stroke, width: 1.75, at: .zero, on: drawing)
        ink?.opacity = 0
        moving.anchorPoint = CGPoint(x: 15 / 24, y: 9 / 24)
        mask(.pencil, on: moving)
    }

    @objc private func stop() {
        func cancel(_ node: CALayer) {
            node.removeAllAnimations()
            node.sublayers?.forEach(cancel)
        }
        cancel(drawing)
        finish = 0
    }

    private func play() {
        let now = CACurrentMediaTime()
        guard now >= finish, look.animatesControls, window?.isKeyWindow == true, !isHiddenOrHasHiddenAncestor else { return }
        switch icon {
        case .chat:
            finish = now + 65 / 60
            track(moving, "position", rail.chat.position, now) { NSValue(point: $0) }
            track(moving, "transform.rotation.z", rail.chat.angle, now) { $0 * .pi / 180 }
            for (circle, dot) in zip(dots, rail.chat.dots) {
                track(circle, "position", dot.position, now) { NSValue(point: $0) }
                track(circle, "transform.scale", dot.scale, now) { $0 }
            }
        case .search:
            finish = now + 51 / 60
            if let lens { track(lens, "path", rail.search.lens, now) { path($0) } }
        case .compose:
            finish = now + 0.73
            let times = [0.0, 0.26, 0.4, 0.72, 1]
            tween(moving, "transform.translation.x", times, [0, -2, -0.8, 1.6, 0], 0.73)
            tween(moving, "transform.translation.y", times, [0, -0.6, 1.3, -1.3, 0], 0.73)
            turn(times, [0, -7, -4, 4, 0], 0.73)
            if let ink {
                tween(ink, "opacity", [0, 0.23, 0.73, 1], [0, 1, 1, 0], 0.73)
                tween(ink, "strokeEnd", [0, 0.23, 0.73, 1], [0, 0, 1, 1], 0.73)
            }
        case .gear:
            finish = now + 0.72
            turn([0, 0.18, 0.54, 0.8, 1], [0, -13, 30, -4, 0], 0.72)
        case .activity, .prChat:
            finish = now + 0.61
            turn([0, 0.2, 0.58, 1], [0, -7, 4, 0], 0.61)
            tween(moving, "transform.translation.y", [0, 0.2, 0.58, 1], [0, 1, -2, 0], 0.61)
        default:
            finish = now + 0.68
            turn([0, 0.24, 0.57, 1], [0, -13, 7, 0], 0.68)
            tween(moving, "transform.scale", [0, 0.24, 0.57, 1], [1, 0.88, 1.1, 1], 0.68)
        }
    }

    private func track<T>(_ node: CALayer, _ key: String, _ frames: [NianGaoRailMotion.Key<T>],
                          _ start: Double, value: (T) -> Any) {
        let first = frames[0].at
        let length = frames[frames.count - 1].at - first
        let animation = CAKeyframeAnimation(keyPath: key)
        animation.values = frames.map { value($0.value) }
        animation.keyTimes = frames.map { NSNumber(value: ($0.at - first) / length) }
        animation.timingFunctions = frames.compactMap { frame in
            guard let ease = frame.ease else { return nil }
            return CAMediaTimingFunction(controlPoints: ease[0], ease[1], ease[2], ease[3])
        }
        animation.beginTime = node.convertTime(start, from: nil) + first / 60
        animation.duration = length / 60
        node.add(animation, forKey: key)
    }

    private func turn(_ times: [Double], _ degrees: [Double], _ duration: Double) {
        tween(moving, "transform.rotation.z", times, degrees.map { $0 * .pi / 180 }, duration)
    }

    private func tween(_ node: CALayer, _ key: String, _ times: [Double], _ values: [Double], _ duration: Double) {
        let animation = CAKeyframeAnimation(keyPath: key)
        animation.values = values
        animation.keyTimes = times.map(NSNumber.init(value:))
        animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
        animation.duration = duration
        node.add(animation, forKey: key)
    }
}
