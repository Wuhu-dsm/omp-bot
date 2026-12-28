import AppKit

@MainActor
final class WorkspaceMotion {
    typealias Axis = ReferenceWritableKeyPath<Workspace, CGFloat>

    private struct Slide {
        let start: CFTimeInterval
        let duration: TimeInterval
        let from: CGFloat
        let to: CGFloat

        func value(at now: CFTimeInterval) -> CGFloat {
            let t = (now - start) / duration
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
        let now = CACurrentMediaTime()
        for (axis, target) in targets {
            let value = workspace[keyPath: axis]
            if seconds <= 0 || value == target {
                slides[axis] = nil
                if value != target { workspace[keyPath: axis] = target }
            } else if slides[axis]?.to != target {
                slides[axis] = Slide(start: now, duration: seconds, from: value, to: target)
            }
        }
        if slides.isEmpty { stop(); return }
        guard timer == nil else { return }
        let rate = min(120, max(60, workspace.window?.screen?.maximumFramesPerSecond ?? 60))
        let tick = Timer(timeInterval: 1 / Double(rate), repeats: true) { [weak self, weak workspace] timer in
            guard let self, let workspace else { timer.invalidate(); return }
            MainActor.assumeIsolated { self.step(workspace) }
        }
        RunLoop.main.add(tick, forMode: .common)
        timer = tick
    }

    private func step(_ workspace: Workspace) {
        let now = CACurrentMediaTime()
        for (axis, slide) in slides {
            let value = slide.value(at: now)
            if value == slide.to { slides[axis] = nil }
            workspace[keyPath: axis] = value
        }
        if slides.isEmpty { stop() }
    }
}
