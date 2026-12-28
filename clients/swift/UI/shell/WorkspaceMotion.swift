import AppKit

@MainActor
final class WorkspaceMotion {
    typealias Axis = ReferenceWritableKeyPath<Workspace, CGFloat>

    private struct Slide {
        var start: CFTimeInterval?
        let duration: TimeInterval
        let from: CGFloat
        let to: CGFloat

        func value(after elapsed: TimeInterval) -> CGFloat {
            let t = elapsed / duration
            return t >= 1 ? to : to + (from - to) * pow(1 - t, 4)
        }
    }

    private var slides = [Axis: Slide]()
    private var timer: Timer?

    func stop() {
        slides.removeAll()
        timer?.invalidate()
        timer = nil
    }

    func move(_ workspace: Workspace, seconds: TimeInterval, to targets: [(Axis, CGFloat)]) {
        for (axis, target) in targets {
            let value = workspace[keyPath: axis]
            if seconds <= 0 || value == target {
                slides[axis] = nil
                if value != target { workspace[keyPath: axis] = target }
            } else if slides[axis]?.to != target {
                slides[axis] = Slide(duration: seconds, from: value, to: target)
            }
        }
        if slides.isEmpty { stop(); return }
        guard timer == nil else { return }
        let rate = min(120, max(60, workspace.window?.screen?.maximumFramesPerSecond ?? 60))
        let interval = 1 / Double(rate)
        let tick = Timer(timeInterval: interval, repeats: true) { [weak self, weak workspace] timer in
            guard let self, let workspace else { timer.invalidate(); return }
            MainActor.assumeIsolated { self.step(workspace, interval: interval) }
        }
        RunLoop.main.add(tick, forMode: .common)
        timer = tick
    }

    private func step(_ workspace: Workspace, interval: TimeInterval) {
        let now = CACurrentMediaTime()
        for (axis, slide) in slides {
            let start = slide.start ?? (now - interval)
            if slide.start == nil { slides[axis]?.start = start }
            let value = slide.value(after: now - start)
            if value == slide.to { slides[axis] = nil }
            workspace[keyPath: axis] = value
        }
        if slides.isEmpty { stop() }
    }
}
