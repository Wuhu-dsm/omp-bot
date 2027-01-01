import AppKit
import Combine
import SwiftUI

@MainActor
final class CatboyView: NSView {
    private struct Frame: Hashable {
        let pose: NianGaoPose
        let coat: NianGaoCoat
        let index: Int

        var following: Frame? {
            pose.successor(index).map { Frame(pose: pose, coat: coat, index: $0) }
        }
    }

    private let look: DesktopAppearance
    private let portrait = NianGaoPortrait()
    private let clock = WindowFrameClock()
    private var playback = NianGaoPlayback()
    private var clip: NianGaoClip?
    private var pending: Task<Void, Never>?
    private var requested, shown: Frame?
    private var strip = [Frame]()
    private var decoded = [Frame: CGImage]()
    private var preferences: AnyCancellable?
    private var inside = false
    private var pressed = false

    var headerProgress: CGFloat = 0 {
        didSet {
            guard headerProgress != oldValue else { return }
            applyBackdrop()
            updateRim()
        }
    }

    var pose: NianGaoPose = .idle {
        didSet {
            guard pose != oldValue else { return }
            playback.set(pose, animated: allowsMotion)
            refresh()
        }
    }
    var coat: NianGaoCoat? { didSet { if coat != oldValue { refresh() } } }
    var animated = true { didSet { if animated != oldValue { appearanceChanged() } } }
    var onPress: (() -> Void)? {
        didSet {
            setAccessibilityRole(onPress == nil ? .image : .button)
            setAccessibilityHelp(onPress == nil ? nil : "查看年糕资料")
            window?.invalidateCursorRects(for: self)
        }
    }

    var onDisplayFrame: (@MainActor (CFTimeInterval) -> Void)?
    var isPlaying: Bool { clock.isRunning }
    var canAdvance: Bool { !strip.isEmpty && strip.prefix(2).allSatisfy { decoded[$0] != nil } }
    var frameIndex: Int { playback.frameIndex }
    var displayedPose: NianGaoPose { playback.displayedPose }
    private var allowsMotion: Bool { animated && look.animatesControls }
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { onPress != nil }
    override var focusRingMaskBounds: NSRect { bounds }
    override func drawFocusRingMask() { NSBezierPath(ovalIn: bounds).fill() }

    init(_ look: DesktopAppearance) {
        self.look = look
        super.init(frame: .zero)
        wantsLayer = true
        focusRingType = .exterior
        layer?.masksToBounds = true
        layer?.addSublayer(portrait.layer)
        setAccessibilityElement(true)
        setAccessibilityLabel("年糕")
        setAccessibilityRole(.image)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.activeInKeyWindow, .mouseEnteredAndExited, .cursorUpdate, .inVisibleRect],
                                       owner: self, userInfo: nil))
        preferences = look.objectWillChange.sink { [weak self] in
            Task { @MainActor [weak self] in self?.appearanceChanged() }
        }
        appearanceChanged()
    }

    required init?(coder: NSCoder) { nil }
    deinit { pending?.cancel() }

    func appearanceChanged() {
        if playback.animated != allowsMotion {
            clearBuffer()
            playback.set(pose, animated: allowsMotion)
        }
        applyBackdrop()
        updateRim()
        refresh()
    }

    private func applyBackdrop() {
        let warm = NSColor(srgbRed: 242 / 255, green: 238 / 255, blue: 233 / 255, alpha: 1)
        let background = look.isDark ? NSColor.black :
            (warm.blended(withFraction: headerProgress, of: look.palette.profile) ?? warm)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer?.backgroundColor = background.cgColor
        portrait.backdrop = background.cgColor
        CATransaction.commit()
    }

    private func updateRim(transition: Bool = false) {
        guard let layer else { return }
        let color = look.isDark ? NSColor.white.withAlphaComponent(16 / 255) :
            NSColor(srgbRed: 109 / 255, green: 81 / 255, blue: 37 / 255, alpha: 24 / 255)
        let palette = look.palette
        let strong = inside || pressed || palette.highContrast
        let accent = palette.ink.withAlphaComponent(palette.highContrast ? 0.6 : 0.21)
        let target = (strong ? accent : color).cgColor
        if transition && allowsMotion {
            let fade = CABasicAnimation(keyPath: "borderColor")
            fade.fromValue = layer.presentation()?.borderColor ?? layer.borderColor
            fade.toValue = target
            fade.duration = 0.16
            fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer.add(fade, forKey: "avatarRim")
        } else {
            layer.removeAnimation(forKey: "avatarRim")
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.borderColor = target
        layer.borderWidth = strong ? 1.5 : 1 - headerProgress
        portrait.layer.opacity = pressed ? 0.85 : 1
        CATransaction.commit()
    }

    override func layout() {
        super.layout()
        layer?.cornerRadius = min(bounds.width, bounds.height) / 2
        if let shown {
            portrait.place(shown.pose, index: shown.index, diameter: min(bounds.width, bounds.height))
        }
        refresh()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        let center = NotificationCenter.default
        let events = [NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification,
                      NSWindow.didChangeOcclusionStateNotification, NSWindow.didDeminiaturizeNotification,
                      NSWindow.didMiniaturizeNotification]
        for event in events {
            center.removeObserver(self, name: event, object: nil)
            if let window {
                center.addObserver(self, selector: #selector(refresh), name: event, object: window)
            }
        }
        refresh()
    }

    override func viewDidHide() { super.viewDidHide(); refresh() }
    override func viewDidUnhide() { super.viewDidUnhide(); refresh() }

    @objc private func refresh() {
        let mounted = window != nil && !bounds.isEmpty && !isHiddenOrHasHiddenAncestor
        let visible = mounted && window?.occlusionState.contains(.visible) == true && window?.isMiniaturized == false
        if visible && window?.isKeyWindow == true && playback.animated {
            clock.start(in: window) { [weak self] now, _ in
                guard let self else { return }
                // Let the first pair arrive before starting the action. A cache
                // miss holds the current pose and never advances an unseen frame.
                playback.advance(to: now, focused: canAdvance)
                showFrame()
                onDisplayFrame?(now)
            }
        } else {
            clock.stop()
            playback.advance(to: 0, focused: false)
            if (!visible || window?.isKeyWindow != true) && (inside || pressed) {
                inside = false
                pressed = false
                updateRim()
            }
            guard mounted else { clearBuffer(); return }
            // An inspector can first appear while its window is behind another
            // one. Hold the last frame if available, otherwise load one still.
            if playback.animated, let shown, shown.pose == displayedPose, shown.coat == (coat ?? look.coat) {
                // The layers already hold this pair. Re-decoding just the first
                // frame on resume would reset the paused blend to zero.
                clearBuffer(keeping: shown.index == frameIndex ? shown : nil)
                return
            }
        }
        showFrame()
    }

    private func clearBuffer(keeping current: Frame? = nil) {
        pending?.cancel()
        pending = nil
        requested = nil
        strip.removeAll(keepingCapacity: true)
        if let current {
            decoded = decoded.filter { $0.key == current || $0.key == current.following }
        } else {
            decoded.removeAll(keepingCapacity: true)
        }
        clip = nil
    }

    private func showFrame() {
        let moving = isPlaying
        let frame = Frame(pose: displayedPose, coat: coat ?? look.coat,
                          index: moving ? frameIndex : displayedPose.poster)
        if strip.first != frame || (!moving && strip.count > 1) || (moving && clip == nil) {
            // Plan only at source boundaries. Views share the backing CGImages
            // via NianGaoClip, and each retains at most one short lookahead.
            var plan = [frame]
            if moving {
                while plan.count < NianGaoClip.bufferSize, let last = plan.last {
                    // Keep the next gesture warm without mixing two costumes or poses.
                    plan.append(last.following ?? Frame(pose: playback.returnPose, coat: frame.coat, index: 0))
                }
            }
            if let requested, !plan.contains(requested) { clearBuffer() }
            strip = plan
            decoded = decoded.filter { plan.contains($0.key) }
            if !moving { clip = nil }
        }

        if let current = decoded[frame] {
            let next = strip.count > 1 && strip[1].pose == frame.pose ? decoded[strip[1]] : nil
            portrait.present(current, next: next, phase: moving ? playback.phase : 0)
            if shown != frame || frame.pose == .rest {
                portrait.place(frame.pose, index: frame.index, diameter: min(bounds.width, bounds.height))
            }
            shown = frame
        }
        guard pending == nil, let missing = strip.first(where: { decoded[$0] == nil }) else { return }
        let url = missing.pose.url(look, coat: missing.coat)
        let decoder = clip.flatMap { $0.url == url ? $0 : nil } ?? NianGaoClip.shared(url)
        if moving { clip = decoder }
        requested = missing
        pending = Task { [weak self] in
            do {
                let image = try await decoder.image(at: missing.index)
                guard !Task.isCancelled, let self else { return }
                pending = nil
                requested = nil
                decoded[missing] = image
                showFrame()
            } catch {
                guard !Task.isCancelled, let self else { return }
                clock.stop()
                clearBuffer()
                setAccessibilityHelp(error.localizedDescription)
                portrait.present(look.appIcon, next: nil, phase: 0)
                portrait.layer.frame = bounds
                shown = nil
            }
        }
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        onPress == nil ? nil : super.hitTest(point)
    }

    override func resetCursorRects() {
        if onPress != nil { addCursorRect(bounds, cursor: .pointingHand) }
    }

    override func cursorUpdate(with event: NSEvent) {
        if onPress != nil, window?.attachedSheet == nil,
           window?.contentView?.hitTest(event.locationInWindow) === self { NSCursor.pointingHand.set() }
    }

    override func mouseEntered(with event: NSEvent) {
        guard onPress != nil else { return }
        inside = true
        updateRim(transition: true)
        playback.hover()
        refresh()
    }

    override func mouseExited(with event: NSEvent) {
        inside = false
        updateRim(transition: true)
    }

    override func mouseDown(with event: NSEvent) {
        pressed = true
        updateRim()
    }

    override func mouseDragged(with event: NSEvent) {
        let hit = bounds.contains(convert(event.locationInWindow, from: nil))
        if pressed != hit {
            pressed = hit
            updateRim()
        }
    }

    override func mouseUp(with event: NSEvent) {
        guard pressed else { return }
        pressed = false
        updateRim()
        if bounds.contains(convert(event.locationInWindow, from: nil)) { onPress?() }
    }

    override func keyDown(with event: NSEvent) {
        if let onPress, event.keyCode == 36 || event.keyCode == 49 { onPress() }
        else { super.keyDown(with: event) }
    }

    override func accessibilityPerformPress() -> Bool {
        guard let onPress else { return false }
        onPress()
        return true
    }
}

// Core Animation samples the two adjacent, premultiplied source images.
// Give the upper frame the exact circle backdrop before applying its weight:
// transparent fur then fades to the background instead of leaving a trail.
@MainActor
final class NianGaoPortrait {
    let layer = CALayer()
    private let incoming = CALayer()

    init() {
        layer.minificationFilter = .trilinear
        layer.allowsGroupOpacity = true
        incoming.minificationFilter = .trilinear
        incoming.opacity = 0
        layer.addSublayer(incoming)
    }

    var backdrop: CGColor? {
        didSet {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            incoming.backgroundColor = backdrop
            CATransaction.commit()
        }
    }

    func place(_ pose: NianGaoPose, index: Int, diameter: CGFloat) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.frame = pose.crop(at: index, phase: CGFloat(incoming.opacity), diameter: diameter)
        incoming.frame = layer.bounds
        CATransaction.commit()
    }

    func present(_ image: AnyObject, next: CGImage?, phase: Double) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if layer.contents as AnyObject? !== image { layer.contents = image }
        if incoming.contents as AnyObject? !== next { incoming.contents = next }
        incoming.opacity = next == nil ? 0 : Float(phase)
        CATransaction.commit()
    }
}

struct NianGaoAvatar: View {
    @ObservedObject private var look: DesktopAppearance
    private let pose: NianGaoPose
    private let size: CGFloat
    private let coat: NianGaoCoat?
    private let animated: Bool

    init(_ look: DesktopAppearance, pose: NianGaoPose = .idle, size: CGFloat,
         coat: NianGaoCoat? = nil, animated: Bool = true) {
        self.look = look
        self.pose = pose
        self.size = size
        self.coat = coat
        self.animated = animated
    }

    var body: some View {
        Portrait(look: look, pose: pose, coat: coat, animated: animated)
            .frame(width: size, height: size)
            .allowsHitTesting(false)
    }

    private struct Portrait: NSViewRepresentable {
        let look: DesktopAppearance
        let pose: NianGaoPose
        let coat: NianGaoCoat?
        let animated: Bool

        func makeNSView(context: Context) -> CatboyView { CatboyView(look) }
        func updateNSView(_ view: CatboyView, context: Context) {
            view.animated = animated
            view.coat = coat
            view.pose = pose
        }
    }
}
