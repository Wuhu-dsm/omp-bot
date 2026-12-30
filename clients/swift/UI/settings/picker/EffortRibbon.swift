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

private struct Heat {
    let base, fuel, light: Color
    let fire: Bool
    let layers: Int

    init(_ level: String) {
        fire = level == "max" || level == "xhigh"
        layers = fire ? 7 : level == "high" ? 5 : 3
        let colors: (Int, Int, Int)
        switch level {
        case "off": colors = (0x73757A, 0x989C9F, 0xC9CCCD)
        case "minimal": colors = (0x435275, 0x728AC1, 0xCDD3F6)
        case "low": colors = (0x466467, 0x74A997, 0xC5E4BB)
        case "medium": colors = (0x824760, 0xD48263, 0xFCC489)
        case "high": colors = (0x89373B, 0xD46B34, 0xFFC263)
        case "max", "xhigh": colors = (0x8A3328, 0xAC7114, 0xFFD963)
        default: colors = (0x3B5969, 0x709DA3, 0xA7DFDB)
        }
        func color(_ n: Int) -> Color {
            Color(.sRGB, red: Double(n >> 16) / 255, green: Double(n >> 8 & 255) / 255, blue: Double(n & 255) / 255)
        }
        base = color(colors.0)
        fuel = color(colors.1)
        light = color(colors.2)
    }
}

private struct RibbonArt: View {
    let level: String?
    let selector: String
    let fraction: CGFloat
    let palette: Palette
    let motion: Bool

    @ViewBuilder var body: some View {
        if let level {
            let heat = Heat(level)
            let live = motion && level != "off"
            ZStack {
                Capsule().fill(Color(nsColor: palette.line))
                GeometryReader { size in
                    TimelineView(.animation(minimumInterval: 1.0 / 30, paused: !live)) { tick in
                        let t = live ? tick.date.timeIntervalSinceReferenceDate * (0.42 + fraction * 0.65) : 1.3
                        Canvas { context, size in
                            flow(&context, size, t: t, heat: heat)
                        }
                    }
                    .frame(width: max(22, size.size.width * fraction))
                    .clipShape(Capsule())
                    .overlay(Capsule().strokeBorder(heat.light.opacity(0.56), lineWidth: GlassStroke.hairline))
                    .shadow(color: heat.light.opacity(heat.fire ? 0.81 : 0.23), radius: heat.fire ? 8 : 3)
                    .shadow(color: heat.fuel.opacity(heat.fire ? 0.54 : 0.18), radius: heat.fire ? 13 : 5)
                }
                HStack(spacing: 4) {
                    Image(systemName: heat.fire ? "flame.fill" : "brain")
                        .foregroundStyle(heat.fire ? Color.orange : heat.light)
                    Text(ModelSelection.label(level)).font(.glass(.captionStrong)).layoutPriority(1)
                    Text("· " + selector).foregroundStyle(.white.opacity(0.78)).truncationMode(.middle)
                }
                .lineLimit(1).font(.glass(.caption)).foregroundStyle(.white)
                .padding(.horizontal, 7).frame(height: 18)
                .background(.black.opacity(0.63), in: Capsule())
                .padding(.horizontal, 5)
            }.frame(height: 22)
        } else {
            Text("当前模型无可选思考档位").font(.glass(.caption)).foregroundStyle(Color(nsColor: palette.secondary))
        }
    }

    private func flow(_ g: inout GraphicsContext, _ size: CGSize, t: Double, heat: Heat) {
        let w = Double(size.width), h = Double(size.height)
        guard w > 0, h > 0 else { return }
        let ground: [Color] = heat.fire ?
            [heat.base, Color(red: 0.61, green: 0.26, blue: 0.14), heat.base, heat.fuel,
             Color(red: 0.88, green: 0.59, blue: 0.09)] : [heat.base, heat.fuel, heat.base, heat.fuel]
        g.fill(Path(CGRect(origin: .zero, size: size)),
               with: .linearGradient(.init(colors: ground), startPoint: .zero, endPoint: .init(x: w, y: h)))
        guard level != "off" else { return }
        for j in 0..<heat.layers {
            let phase = Double(j) * 1.76
            let up = j.isMultiple(of: 2)
            let edge = up ? h : 0
            let wave = 0.26 + 0.13 * sin(phase + t * 0.84)
            var path = Path()
            path.move(to: .init(x: -2, y: edge))
            for x in stride(from: -2.0, through: w + 4, by: 3) {
                let a = (x / w) * 17 + phase + t * (Double(j) * 0.14 + 0.62)
                let bend = 0.46 * sin(a * 0.74 + sin(a * 0.43 + t))
                    + 0.25 * cos(a * 1.74 - t * 1.4 + phase) + 0.13 * sin(a * 2.44 + sin(a * 1.1) + t)
                let y = edge + (up ? -h : h) * (wave + 0.34 * bend)
                path.addLine(to: .init(x: x, y: y))
            }
            path.addLine(to: .init(x: w + 2, y: edge))
            path.closeSubpath()
            let colors = [j % 3 == 1 ? heat.light : heat.fuel, j % 3 == 2 ? heat.base : heat.light, heat.base]
            g.opacity = (heat.fire ? 0.19 : 0.1) * (j % 3 == 2 ? 0.65 : 1)
            g.fill(path, with: .linearGradient(.init(colors: colors), startPoint: .init(x: 0, y: edge),
                                               endPoint: .init(x: 0, y: h - edge)))
            g.stroke(path, with: .color(heat.light), lineWidth: j % 3 == 0 ? 1.4 : 0.8)
        }
        g.blendMode = .plusLighter
        let strength = heat.fire ? 1.0 : 0.65
        for j in 0..<Int(w / (heat.fire ? 14 : level == "high" ? 23 : 36)) {
            let i = Double(j)
            let phase = (t * (0.18 + 0.064 * sin(i * 8.8)) + 0.754877666 * i + 0.3).truncatingRemainder(dividingBy: 1)
            let drift = w * (0.041 + 0.381966 * i + 0.053 * sin(i * 4.78))
            let x = (drift + 7 * sin(t * 0.92 + i * 3.1) + w).truncatingRemainder(dividingBy: w)
            let y = (0.96 - 0.93 * phase + 0.085 * sin(i * 2.51 + t)) * h
            let r = max(0.34, 0.82 + 0.48 * cos(i * 3.72) + 0.15 * sin(i * 4.5 + t))
            g.opacity = (0.76 + 0.2 * sin(i * 13 + t * 2.45)) * min(1, sin(phase * Double.pi) * 2.2) * strength
            let center = CGPoint(x: x, y: y)
            g.fill(Path(ellipseIn: .init(x: x - r * 4, y: y - r * 4, width: r * 8, height: r * 8)),
                   with: .radialGradient(.init(colors: [heat.light.opacity(0.65), .clear]),
                                         center: center, startRadius: 0, endRadius: r * 4))
            g.fill(Path(ellipseIn: .init(x: x - r, y: y - r, width: r * 2, height: r * 2)), with: .color(.white))
        }
    }
}
