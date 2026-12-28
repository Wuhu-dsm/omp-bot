import AppKit
import QuartzCore

@MainActor
final class WindowFrameClock {
    typealias Step = @MainActor (CFTimeInterval, TimeInterval) -> Void

    private weak var window: NSWindow?
    private var invalidate: (() -> Void)?
    var isRunning: Bool { invalidate != nil }

    isolated deinit { stop() }

    func stop() {
        invalidate?()
        invalidate = nil
        window = nil
    }

    func start(in window: NSWindow?, _ step: @escaping Step) {
        if isRunning, self.window === window { return }
        stop()
        self.window = window
        if #available(macOS 14.0, *), let window, window.isVisible {
            let receiver = Receiver(step)
            let link = window.displayLink(target: receiver, selector: #selector(Receiver.frame))
            link.add(to: .main, forMode: .common)
            invalidate = { link.invalidate() }
        } else {
            // An offscreen window gets no display callbacks. macOS 13 also needs a timer.
            let interval = 1 / Double(max(1, window?.screen?.maximumFramesPerSecond ?? 60))
            let timer = Timer(timeInterval: interval, repeats: true) { _ in
                MainActor.assumeIsolated { step(CACurrentMediaTime(), interval) }
            }
            RunLoop.main.add(timer, forMode: .common)
            invalidate = { timer.invalidate() }
        }
    }

    // The run loop retains the link and its target. Keep the owner outside that chain.
    @available(macOS 14.0, *)
    @MainActor
    private final class Receiver: NSObject {
        let step: Step
        init(_ step: @escaping Step) { self.step = step }

        @objc func frame(_ link: CADisplayLink) {
            step(link.targetTimestamp, link.duration)
        }
    }
}
