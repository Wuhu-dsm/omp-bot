import SwiftUI

/// Both the assignment form and quick picker supply their own ordered stops.
/// Only the position on the rail is shared. AppKit owns drag capture in quick pick.
struct EffortTrack<Value: Equatable>: View {
    let levels: [Value]
    let value: Value
    let palette: Palette
    let motion: Bool
    var changed: ((Value) -> Void)?
    @GestureState private var dragging = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduced

    private var index: Int? { levels.firstIndex(of: value) }
    private var adjustable: Bool { enabled && levels.count > 1 && index != nil }

    func stop(at x: CGFloat, width: CGFloat) -> Value? {
        guard levels.count > 1, width > 16 else { return nil }
        let progress = max(0, min(1, (x - 8) / (width - 16)))
        return levels[Int((progress * CGFloat(levels.count - 1)).rounded())]
    }

    var body: some View {
        let blue = Color(nsColor: palette.highContrast ? palette.ink : palette.accent)
        GeometryReader { box in
            let width = max(0, box.size.width - 16)
            let step = width / CGFloat(max(1, levels.count - 1))
            let offset = CGFloat(index ?? 0) * step
            ZStack(alignment: .leading) {
                Capsule().fill(Color(nsColor: palette.dark ? palette.tile : palette.control))
                    .frame(width: width, height: 4)
                Capsule().fill(blue).frame(width: offset, height: 4)
                ForEach(levels.indices, id: \.self) { i in
                    Circle().fill(i <= (index ?? -1) ? blue : Color(nsColor: palette.faint).opacity(0.7))
                        .frame(width: 6, height: 6).offset(x: CGFloat(i) * step - 3)
                }
                if adjustable {
                    Circle().fill(.white).frame(width: 16, height: 16)
                        .overlay(Circle().strokeBorder(.black.opacity(palette.highContrast ? 1 : 0.15),
                                                       lineWidth: palette.highContrast ? 1.5 : 0.5))
                        .shadow(color: .black.opacity(0.18), radius: 2, y: 1)
                        .offset(x: offset - 8)
                }
            }
            .opacity(adjustable ? 1 : 0.45)
            .animation(motion && !reduced && !dragging ? DesktopMotion.hover : nil, value: index)
            .padding(.horizontal, 8)
            .frame(width: box.size.width, height: box.size.height, alignment: .leading)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0)
                .updating($dragging) { _, state, _ in state = true }
                .onChanged { event in
                    guard adjustable, let target = stop(at: event.location.x, width: box.size.width),
                          target != value else { return }
                    changed?(target)
                })
        }
        .frame(height: 24)
        .buttonPointer(changed != nil && adjustable)
        .allowsHitTesting(changed != nil && adjustable)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("思考强度")
        .accessibilityAdjustableAction { direction in
            guard adjustable, let index else { return }
            let next = index + (direction == .increment ? 1 : -1)
            if levels.indices.contains(next) { changed?(levels[next]) }
        }
    }
}

/// AppKit continues delivering the original press when the pointer leaves
/// the strip. Esc restores that press's starting value before any reload.
final class EffortRibbon: Plane {
    private let look: DesktopAppearance
    private var levels = [String]()
    private(set) var value: String?
    private(set) var tracking = false
    private var origin: String?
    var changed: ((String) -> Void)?
    var ended: (() -> Void)?
    private lazy var art = NSHostingView(rootView: track)
    let cycle: Action
    private let label = caption()

    init(_ look: DesktopAppearance) {
        self.look = look
        cycle = Action(look, "轮换思考档位", icon: "brain", text: "思考强度", style: .line, role: .caption)
        super.init(frame: .zero)
        cycle.perform = { [weak self] in self?.step(1, wrap: true) }
        art.matchContainer()
        install(cycle, art, label)
        setAccessibilityElement(true)
        setAccessibilityRole(.slider)
        setAccessibilityLabel("思考强度")
    }

    required init?(coder: NSCoder) { nil }

    private var track: EffortTrack<String> {
        EffortTrack(levels: levels, value: value ?? "", palette: look.palette,
                    motion: !tracking && look.animatesControls && window?.isVisible == true)
    }

    func display(_ selector: String, levels: [String], level: String?) {
        self.levels = levels
        value = level
        art.rootView = track
        let enabled = levels.count > 1 && level != nil && !isHidden
        if enabled != cycle.isEnabled {
            cycle.isEnabled = enabled
            window?.invalidateCursorRects(for: self)
        }
        cycle.needsDisplay = true
        label.font = look.font(.captionStrong)
        label.stringValue = cycle.isEnabled ? ModelSelection.label(level) : "不可调"
        label.textColor = look.palette.ink
        label.toolTip = level.map { ModelSelection.label($0) }
        toolTip = selector
        setAccessibilityEnabled(cycle.isEnabled)
        setAccessibilityMinValue(1)
        setAccessibilityMaxValue(max(1, levels.count))
        setAccessibilityValue((levels.firstIndex(of: level ?? "") ?? 0) + 1)
        setAccessibilityValueDescription(level.map { ModelSelection.label($0) } ?? "无可选思考档位")
    }

    override func layout() {
        super.layout()
        let width = bounds.width
        let text: CGFloat = width < 214 ? 39 : 45
        let start: CGFloat = width < 214 ? 36 : 92
        cycle.title = width < 214 ? "" : "思考强度"
        cycle.place(-5, bounds.midY - 15, start + 5, 30)
        art.place(start, bounds.midY - 12, width - start - text - 8, 24)
        label.placeLine(x: width - text, centerY: bounds.midY, width: text)
    }

    override func resetCursorRects() {
        if cycle.isEnabled { addCursorRect(visibleRect, cursor: .pointingHand) }
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard let hit = super.hitTest(point) else { return nil }
        return hit === cycle ? cycle : self
    }

    override func mouseDown(with event: NSEvent) {
        guard cycle.isEnabled else { return }
        origin = value
        tracking = true
        track(event)
    }

    private func track(_ event: NSEvent) {
        guard tracking else { return }
        let x = art.convert(event.locationInWindow, from: nil).x
        if let target = art.rootView.stop(at: x, width: art.bounds.width), value != target { changed?(target) }
    }

    override func mouseDragged(with event: NSEvent) { track(event) }
    override func mouseUp(with event: NSEvent) {
        guard tracking else { return }
        track(event)
        tracking = false
        origin = nil
        art.rootView = track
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
        guard cycle.isEnabled, !tracking, let index = levels.firstIndex(of: value ?? "") else { return false }
        let target = wrap ? (index + direction + levels.count) % levels.count : index + direction
        if levels.indices.contains(target) { changed?(levels[target]) }
        return true
    }

    override func accessibilityPerformIncrement() -> Bool { step(1) }
    override func accessibilityPerformDecrement() -> Bool { step(-1) }
}
