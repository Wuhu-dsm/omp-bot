import SwiftUI

/// A single hosting view keeps hover, press and accessibility identity through rail transitions.
final class HeadingHost: NSHostingView<WindowHeading> {
    static func lightsEdge(in window: NSWindow) -> CGFloat {
        [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton]
            .compactMap { window.standardWindowButton($0) }
            .filter { !$0.isHiddenOrHasHiddenAncestor && $0.alphaValue > 0 }
            .map { $0.convert($0.bounds, to: nil).maxX }.max() ?? 0
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let x = convert(point, from: superview).x
        let controls = rootView.expanded ? WindowHeading.toolsWidth : WindowHeading.toolsWidth / 2
        if x > WindowHeading.markWidth && x < bounds.width - controls { return nil }
        return super.hitTest(point)
    }
}

struct WindowHeading: View {
    static let markWidth: CGFloat = 88
    static let toolsWidth: CGFloat = 64
    static let compactWidth: CGFloat = markWidth + 6 + toolsWidth / 2

    let expanded: Bool
    let home, newWindow, toggleSidebar: () -> Void
    private let mark: NSImage
    private let palette: Palette
    private let dark, glass, motion: Bool

    init(_ look: DesktopAppearance, expanded: Bool, home: @escaping () -> Void,
         newWindow: @escaping () -> Void, toggleSidebar: @escaping () -> Void) {
        self.expanded = expanded
        self.home = home
        self.newWindow = newWindow
        self.toggleSidebar = toggleSidebar
        mark = look.wordmark
        palette = look.palette
        dark = look.isDark
        glass = look.usesGlass
        motion = look.animatesControls
    }

    var body: some View {
        GeometryReader { geometry in
            let room = geometry.size.width - Self.compactWidth
            let reveal = min(1, max(0, room / (Self.toolsWidth / 2)))
            HStack(spacing: 0) {
                Button(action: home) {
                    Image(nsImage: mark).resizable().renderingMode(.template)
                        .aspectRatio(contentMode: .fit)
                        .frame(width: 78, height: 24)
                        .foregroundStyle(LinearGradient(colors: [Color(nsColor: palette.ink), Color(nsColor: palette.accent)],
                                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                        .shadow(color: Color(nsColor: palette.chrome).opacity(0.85), radius: 1.5, y: 1)
                        .frame(width: Self.markWidth, height: 30)
                        .contentShape(Rectangle())
                }
                .buttonStyle(HeadingPress(motion: motion))
                .accessibilityLabel("catboy，返回欢迎页").help("返回欢迎页")
                Spacer(minLength: 0)
                HStack(spacing: 0) {
                    tool("macwindow.badge.plus", "打开另一个窗口", newWindow)
                        .opacity(reveal)
                        .frame(width: Self.toolsWidth / 2 * reveal)
                        .clipped()
                        .allowsHitTesting(expanded && reveal == 1)
                        .disabled(!expanded || reveal < 1)
                        .accessibilityHidden(!expanded || reveal < 1)
                    tool("sidebar.left", expanded ? "收起侧边栏" : "展开侧边栏", toggleSidebar)
                }
                .background { surface }
                .shadow(color: Color(nsColor: palette.shadow).opacity(glass ? 0.14 : 0), radius: 3, y: 1)
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
        }
        .foregroundStyle(Color(nsColor: palette.ink))
        .environment(\.colorScheme, dark ? .dark : .light)
    }

    private func tool(_ icon: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 13, weight: .medium))
                .frame(width: Self.toolsWidth / 2, height: 28).contentShape(Rectangle())
        }
        .buttonStyle(HeadingPress(motion: motion))
        .accessibilityLabel(Text(label)).help(Text(label))
    }

    @ViewBuilder private var surface: some View {
        if glass {
            if #available(macOS 26, *) {
                Capsule().fill(.clear).glassEffect(.regular, in: Capsule())
            } else {
                Capsule().fill(.thinMaterial).overlay(Capsule().strokeBorder(Color(nsColor: palette.shine), lineWidth: 0.5))
            }
        } else {
            Capsule().fill(Color(nsColor: palette.control))
                .overlay(Capsule().strokeBorder(Color(nsColor: palette.border), lineWidth: 0.5))
        }
    }
}

private struct HeadingPress: ButtonStyle {
    let motion: Bool
    private var hover = State(initialValue: false)

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(Capsule().fill(.primary.opacity(configuration.isPressed ? 0.17 : hover.wrappedValue ? 0.08 : 0)))
            .scaleEffect(motion && configuration.isPressed ? 0.93 : 1)
            .animation(motion ? .spring(response: 0.24, dampingFraction: 0.78) : nil, value: configuration.isPressed)
            .onHover { hover.wrappedValue = $0 }
    }
}
