import AppKit

final class ReplyProgress: Plane {
    private let dots = [CALayer(), CALayer(), CALayer()]

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 62, height: DesktopMetrics.bubbleHeight))
        isHidden = true
        setAccessibilityElement(true)
        setAccessibilityRole(.progressIndicator)
        setAccessibilityLabel("工作中")
        wantsLayer = true
        layer?.cornerRadius = DesktopMetrics.bubbleRadius
        for (index, dot) in dots.enumerated() {
            dot.frame = CGRect(x: DesktopMetrics.bubblePaddingX + CGFloat(index) * 12, y: bounds.midY - 4,
                               width: 8, height: 8)
            dot.cornerRadius = 4
            layer?.addSublayer(dot)
        }
    }

    required init?(coder: NSCoder) { nil }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func show(_ visible: Bool, theme: DesktopAppearance) {
        guard visible || !isHidden else { return }
        let entering = isHidden
        isHidden = !visible
        let p = theme.palette
        let animate = visible && theme.animatesControls && !p.highContrast
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        layer?.backgroundColor = p.agentBubble.cgColor
        layer?.borderColor = p.ink.cgColor
        layer?.borderWidth = p.highContrast ? DesktopStroke.contrast : 0
        if !animate {
            layer?.removeAnimation(forKey: "enter")
        } else if entering {
            let move = CABasicAnimation(keyPath: "transform.translation.y")
            move.fromValue = 8
            move.toValue = 0
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 0
            fade.toValue = 1
            let group = CAAnimationGroup()
            group.duration = 0.3
            move.duration = group.duration
            fade.duration = group.duration
            group.animations = [move, fade]
            group.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer?.add(group, forKey: "enter")
        }
        for (index, dot) in dots.enumerated() {
            dot.backgroundColor = (p.highContrast ? p.ink : p.tertiary).cgColor
            guard animate else { dot.removeAllAnimations(); continue }
            guard dot.animation(forKey: "pulse") == nil else { continue }
            let rise = CAKeyframeAnimation(keyPath: "transform.translation.y")
            rise.values = [-2, 0, -2]
            rise.timingFunctions = [CAMediaTimingFunction(controlPoints: 0.8, 0, 1, 1),
                                    CAMediaTimingFunction(controlPoints: 0, 0, 0.2, 1)]
            rise.duration = 1
            rise.beginTime = dot.convertTime(CACurrentMediaTime(), from: nil) + 0.15 * Double(index)
            rise.repeatCount = .infinity
            dot.add(rise, forKey: "rise")
            let pulse = CAKeyframeAnimation(keyPath: "opacity")
            pulse.values = [1, 1, 0.25, 0.25, 1]
            pulse.keyTimes = [0, 0.22, 0.39, 0.83, 1]
            pulse.duration = 1.2
            pulse.timeOffset = [0, 0.8, 0.4][index]
            pulse.repeatCount = .infinity
            dot.add(pulse, forKey: "pulse")
        }
    }
}
