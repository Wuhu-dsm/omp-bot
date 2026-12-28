import AppKit

final class ReplyProgress: Plane {
    private let title = caption("工作中")
    private let sweep = CAGradientLayer()
    private let dots = [CALayer(), CALayer(), CALayer()]

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 74, height: 34))
        isHidden = true
        setAccessibilityElement(true)
        setAccessibilityRole(.progressIndicator)
        setAccessibilityLabel(title.stringValue)
        title.setAccessibilityElement(false)
        title.wantsLayer = true
        title.place(-2, 7, 50, 20)
        addSubview(title)
        sweep.frame = title.bounds
        sweep.startPoint = CGPoint(x: -0.8, y: 0.8)
        sweep.endPoint = CGPoint(x: 1.8, y: 0.2)
        wantsLayer = true
        for (index, dot) in dots.enumerated() {
            dot.frame = CGRect(x: 49 + 8 * index, y: 16, width: 4, height: 4)
            dot.cornerRadius = 2
            layer?.addSublayer(dot)
        }
    }

    required init?(coder: NSCoder) { nil }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func show(_ visible: Bool, theme: DesktopAppearance) {
        guard visible || !isHidden else { return }
        isHidden = !visible
        let animate = visible && theme.animatesControls && !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
        let muted = NSColor.black.withAlphaComponent(0.64).cgColor
        let strong = NSColor.black.cgColor
        sweep.colors = theme.isDark ? [muted, strong, muted] : [strong, muted, strong]
        title.font = theme.font(14, weight: .medium)
        title.textColor = theme.isDark ? theme.palette.ink : theme.palette.secondary
        title.layer?.mask = animate ? sweep : nil
        if animate, sweep.animation(forKey: "shine") == nil {
            let shine = CABasicAnimation(keyPath: "locations")
            shine.fromValue = [0, 0.14, 0.28]
            shine.toValue = [0.72, 0.86, 1]
            shine.duration = 2.1
            shine.repeatCount = .infinity
            sweep.add(shine, forKey: "shine")
        }
        if !animate { sweep.removeAllAnimations() }
        for (index, dot) in dots.enumerated() {
            dot.backgroundColor = theme.palette.accent.cgColor
            guard animate else { dot.removeAllAnimations(); continue }
            guard dot.animation(forKey: "pulse") == nil else { continue }
            let pulse = CAKeyframeAnimation(keyPath: "opacity")
            pulse.values = [0.32, 1, 0.32, 0.32]
            pulse.keyTimes = [0, 0.24, 0.48, 1]
            pulse.duration = 1.15
            pulse.timeOffset = 1.15 - 0.13 * Double(index)
            pulse.repeatCount = .infinity
            dot.add(pulse, forKey: "pulse")
        }
    }
}
