import AppKit
import CoreVideo
import QuartzCore

@MainActor
final class WindowFrameClock: NSObject {
    typealias Step = @MainActor (CFTimeInterval, TimeInterval) -> Void

    private weak var window: NSWindow?
    private var step: Step?
    private var invalidate: (() -> Void)?
    private var onscreen = false
    var isRunning: Bool { invalidate != nil }

    isolated deinit { stop() }

    func stop() {
        NotificationCenter.default.removeObserver(self)
        invalidate?()
        invalidate = nil
        window = nil
        step = nil
    }

    func start(in window: NSWindow?, _ step: @escaping Step) {
        if isRunning, self.window === window, onscreen == (window?.isVisible == true) { return }
        stop()
        self.window = window
        self.step = step
        if let window {
            let center = NotificationCenter.default
            center.addObserver(self, selector: #selector(bindDisplay), name: NSWindow.didChangeScreenNotification,
                               object: window)
            center.addObserver(self, selector: #selector(bindDisplay),
                               name: NSApplication.didChangeScreenParametersNotification, object: nil)
        }
        bindDisplay()
    }

    @objc private func bindDisplay() {
        guard let step else { return }
        invalidate?()
        let screen = window?.screen
        let fps = max(1, screen?.maximumFramesPerSecond ?? 60)
        let interval = 1 / Double(fps)
        onscreen = window?.isVisible == true
        if let window, onscreen {
            if #available(macOS 14.0, *) {
                let receiver = Receiver(step)
                let link = window.displayLink(target: receiver, selector: #selector(Receiver.frame))
                let rate = Float(fps)
                link.preferredFrameRateRange = CAFrameRateRange(minimum: rate, maximum: rate, preferred: rate)
                link.add(to: .main, forMode: .common)
                invalidate = { link.invalidate() }
                return
            } else if let screen, let stop = legacyLink(screen: screen, interval: interval, step: step) {
                invalidate = stop
                return
            }
        }

        // Offscreen windows have no display callbacks.
        let timer = Timer(timeInterval: interval, repeats: true) { _ in
            MainActor.assumeIsolated { step(CACurrentMediaTime(), interval) }
        }
        RunLoop.main.add(timer, forMode: .common)
        invalidate = { timer.invalidate() }
    }

    // On macOS 13, coalesce display pulses instead of queuing stale ticks on the UI thread.
    @available(macOS, deprecated: 14.0, message: "Use NSWindow.displayLink")
    private func legacyLink(screen: NSScreen, interval: TimeInterval, step: @escaping Step) -> (() -> Void)? {
        var link: CVDisplayLink?
        guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID,
              CVDisplayLinkCreateWithCGDisplay(id, &link) == kCVReturnSuccess, let link else { return nil }
        let pulse = DispatchSource.makeUserDataAddSource(queue: .main)
        pulse.setEventHandler { step(CACurrentMediaTime(), interval) }
        pulse.activate()
        guard CVDisplayLinkSetOutputHandler(link, { @Sendable _, _, _, _, _ in
            pulse.add(data: 1)
            return kCVReturnSuccess
        }) == kCVReturnSuccess, CVDisplayLinkStart(link) == kCVReturnSuccess else {
            pulse.cancel()
            return nil
        }
        return {
            pulse.cancel()
            CVDisplayLinkStop(link)
        }
    }

    // The run loop retains the link and its target. Keep the owner outside that chain.
    @available(macOS 14.0, *)
    @MainActor
    private final class Receiver: NSObject {
        let step: Step
        init(_ step: @escaping Step) { self.step = step }

        @objc func frame(_ link: CADisplayLink) {
            step(link.targetTimestamp, link.targetTimestamp - link.timestamp)
        }
    }
}
