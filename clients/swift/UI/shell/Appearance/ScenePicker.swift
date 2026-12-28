import AppKit

@MainActor
final class ScenePicker: NSView {
    private let look: DesktopAppearance
    private let columns = 4
    private(set) var items: [SceneTile] = []
    private var focus: Int
    var onDismiss: (() -> Void)?

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    init(_ look: DesktopAppearance, includePlain: Bool = true) {
        self.look = look
        let selected = look.scenes.firstIndex { $0.id == look.sceneID } ?? look.scenes.count
        focus = min(selected, includePlain ? selected : look.scenes.count - 1)
        super.init(frame: NSRect(x: 0, y: 0, width: 612, height: 404))
        wantsLayer = true
        layer?.backgroundColor = look.palette.stock.withAlphaComponent(look.reduceTransparency ? 1 : 0.88).cgColor
        let title = NSTextField(labelWithString: "全部风景")
        title.font = look.font(14, weight: .semibold)
        title.textColor = look.palette.ink
        title.frame = NSRect(x: 17, y: 13, width: 320, height: 22)
        addSubview(title)
        var choices = look.scenes.map(Optional.some)
        if includePlain { choices.append(nil) }
        for (i, scene) in choices.enumerated() {
            let tile = SceneTile(look: look, scene: scene, selected: i == selected)
            tile.frame = NSRect(x: 9 + (i % columns) * 149, y: 40 + (i / columns) * 117,
                                width: 147, height: 112)
            tile.target = self
            tile.action = #selector(pick(_:))
            items.append(tile)
            addSubview(tile)
        }
    }

    required init?(coder: NSCoder) { nil }

    @objc private func pick(_ tile: SceneTile) {
        onDismiss?()
        look.select(tile.scene?.id)
    }

    override func keyDown(with event: NSEvent) {
        guard event.modifierFlags.isDisjoint(with: [.command, .control, .option]) else {
            super.keyDown(with: event)
            return
        }
        let step: Int
        switch event.keyCode {
        case 53: onDismiss?(); return
        case 36, 49, 76: items[focus].performClick(nil); return
        case 123: step = -1
        case 124: step = 1
        case 125: step = columns
        case 126: step = -columns
        default: super.keyDown(with: event); return
        }
        items[focus].focused = false
        focus = (focus + step + items.count) % items.count
        items[focus].focused = true
    }
}

@MainActor
final class SceneTile: NSButton {
    let scene: Landscape?
    let selected: Bool
    var focused = false { didSet { needsDisplay = true } }
    private let look: DesktopAppearance
    private var hovering = false { didSet { needsDisplay = true } }
    private var area: NSTrackingArea?

    override var isFlipped: Bool { true }

    init(look: DesktopAppearance, scene: Landscape?, selected: Bool) {
        self.look = look
        self.scene = scene
        self.selected = selected
        super.init(frame: .zero)
        isBordered = false
        title = scene?.label ?? "无背景"
        toolTip = [scene?.game, title].compactMap { $0 }.joined(separator: " · ")
        setAccessibilityLabel(title)
        setAccessibilityValue(selected ? 1 : 0)
        setAccessibilityHelp(scene?.isDark == true ? "深色" : scene == nil ? "关闭风景" : "浅色")
    }

    required init?(coder: NSCoder) { nil }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let area { removeTrackingArea(area) }
        let next = NSTrackingArea(rect: .zero, options: [.inVisibleRect, .activeInKeyWindow, .mouseEnteredAndExited],
                                  owner: self, userInfo: nil)
        addTrackingArea(next)
        area = next
    }
    override func mouseEntered(with event: NSEvent) { hovering = true }
    override func mouseExited(with event: NSEvent) { hovering = false }

    override func draw(_ rect: NSRect) {
        let palette = look.palette
        let frame = NSRect(x: 5, y: hovering && look.motion ? 5 : 7, width: bounds.width - 10, height: 77)
        let crop = NSBezierPath(roundedRect: frame, xRadius: 9, yRadius: 9)
        NSGraphicsContext.saveGraphicsState()
        crop.addClip()
        if let scene {
            scene.preview.draw(in: frame, from: .zero, operation: .copy, fraction: isHighlighted ? 0.8 : 1,
                               respectFlipped: true, hints: nil)
        } else {
            palette.hover.setFill()
            crop.fill()
            symbol("eye", at: NSRect(x: frame.midX - 10, y: frame.midY - 10, width: 20, height: 20))
        }
        NSGraphicsContext.restoreGraphicsState()
        palette.line.setStroke()
        crop.stroke()
        if selected || focused {
            palette.accent.setStroke()
            let ring = NSBezierPath(roundedRect: frame.insetBy(dx: -3, dy: -3), xRadius: 12, yRadius: 12)
            ring.lineWidth = 2
            ring.stroke()
        }
        let color = selected || focused || hovering ? palette.accent : palette.ink
        (title as NSString).draw(at: NSPoint(x: 6, y: 91), withAttributes: [
            .font: look.font(12, weight: selected ? .semibold : .regular), .foregroundColor: color
        ])
        if let scene {
            symbol(scene.isDark ? "moon" : "sun.max",
                   at: NSRect(x: frame.maxX - 16, y: 91, width: 13, height: 13))
        }
    }

    private func symbol(_ name: String, at frame: NSRect) {
        guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil) else { return }
        let symbol = image.withSymbolConfiguration(.init(paletteColors: [look.palette.muted])) ?? image
        symbol.draw(in: frame, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
}

@MainActor
final class ImmersiveControls: NSView {
    private weak var scenery: SceneryView?
    let choice = NSButton()
    private let play = NSButton()
    private var timer: Timer?

    init(_ scenery: SceneryView) {
        self.scenery = scenery
        super.init(frame: NSRect(x: 0, y: 0, width: 266, height: 42))
        wantsLayer = true
        layer?.cornerRadius = 13
        layer?.masksToBounds = true
        func button(_ icon: String?, _ title: String, _ action: Selector, _ x: Int, _ view: NSButton = NSButton()) {
            view.title = ""
            view.isBordered = false
            view.bezelStyle = .regularSquare
            view.image = icon.flatMap { NSImage(systemSymbolName: $0, accessibilityDescription: title) }
            view.toolTip = title
            view.setAccessibilityLabel(title)
            view.frame = NSRect(x: x, y: 6, width: icon == nil ? 78 : 30, height: 30)
            view.target = self
            view.action = action
            addSubview(view)
        }
        button("chevron.left", "上一景 (←)", #selector(previous), 6)
        button(nil, "切换背景风景 (G)", #selector(open), 40, choice)
        button("chevron.right", "下一景 (→)", #selector(next), 122)
        button("pause", "暂停动效", #selector(pause), 162, play)
        button("sparkles", "场景彩蛋 (E)", #selector(reveal), 196)
        button("arrow.down.right.and.arrow.up.left", "返回工作台 (Esc)", #selector(leave), 230)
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
        layer?.backgroundColor = look.palette.stock.withAlphaComponent(look.reduceTransparency ? 1 : 0.87).cgColor
        subviews.compactMap { $0 as? NSButton }.forEach { $0.contentTintColor = look.palette.ink }
        choice.attributedTitle = NSAttributedString(string: look.currentScene?.label ?? "", attributes: [
            .font: look.font(13), .foregroundColor: look.palette.ink
        ])
        let title = look.motion ? "暂停动效 (空格)" : "播放动效 (空格)"
        play.image = NSImage(systemSymbolName: look.motion ? "pause" : "play", accessibilityDescription: title)
        play.setAccessibilityLabel(title)
        play.toolTip = title
        wake()
    }

    func wake() {
        alphaValue = 1
        timer?.invalidate()
        guard scenery?.look.motion == true else { return }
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
