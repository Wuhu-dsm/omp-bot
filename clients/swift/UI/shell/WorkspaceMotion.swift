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
            guard t < 1 else { return to }
            // Critically damped spring, normalized to settle without crossing the frame edge.
            let decay = (1 + 8 * t) * exp(-8 * t)
            let tail = 9 * exp(-8.0)
            return to + (from - to) * (decay - tail) / (1 - tail)
        }
    }

    private var slides = [Axis: Slide]()
    private let clock = WindowFrameClock()

    func stop(except axis: Axis? = nil) {
        slides = slides.filter { $0.key == axis }
        if slides.isEmpty { clock.stop() }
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
        clock.start(in: workspace.window) { [weak self, weak workspace] now, interval in
            guard let self, let workspace else { self?.stop(); return }
            self.step(workspace, now: now, interval: interval)
        }
    }

    private func step(_ workspace: Workspace, now: CFTimeInterval, interval: TimeInterval) {
        for (axis, slide) in slides {
            let start = slide.start ?? (now - interval)
            if slide.start == nil { slides[axis]?.start = start }
            // A late display callback can otherwise skip most of a spring in one layout.
            // Keep the original clock so subsequent frames catch up without restarting it.
            let proposed = slide.value(after: now - start)
            let current = workspace[keyPath: axis]
            let limit = max(abs(slide.to - slide.from) / 3, slide.from.ulp, slide.to.ulp)
            let value = min(current + limit, max(current - limit, proposed))
            if value == slide.to { slides[axis] = nil }
            workspace[keyPath: axis] = value
        }
        if slides.isEmpty { stop() }
    }
}
