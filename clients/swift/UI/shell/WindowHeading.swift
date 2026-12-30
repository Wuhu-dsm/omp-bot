import SwiftUI

/// A single hosting view keeps hover, press and accessibility identity through rail transitions.
final class HeadingHost: NSHostingView<WindowHeading> {
    static func lightsEdge(in window: NSWindow) -> CGFloat {
        [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton]
            .compactMap { window.standardWindowButton($0) }
            // AppKit may fade the frame or hide its container without removing the controls.
            .filter { !$0.isHidden }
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

    init(_ workspace: Workspace, expanded: Bool) {
        let look = workspace.look
        self.expanded = expanded
        home = { [weak workspace] in workspace?.onHome?() }
        newWindow = { [weak workspace] in workspace?.onNewWindow?() }
        toggleSidebar = { [weak workspace] in workspace?.toggleSidebar() }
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
                .buttonStyle(GlassPress(motion: motion, radius: 15))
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
        .buttonStyle(GlassPress(motion: motion, radius: 15))
        .accessibilityLabel(Text(label)).help(Text(label))
    }

    @ViewBuilder private var surface: some View {
        if expanded && !glass {
            Capsule().fill(Color(nsColor: palette.hover))
        } else {
            GlassSurface(glass: glass, dark: dark, radius: 14, solid: palette.control, border: palette.border)
        }
    }
}

class TitleStrip: Plane {
    override var mouseDownCanMoveWindow: Bool { true }
}

final class ConversationHeading: TitleStrip {
    private let look: DesktopAppearance
    private let workspace: String
    private let path, tools: GlassHost
    private let theme, art: Action
    private let breadcrumb = caption()
    private var measuredWidth: CGFloat = 0
    private var page = "新建会话"

    func updatePage(_ selected: String?, titles: [String: String]) {
        page = selected.map { titles[$0] ?? "会话 · " + String($0.prefix(8)) } ?? "新建会话"
        window?.title = "catboy · " + page
        updateTitle()
    }

    init(_ look: DesktopAppearance, workspace: String, scenery: SceneryView) {
        self.look = look
        self.workspace = workspace
        theme = Action(look, "切换明暗主题", icon: "moon")
        art = Action(look, "选择风景", style: .feature)
        art.image = Emblem.mountains.image
        path = GlassHost(look, radius: 15)
        tools = GlassHost(look, radius: 15)
        super.init(frame: .zero)
        wantsLayer = true
        install(path, breadcrumb, tools, art, theme)
        scenery.pickerAnchor = art
        theme.perform = { [weak look] in look?.toggleTheme() }
        art.perform = { [weak art, weak scenery] in
            if let art { scenery?.showPicker(from: art) }
        }
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        path.apply(look)
        tools.apply(look)
        art.setAccessibilityValue(look.currentScene?.label ?? "无背景")
        theme.image = symbol(look.isDark ? "sun.max" : "moon", 13)
        for button in [theme, art] { button.needsDisplay = true }
        updateTitle()
    }

    private func updateTitle() {
        let p = look.palette
        let font = look.font(.title)
        let style = NSMutableParagraphStyle()
        style.alignment = .center
        style.lineBreakMode = .byTruncatingMiddle
        let text = NSMutableAttributedString(string: workspace, attributes: [.foregroundColor: p.ink])
        text.append(NSAttributedString(string: "   /   ", attributes: [.foregroundColor: p.faint]))
        text.append(NSAttributedString(string: page, attributes: [.foregroundColor: p.ink]))
        text.addAttributes([.font: font, .paragraphStyle: style], range: NSRange(location: 0, length: text.length))
        breadcrumb.font = font
        breadcrumb.alignment = .center
        breadcrumb.lineBreakMode = .byTruncatingMiddle
        breadcrumb.attributedStringValue = text
        breadcrumb.toolTip = text.string
        // Measure the complete line before AppKit truncation, including the field's side bearings.
        measuredWidth = ceil(text.size().width) + 6
        fitPath(leading: path.frame.minX + 10, top: path.frame.minY)
    }

    func position(width: CGFloat, height: CGFloat, leading: CGFloat, covered: Bool) {
        place(0, 0, width, height)
        var x = width - 15
        for button in [theme, art] {
            x -= 33
            button.place(x, 3, 30, 30)
        }
        tools.place(x - 4, 3, width - x - 11, 30)
        breadcrumb.isHidden = covered
        path.isHidden = covered
        fitPath(leading: leading, top: height > 44 ? 36 : 3)
    }

    private func fitPath(leading: CGFloat, top: CGFloat) {
        let available = tools.frame.minX - leading - 18
        let width = min(measuredWidth, max(0, available))
        path.place(leading - 10, top, width + 20, 30)
        breadcrumb.placeLine(x: leading, centerY: path.frame.midY, width: width)
    }
}
