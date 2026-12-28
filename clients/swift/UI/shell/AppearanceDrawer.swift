import AppKit

final class AppearanceDrawer: Plane {
    private let look: DesktopAppearance
    let preview: ScenicButton
    let clue: Action
    private let title = caption()
    private let tone = caption()
    private let colors: [Action]
    private let mode = NSSegmentedControl(labels: ["浅色", "深色"], trackingMode: .selectOne, target: nil, action: nil)
    private let section = caption("场景互动")
    private let detail = caption()
    private let labels = ["显示风景", "播放动效", "减少透明度"].map { caption($0) }
    private let toggles: [ColorSwitch]
    private let rule = Plane(), foot = Plane()
    private let keys = caption("← →  切换    G  全部风景    F  纯风景\n空格  播放或暂停    E  彩蛋    Esc  返回")

    init(_ look: DesktopAppearance) {
        self.look = look
        toggles = (0..<3).map { _ in ColorSwitch(look) }
        preview = ScenicButton(look, "查看完整风景", icon: "mountain.2", text: "显示风景", style: .subtle)
        preview.postcard = true
        clue = Action(look, "触发场景彩蛋", style: .accent, size: 12)
        clue.image = emblem("stars", size: 16)
        colors = (0..<6).map { _ in Action(look, "复制颜色") }
        super.init(frame: .zero)
        install(preview, title, tone, mode, section, detail, clue, rule, foot, keys)
        for view in [rule, foot] { view.wantsLayer = true }
        for chip in colors {
            chip.wantsLayer = true
            chip.layer?.cornerRadius = 7
            chip.layer?.borderWidth = 1
            addSubview(chip)
        }
        mode.target = self
        mode.action = #selector(changeTone)
        mode.setAccessibilityLabel("明暗主题")
        for (label, toggle) in zip(labels, toggles) {
            toggle.controlSize = .small
            toggle.setAccessibilityLabel(label.stringValue)
            toggle.target = self
            toggle.action = #selector(change(_:))
            install(label, toggle)
        }
        detail.lineBreakStrategy = .pushOut
        for label in [detail, keys] {
            label.maximumNumberOfLines = 3
            label.lineBreakMode = .byWordWrapping
        }
    }

    required init?(coder: NSCoder) { nil }

    @objc private func changeTone() {
        if (mode.selectedSegment == 1) != look.isDark { look.toggleTheme() }
    }

    @objc private func change(_ sender: NSButton) {
        switch sender {
        case toggles[0]: look.hasScenery ? look.select(nil) : look.restoreScene()
        case toggles[1]: look.toggleMotion()
        default: look.toggleTransparency()
        }
    }

    func apply() {
        let scene = look.currentScene
        let p = look.palette
        preview.scene = scene
        preview.identify(scene == nil ? "显示风景" : "查看完整风景")
        title.stringValue = scene?.label ?? "纯色背景"
        title.font = NSFont(name: "STSongti-SC-Bold", size: 22) ?? look.font(21, weight: .semibold)
        title.textColor = p.ink
        tone.stringValue = [scene?.game, look.isDark ? "深色" : "浅色"].compactMap { $0 }.joined(separator: " · ")
        mode.selectedSegmentBezelColor = p.accent
        mode.selectedSegment = look.isDark ? 1 : 0
        section.font = look.font(13, weight: .semibold)
        section.textColor = p.ink
        detail.stringValue = scene?.landmark.interaction ?? "打开风景后，可以在侧边栏切换场景。"
        for label in [tone, detail, keys] {
            label.font = look.font(12)
            label.textColor = p.secondary
        }
        if let scene {
            clue.identify("播放\(scene.spell)")
        }
        for (chip, color) in zip(colors, [p.stock, p.chrome, p.ink, p.accent, p.alternate, p.prism[2]]) {
            chip.layer?.backgroundColor = color.cgColor
            chip.layer?.borderColor = p.line.cgColor
            guard let rgb = color.usingColorSpace(.sRGB) else { continue }
            let hex = "#" + [rgb.redComponent, rgb.greenComponent, rgb.blueComponent].map {
                String(format: "%02X", Int(($0 * 255).rounded()))
            }.joined()
            chip.identify("复制 " + hex)
            chip.perform = { [weak chip] in
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(hex, forType: .string)
                chip?.toolTip = "已复制 " + hex
            }
        }
        for label in labels {
            label.font = look.font(13)
            label.textColor = p.ink
        }
        for (toggle, enabled) in zip(toggles, [look.hasScenery, look.motion, look.reduceTransparency]) {
            toggle.state = enabled ? .on : .off
        }
        for view in [rule, foot] { view.layer?.backgroundColor = p.line.cgColor }
        needsLayout = true
    }

    override func layout() {
        super.layout()
        let margin: CGFloat = 19, w = bounds.width - margin * 2
        let short = bounds.height < 580
        if let scene = look.currentScene {
            let label = w < 207 ? scene.spell : "点击\(scene.landmark.target)，\(scene.spell)"
            if clue.title != label { clue.title = label }
        }
        let photo = min(w / 1.98, max(68, bounds.height - (short ? 312 : 500)))
        preview.place(margin, 8, w, photo)
        let top = preview.frame.maxY + (short ? 6 : 12)
        title.place(margin - 2, top, w + 4, 30)
        tone.place(margin - 2, top + 34, w + 4, 18)
        tone.isHidden = short
        let y = top + (short ? 36 : 66)
        let step = (w + 6) / CGFloat(colors.count)
        for (i, chip) in colors.enumerated() {
            chip.place(margin + CGFloat(i) * step, y, step - 6, short ? 21 : 30)
        }
        mode.place(margin - 2, y + (short ? 30 : 46), w + 4, 30)
        mode.setWidth(w / 2 - 4, forSegment: 0)
        mode.setWidth(w / 2 - 4, forSegment: 1)
        let start = mode.frame.maxY + (short ? 8 : 18)
        section.isHidden = short
        detail.isHidden = short
        section.place(margin - 2, start, w, 19)
        detail.place(margin - 2, start + 25, w + 4, 56)
        clue.isHidden = !look.hasScenery
        clue.place(margin, start + (short ? 0 : 82), w, short ? 30 : 38)
        let base = (clue.isHidden ? start + (short ? 0 : 65) : clue.frame.maxY) + (short ? 12 : 20)
        rule.place(margin, base, w, 1)
        for i in toggles.indices {
            let row = base + 9 + CGFloat(i) * 34
            labels[i].place(margin - 2, row + 6, w - 40, 20)
            toggles[i].place(margin + w - 36, row + 4, 36, 24)
        }
        foot.place(margin, base + 119, w, 1)
        keys.isHidden = base + 194 > bounds.height || w < 221
        keys.place(margin - 2, base + 139, w + 4, 50)
    }
}


private final class ColorSwitch: NSButton {
    private let look: DesktopAppearance
    @objc dynamic private var progress: CGFloat = 0 { didSet { needsDisplay = true } }

    init(_ look: DesktopAppearance) {
        self.look = look
        super.init(frame: .zero)
        setButtonType(.switch)
        title = ""
        isBordered = false
        focusRingType = .exterior
        setAccessibilityRole(.checkBox)
    }

    required init?(coder: NSCoder) { nil }

    override class func defaultAnimation(forKey key: NSAnimatablePropertyKey) -> Any? {
        key == #keyPath(progress) ? CABasicAnimation() : super.defaultAnimation(forKey: key)
    }

    override var state: NSControl.StateValue {
        didSet {
            let value: CGFloat = state == .on ? 1 : 0
            guard window?.isKeyWindow == true, look.animatesControls else { progress = value; return }
            NSAnimationContext.runAnimationGroup {
                $0.duration = 0.16
                animator().progress = value
            }
        }
    }

    override func resetCursorRects() { addCursorRect(visibleRect, cursor: .pointingHand) }

    override func draw(_ dirtyRect: NSRect) {
        let p = look.palette
        let track = NSRect(x: bounds.midX - 16, y: bounds.midY - 9.5, width: 32, height: 19)
        let path = NSBezierPath(roundedRect: track, xRadius: 9.5, yRadius: 9.5)
        p.border.setFill()
        path.fill()
        p.accent.withAlphaComponent(progress).setFill()
        path.fill()
        p.stock.withAlphaComponent(isHighlighted ? 0.8 : 1).setFill()
        NSBezierPath(ovalIn: NSRect(x: track.minX + 3 + progress * 13, y: track.minY + 3, width: 13, height: 13)).fill()
    }
}
