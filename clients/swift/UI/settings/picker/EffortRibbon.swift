import SwiftUI

/// Only a press begins tracking. AppKit keeps delivering drag events to the
/// original view, even outside the strip and while crossing the result list.
final class EffortRibbon: Plane {
    private let look: DesktopAppearance
    private var levels = [String]()
    private(set) var value: String?
    private(set) var tracking = false
    private var origin: String?
    private var selector = ""
    private var paused = false
    var changed: ((String) -> Void)?
    var ended: (() -> Void)?
    private lazy var art = NSHostingView(rootView: content)

    init(_ look: DesktopAppearance) {
        self.look = look
        super.init(frame: .zero)
        art.matchContainer()
        install(art)
        setAccessibilityElement(true)
        setAccessibilityRole(.slider)
        setAccessibilityLabel("思考强度")
    }

    required init?(coder: NSCoder) { nil }

    private var content: RibbonArt {
        let fraction = CGFloat((levels.firstIndex(of: value ?? "") ?? 0) + 1) / CGFloat(max(1, levels.count))
        return RibbonArt(level: value, selector: selector, fraction: fraction, palette: look.palette,
                         motion: !paused && look.animatesControls && window?.isVisible == true)
    }

    func display(_ selector: String, levels: [String], level: String?, paused: Bool) {
        self.selector = selector
        self.levels = levels
        self.paused = paused
        value = level
        art.rootView = content
        setAccessibilityEnabled(!levels.isEmpty && !isHidden)
        setAccessibilityMinValue(1)
        setAccessibilityMaxValue(max(1, levels.count))
        setAccessibilityValue((levels.firstIndex(of: level ?? "") ?? 0) + 1)
        setAccessibilityValueDescription(level.map { ModelSelection.label($0) } ?? "无可选思考档位")
    }

    override func layout() {
        super.layout()
        art.frame = bounds
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        super.hitTest(point) == nil ? nil : self
    }

    override func mouseDown(with event: NSEvent) {
        guard value != nil, !levels.isEmpty, !isHidden else { return }
        origin = value
        tracking = true
        track(event)
    }

    private func track(_ event: NSEvent) {
        guard tracking, !levels.isEmpty, bounds.width > 0 else { return }
        let fraction = convert(event.locationInWindow, from: nil).x / bounds.width
        let index = min(levels.count - 1, max(0, Int(floor(fraction * CGFloat(levels.count)))))
        if value != levels[index] { changed?(levels[index]) }
    }

    override func mouseDragged(with event: NSEvent) { track(event) }
    override func mouseUp(with event: NSEvent) {
        track(event)
        tracking = false
        origin = nil
        ended?()
    }

    override func cancelOperation(_ sender: Any?) {
        tracking = false
        if let origin { changed?(origin) }
        origin = nil
        ended?()
    }

    @discardableResult
    func step(_ direction: Int, wrap: Bool = false) -> Bool {
        guard !isHidden, let index = levels.firstIndex(of: value ?? "") else { return false }
        let target = wrap ? (index + direction + levels.count) % levels.count : index + direction
        if levels.indices.contains(target) { changed?(levels[target]) }
        return true
    }

    override func accessibilityPerformIncrement() -> Bool { step(1) }
    override func accessibilityPerformDecrement() -> Bool { step(-1) }
}

/// The SDK supplies both the order and the text. Show the selected stop
/// even when the window is inactive or the user has reduced motion.
private struct RibbonArt: View {
    let level: String?
    let selector: String
    let fraction: CGFloat
    let palette: Palette
    let motion: Bool

    @ViewBuilder var body: some View {
        if let level {
            let ink = Color(nsColor: palette.ink)
            let accent = Color(nsColor: palette.highContrast ? palette.ink : palette.accent)
            VStack(spacing: 4) {
                HStack(spacing: 6) {
                    Image(systemName: "brain").accessibilityHidden(true)
                    Text(ModelSelection.label(level))
                        .font(.desktop(.captionStrong)).layoutPriority(1)
                    Spacer(minLength: 0)
                    Text(selector).font(.desktop(.caption)).truncationMode(.middle)
                        .foregroundStyle(Color(nsColor: palette.secondary))
                }
                .foregroundStyle(ink).lineLimit(1)
                GeometryReader { box in
                    let position = max(10, box.size.width * fraction)
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color(nsColor: palette.line)).frame(height: 4)
                        Capsule().fill(accent).frame(width: position, height: 4)
                        Circle().fill(accent).frame(width: 10, height: 10)
                            .overlay(Circle().strokeBorder(ink, lineWidth: DesktopStroke.hairline))
                            .offset(x: position - 10)
                    }
                    .frame(height: 4)
                    .animation(motion ? DesktopMotion.hover : nil, value: fraction)
                }
                .frame(height: 4)
            }.padding(.horizontal, 4)
        } else {
            Text("当前模型无可选思考档位").font(.desktop(.caption)).foregroundStyle(Color(nsColor: palette.secondary))
        }
    }
}
