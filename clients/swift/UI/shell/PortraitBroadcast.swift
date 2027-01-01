import AppKit
import OmpClient

struct PortraitStage: Equatable {
    enum Tone: Equatable { case active, waiting, complete, warning }

    let key: String
    let text: String
    let tone: Tone

    static func current(_ state: WorkspaceState, run: Run?, tools: [ToolProgress],
                        hasReply: Bool) -> Self? {
        guard state.connected, !state.welcome else { return nil }

        if state.review != nil { return .init(key: "review", text: "等待核对", tone: .waiting) }
        if state.approval != nil { return .init(key: "approval", text: "需要批准", tone: .waiting) }
        if state.waitingForReceipt { return .init(key: "receipt", text: "正在发送", tone: .active) }
        if state.loading && state.active == nil { return .init(key: "history", text: "正在读取会话", tone: .active) }
        guard let run, run.conversation == state.selected else { return nil }

        func stage(_ title: String, _ tone: Tone) -> Self {
            Self(key: run.id + ":" + run.state.rawValue + ":" + title, text: title, tone: tone)
        }

        switch run.state {
        case .queued: return stage("排队中", .waiting)
        case .preparing: return stage("正在准备", .active)
        case .running:
            if let call = tools.last(where: {
                $0.id == run.id && $0.conversation == run.conversation &&
                ($0.state == .arguments || $0.state == .running || $0.state == .progress)
            }) {
                let text = call.state == .arguments ? "正在准备工具调用" : call.summary
                return Self(key: run.id + ":" + call.toolCallId + ":" + call.state.rawValue,
                            text: text, tone: .active)
            }
            if hasReply { return stage("正在回复", .active) }
            if tools.contains(where: { $0.id == run.id && $0.conversation == run.conversation }) {
                return stage("正在整理结果", .active)
            }
            return stage("正在思考", .active)
        case .waiting: return stage("等待继续", .waiting)
        case .cancelling: return stage("正在停止", .active)
        case .completed: return stage("已完成", .complete)
        case .failed: return stage("执行失败", .warning)
        case .cancelled: return stage("已停止", .waiting)
        case .uncertain: return stage("等待核对", .warning)
        case .resolved: return nil
        }
    }
}

/// Local layers keep display-link ticks out of AppKit and TextKit layout.
final class PortraitBroadcast: Plane {
    private let look: DesktopAppearance
    private let title = caption()
    private let icon = CAShapeLayer()
    private let strokes = (0..<3).map { _ in CALayer() }
    private(set) var stage: PortraitStage?
    private var motion = false
    private var began: CFTimeInterval?
    private var previous: CFTimeInterval?
    private var progress: CGFloat = 1
    private var phase: Double = 0

    private let labelLeading: CGFloat = 20
    private let labelEndPadding: CGFloat = 8
    private var stageFont: NSFont { look.font(.caption, size: 11.6) }

    var desiredWidth: CGFloat {
        // NSTextField's intrinsic width can still reflect the previous cell
        // frame. Measure the new string, then allow for the native label inset.
        let width = ((stage?.text ?? "") as NSString).size(withAttributes: [.font: stageFont]).width
        return labelLeading + ceil(width) + labelEndPadding
    }
    var isMoving: Bool { motion && stage != nil && (stage?.tone == .active || progress < 1) }

    init(_ look: DesktopAppearance) {
        self.look = look
        super.init(frame: .zero)
        passesClicks = true
        wantsLayer = true
        title.wantsLayer = true
        title.alignment = .left
        title.lineBreakMode = .byTruncatingMiddle
        addSubview(title)
        layer?.addSublayer(icon)
        strokes.forEach { stroke in
            stroke.cornerRadius = 1
            layer?.addSublayer(stroke)
        }
        setAccessibilityElement(false)
        title.setAccessibilityElement(false)
        isHidden = true
        apply()
    }

    required init?(coder: NSCoder) { nil }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func apply() {
        title.font = stageFont
        refreshShape()
    }

    func set(_ next: PortraitStage?, motion: Bool) {
        let changed = next?.key != stage?.key
        let newlyVisible = stage == nil && next != nil
        let shouldUpdate = next != stage || motion != self.motion
        guard shouldUpdate else { return }
        self.motion = motion
        stage = next
        title.stringValue = next?.text ?? ""
        isHidden = next == nil
        if changed || newlyVisible {
            began = nil
            previous = nil
            progress = motion && next != nil ? 0 : 1
        } else if !motion {
            progress = 1
            began = nil
            previous = nil
        }
        refreshShape()
        drawMotion()
    }

    func tick(at now: CFTimeInterval) {
        guard isMoving else { return }
        if progress < 1, began == nil { began = now }
        if let previous {
            phase = (phase + max(0, min(0.06, now - previous))).truncatingRemainder(dividingBy: 0.94)
        }
        previous = now
        if let began, progress < 1 {
            progress = CGFloat(min(1, max(0, (now - began) / 0.34)))
        }
        drawMotion()
    }

    func pause() {
        guard previous != nil || progress < 1 else { return }
        previous = nil
        began = nil
        progress = 1
        drawMotion()
    }

    private func refreshShape() {
        let p = look.palette
        title.textColor = p.highContrast ? p.ink : stage?.tone == .complete ? p.success : p.muted
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let active = stage?.tone == .active
        for stroke in strokes {
            stroke.isHidden = !active
            stroke.backgroundColor = (p.highContrast ? p.ink : p.muted).cgColor
        }
        icon.isHidden = active || stage == nil
        icon.fillColor = nil
        icon.lineCap = .round
        icon.lineJoin = .round
        icon.lineWidth = 1.6
        let drawing = CGMutablePath()
        switch stage?.tone {
        case .complete:
            icon.strokeColor = p.success.cgColor
            drawing.addLines(between: [CGPoint(x: 2.5, y: 7.2), CGPoint(x: 5.5, y: 10.2), CGPoint(x: 11.5, y: 3.7)])
        case .warning:
            icon.strokeColor = p.error.cgColor
            drawing.addEllipse(in: .init(x: 1, y: 1, width: 12, height: 12))
            drawing.move(to: CGPoint(x: 7, y: 9.4))
            drawing.addLine(to: CGPoint(x: 7, y: 6.8))
            drawing.move(to: CGPoint(x: 7, y: 4.6))
            drawing.addLine(to: CGPoint(x: 7.01, y: 4.6))
        default:
            icon.strokeColor = p.secondary.cgColor
            for x in [CGFloat(5), 9] {
                drawing.move(to: CGPoint(x: x, y: 3.8))
                drawing.addLine(to: CGPoint(x: x, y: 10.2))
            }
        }
        icon.path = drawing
        CATransaction.commit()
    }

    private func drawMotion() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let eased = 1 - pow(1 - progress, 3)
        layer?.opacity = Float(0.35 + 0.65 * eased)
        title.layer?.setAffineTransform(CGAffineTransform(translationX: 0, y: 4 * (1 - eased)))
        icon.strokeEnd = stage?.tone == .complete ? 0.25 + 0.75 * eased : 1
        for (index, stroke) in strokes.enumerated() {
            let angle = (phase / 0.94) * 2 * .pi - Double(index) * 0.9
            let wave = motion ? 0.70 + 0.28 * sin(angle) : 0.70
            stroke.setAffineTransform(CGAffineTransform(scaleX: 1, y: wave))
        }
        CATransaction.commit()
    }

    override func layout() {
        super.layout()
        title.placeLine(x: labelLeading, centerY: bounds.midY,
                        width: bounds.width - labelLeading)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        icon.frame = .init(x: 1, y: bounds.midY - 7, width: 14, height: 14)
        for (index, stroke) in strokes.enumerated() {
            let height = CGFloat([9, 12, 9][index])
            stroke.bounds = .init(x: 0, y: 0, width: 2, height: height)
            stroke.position = .init(x: 3.0 + CGFloat(index) * 4.0, y: bounds.midY)
        }
        CATransaction.commit()
    }
}
