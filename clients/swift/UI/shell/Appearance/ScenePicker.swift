import AppKit

@MainActor
final class ScenePicker: NSView {
    private let look: DesktopAppearance
    private(set) var items: [SceneTile] = []
    private var focus: Int
    private var dismissed = false
    var onDismiss: (() -> Void)?

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    init(_ look: DesktopAppearance, includePlain: Bool = true) {
        self.look = look
        var choices = look.scenes.map(Optional.some)
        if includePlain { choices.append(nil) }
        let selected = look.scenes.firstIndex { $0.id == look.sceneID } ?? look.scenes.count
        focus = min(selected, includePlain ? selected : look.scenes.count - 1)
        super.init(frame: NSRect(x: 0, y: 0, width: 16 + 149 * choices.count, height: 160))
        wantsLayer = true
        let background = GlassHost(look, radius: GlassMetrics.railRadius)
        background.frame = bounds
        background.autoresizingMask = [.width, .height]
        addSubview(background)
        let title = NSTextField(labelWithString: "全部风景")
        title.font = look.font(.title)
        title.textColor = look.palette.ink
        title.frame = NSRect(x: 17, y: 13, width: bounds.width - 34, height: 22)
        addSubview(title)
        for (i, scene) in choices.enumerated() {
            let tile = SceneTile(look: look, scene: scene, selected: i == selected)
            tile.frame = NSRect(x: 9 + i * 149, y: 40,
                                width: 147, height: 112)
            tile.target = self
            tile.action = #selector(pick(_:))
            items.append(tile)
            addSubview(tile)
        }
    }

    required init?(coder: NSCoder) { nil }

    func cancel() { dismissed = true }

    @objc private func pick(_ tile: SceneTile) { dismiss(selecting: tile) }

    private func dismiss(selecting tile: SceneTile? = nil) {
        guard !dismissed else { return }
        dismissed = true
        onDismiss?()
        if let tile { look.select(tile.scene?.id) }
    }

    override func keyDown(with event: NSEvent) {
        guard event.modifierFlags.isDisjoint(with: [.command, .control, .option]) else {
            super.keyDown(with: event)
            return
        }
        let step: Int
        switch event.keyCode {
        case 53: dismiss(); return
        case 36, 49, 76: items[focus].performClick(nil); return
        case 123, 126: step = -1
        case 124, 125: step = 1
        default: super.keyDown(with: event); return
        }
        items[focus].focused = false
        focus = (focus + step + items.count) % items.count
        items[focus].focused = true
    }
}

@MainActor
final class SceneTile: MotionButton {
    let scene: Landscape?
    let selected: Bool
    var focused = false { didSet { needsDisplay = true } }
    override var rolloverDuration: TimeInterval { 0.28 }

    override var isFlipped: Bool { true }

    init(look: DesktopAppearance, scene: Landscape?, selected: Bool) {
        self.scene = scene
        self.selected = selected
        super.init(look)
        title = scene?.label ?? "无背景"
        toolTip = [scene?.game, title].compactMap { $0 }.joined(separator: " · ")
        setAccessibilityLabel(title)
        setAccessibilityValue(selected ? 1 : 0)
        setAccessibilityHelp(scene?.isDark == true ? "深色" : scene == nil ? "关闭风景" : "浅色")
    }

    required init?(coder: NSCoder) { nil }
    override func drawFace(_ rect: NSRect) {
        let palette = theme.palette
        let frame = NSRect(x: 5, y: theme.animatesControls ? 7 - 2 * rollover : 7, width: bounds.width - 10, height: 77)
        let crop = NSBezierPath(roundedRect: frame, xRadius: 9, yRadius: 9)
        NSGraphicsContext.saveGraphicsState()
        crop.addClip()
        if let scene {
            scene.drawPreview(in: frame, zoom: theme.animatesControls ? 1 + 0.075 * rollover : 1,
                              bias: 0.5, pressed: isHighlighted)
        } else {
            palette.hover.setFill()
            crop.fill()
            symbol("eye", at: NSRect(x: frame.midX - 10, y: frame.midY - 10, width: 20, height: 20))
        }
        if !theme.animatesControls && isEnabled && rollover > 0 {
            palette.shine.withAlphaComponent(0.10 * rollover).setFill()
            crop.fill()
        }
        NSGraphicsContext.restoreGraphicsState()
        if selected || focused {
            let strong = focused || NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
            palette.accent.withAlphaComponent(strong ? 1 : 0.52).setStroke()
            let ring = NSBezierPath(roundedRect: frame.insetBy(dx: -3, dy: -3), xRadius: 12, yRadius: 12)
            ring.lineWidth = strong ? 2 : 1
            ring.stroke()
        }
        let color = selected || focused || rollover > 0.2 ? palette.accent : palette.ink
        (title as NSString).draw(at: NSPoint(x: 6, y: 91), withAttributes: [
            .font: theme.font(selected ? .captionStrong : .caption), .foregroundColor: color
        ])
        if let scene {
            symbol(scene.isDark ? "moon" : "sun.max",
                   at: NSRect(x: frame.maxX - 16, y: 91, width: 13, height: 13))
        }
    }

    private func symbol(_ name: String, at frame: NSRect) {
        guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil) else { return }
        let symbol = image.withSymbolConfiguration(.init(paletteColors: [theme.palette.muted])) ?? image
        symbol.draw(in: frame, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
}

@MainActor
final class ImmersiveControls: NSView {
    private weak var scenery: SceneryView?
    private let background: GlassHost
    let choice: MotionButton
    private let play: MotionButton
    private var timer: Timer?

    init(_ scenery: SceneryView) {
        self.scenery = scenery
        background = GlassHost(scenery.look, radius: 13)
        choice = MotionButton(scenery.look)
        play = MotionButton(scenery.look)
        let font = scenery.look.font(.label)
        let widest = scenery.look.scenes.map { ($0.label as NSString).size(withAttributes: [.font: font]).width }.max() ?? 0
        let extra = max(0, Int(ceil(widest)) + 16 - 78)
        super.init(frame: NSRect(x: 0, y: 0, width: 266 + extra, height: 42))
        wantsLayer = true
        background.frame = bounds
        addSubview(background)
        layer?.cornerRadius = 13
        layer?.masksToBounds = true
        func button(_ icon: String?, _ title: String, _ action: Selector, _ x: Int, _ existing: MotionButton? = nil) {
            let view = existing ?? MotionButton(scenery.look)
            view.title = ""
            view.bezelStyle = .regularSquare
            view.image = icon.flatMap { NSImage(systemSymbolName: $0, accessibilityDescription: title) }
            view.toolTip = title
            view.setAccessibilityLabel(title)
            view.frame = NSRect(x: x, y: 6, width: icon == nil ? 78 + extra : 30, height: 30)
            view.target = self
            view.action = action
            addSubview(view)
        }
        button("chevron.left", "上一景 (←)", #selector(previous), 6)
        button(nil, "切换背景风景 (G)", #selector(open), 40, choice)
        button("chevron.right", "下一景 (→)", #selector(next), 122 + extra)
        button("pause", "暂停动效", #selector(pause), 162 + extra, play)
        button("sparkles", "场景彩蛋 (E)", #selector(reveal), 196 + extra)
        button("arrow.down.right.and.arrow.up.left", "返回工作台 (Esc)", #selector(leave), 230 + extra)
        refresh()
    }

    required init?(coder: NSCoder) { nil }
    @objc private func previous() { scenery?.cycle(-1) }
    @objc private func next() { scenery?.cycle(1) }
    @objc private func open() { scenery?.showPicker(from: choice) }
    @objc private func pause() { scenery?.look.toggleMotion() }
    @objc private func reveal() { scenery?.triggerEgg() }
    @objc private func leave() { scenery?.toggleImmersive() }

    func refresh() {
        guard let look = scenery?.look else { return }
        background.apply(look)
        subviews.compactMap { $0 as? NSButton }.forEach { $0.contentTintColor = look.palette.ink }
        choice.attributedTitle = NSAttributedString(string: look.currentScene?.label ?? "", attributes: [
            .font: look.font(.label), .foregroundColor: look.palette.ink
        ])
        choice.setAccessibilityLabel("切换背景风景，" + choice.attributedTitle.string)
        choice.toolTip = choice.attributedTitle.string + " (G)"
        let title = look.motion ? "暂停动效 (空格)" : "播放动效 (空格)"
        play.image = NSImage(systemSymbolName: look.motion ? "pause" : "play", accessibilityDescription: title)
        play.setAccessibilityLabel(title)
        play.toolTip = title
        wake()
    }

    func wake() {
        alphaValue = 1
        timer?.invalidate()
        guard scenery?.look.animatesControls == true else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 1.85, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let window = self.window else { return }
                if self.bounds.contains(self.convert(window.mouseLocationOutsideOfEventStream, from: nil)) { return }
                NSAnimationContext.runAnimationGroup { context in
                    context.duration = 0.32
                    self.animator().alphaValue = 0
                }
            }
        }
    }
}
