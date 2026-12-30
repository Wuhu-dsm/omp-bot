import AppKit
import OmpClient

/// One deadline per active window. Service polls and view redraws do not count as progress.
final class ConnectionLine: Plane {
    let title = caption()
    private let spinner = NSProgressIndicator()
    private var deadline: ContinuousClock.Instant?
    private var progress: Progress?
    private var wake: Task<Void, Never>?
    private struct Progress: Equatable {
        let run: Run
        let bytes: Int
        let sequence: Int
    }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isDisplayedWhenStopped = false
        isHidden = true
        install(spinner, title)
    }

    required init?(coder: NSCoder) { nil }

    func update(_ run: Run?, bytes: Int, sequence: Int = 0, now: ContinuousClock.Instant = .now) {
        let next = run.flatMap { $0.state.inFlight ? Progress(run: $0, bytes: bytes, sequence: sequence) : nil }
        if next != progress {
            progress = next
            wake?.cancel()
            deadline = next == nil ? nil : now.advanced(by: .seconds(60))
            if let deadline {
                wake = Task { [weak self] in
                    do { try await Task.sleep(until: deadline, clock: .continuous) }
                    catch { return }
                    guard self?.deadline == deadline else { return }
                    self?.update(run, bytes: bytes, sequence: sequence)
                }
            }
        }
        let summary = run?.state == .completed ? run?.maintenanceStatus : nil
        let show = summary != nil || (deadline.map { now >= $0 } ?? false)
        guard show == isHidden || show && !title.stringValue.isEmpty else { return }
        isHidden = !show
        if let summary {
            if title.stringValue == summary { return }
            title.stringValue = summary
            spinner.stopAnimation(nil)
        } else if show, let run {
            title.stringValue = run.state.label + " · 已有 60 秒未收到新进展"
            spinner.startAnimation(nil)
        } else {
            title.stringValue = ""
            spinner.stopAnimation(nil)
        }
        superview?.superview?.needsLayout = true
    }

    override func layout() {
        super.layout()
        spinner.place(6, 5, 14, 14)
        title.place(27, 3, bounds.width - 34, 18)
    }
}
