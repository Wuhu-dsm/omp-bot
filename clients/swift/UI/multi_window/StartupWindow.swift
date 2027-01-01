import SwiftUI

typealias StartupHost = NSHostingView<StartupArtwork>

extension AppWindow {
    convenience init(launching look: DesktopAppearance) {
        self.init(contentRect: NSRect(x: 0, y: 0, width: 1160, height: 760),
                  styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
                  backing: .buffered, defer: true)
        isReleasedWhenClosed = false
        titlebarAppearsTransparent = true
        titleVisibility = .hidden
        titlebarSeparatorStyle = .none
        minSize = NSSize(width: 640, height: 480)
        backgroundColor = look.palette.stock
        let cover = StartupHost(rootView: StartupArtwork(look: look))
        cover.matchContainer()
        contentView = cover
    }
}

extension ChatWindow {
    /// AppWindow routes key events to its content view. Keep the actual editor
    /// and approval card detached until the first open has finished.
    func revealWorkspace(_ ready: @escaping @MainActor () -> Void) {
        guard let cover = window.contentView as? StartupHost else { return }
        window.backgroundColor = body.look.palette.stock
        window.contentView = body
        if body.state.welcome, body.state.canSend, body.editor.modelReady {
            window.initialFirstResponder = body.editor.input
            window.makeFirstResponder(body.editor.input)
        } else {
            window.makeFirstResponder(nil)
        }
        body.layoutSubtreeIfNeeded()
        guard window.isVisible, body.look.animatesControls, body.state.connected,
              body.state.service?.configured == true, body.state.approval == nil,
              body.state.review == nil, body.error.isHidden else { ready(); return }

        // Let the real window take over the same silhouette. Session focus is
        // restored only after the cover leaves, including on slow displays.
        cover.frame = body.bounds
        cover.autoresizingMask = [.width, .height]
        cover.setAccessibilityHidden(true)
        body.addSubview(cover)
        NSAnimationContext.runAnimationGroup {
            $0.duration = StartupArtwork.fade
            $0.timingFunction = CAMediaTimingFunction(controlPoints: 0.15, 1, 0.4, 1)
            cover.animator().alphaValue = 0
        } completionHandler: {
            MainActor.assumeIsolated {
                cover.removeFromSuperview()
                ready()
            }
        }
    }
}

struct StartupArtwork: View {
    static let fade: TimeInterval = 0.19
    @ObservedObject var look: DesktopAppearance
    var restoring: Bool?
    @Environment(\.accessibilityReduceMotion) private var reduced

    var body: some View {
        let animate = !reduced && look.animatesControls
        ZStack {
            Color(nsColor: look.palette.stock)
            if let restoring {
                StartupSkeleton(look: look, restoring: restoring, animate: animate)
            } else {
                StartupRing(animate: animate)
            }
        }
        .id(animate)
        .ignoresSafeArea()
        .animation(animate ? .timingCurve(0.15, 1, 0.4, 1, duration: Self.fade) : nil, value: restoring)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(restoring == true ? "正在恢复会话" : "正在打开工作区")
    }
}

struct StartupRing: View {
    let animate: Bool
    private final class Spin: ObservableObject {
        @Published var revolving = false
        @Published var arc: Double = 0
    }
    @StateObject private var spin = Spin()
    private let blue = LinearGradient(stops: [
        .init(color: Color(red: 0, green: 130/255, blue: 251/255), location: 0.25),
        .init(color: Color(red: 0, green: 100/255, blue: 224/255), location: 0.7),
        .init(color: Color(red: 0, green: 64/255, blue: 220/255), location: 1)
    ], startPoint: .leading, endPoint: .trailing)

    var body: some View {
        Circle()
            .strokeBorder(blue, style: StrokeStyle(lineWidth: 8, lineCap: .round, dash: [114, 14, 21.36, 14]))
            .frame(width: 60, height: 60)
            .rotationEffect(.degrees(spin.revolving ? -720 : 0))
            .rotationEffect(.degrees(spin.arc))
            .task {
                guard animate else { return }
                let sweep = Animation.timingCurve(0.55, 0, 0.23, 1, duration: 2.5)
                withAnimation(.linear(duration: 2.5).repeatForever(autoreverses: false)) { spin.revolving = true }
                withAnimation(sweep) { spin.arc = -180 }
                // This task controls only the ring. A ready service replaces it immediately.
                do { try await Task.sleep(for: .milliseconds(2500)) } catch { return }
                withAnimation(sweep.repeatForever(autoreverses: false)) { spin.arc = -540 }
            }
    }
}
