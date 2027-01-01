import SwiftUI
import Carbon

@MainActor
enum SystemDictation {
    static func start() -> Bool {
        var command = HICommand()
        command.commandID = OSType(kHICommandStartDictation)
        return ProcessHICommand(&command) == noErr
    }
}

extension Composer {
    private var container: Workspace? {
        guard let workspace = window?.contentView as? Workspace, !workspace.backdrop.coveredByPanel,
              !isHiddenOrHasHiddenAncestor, !covered, !holdingSessionTools, !input.hasMarkedText(),
              window?.attachedSheet == nil else { return nil }
        return workspace
    }

    func presentPermissions(target: String?) {
        guard canInspect, target == send.actionID, let container else { return }
        ComposerPopover.show(for: self, in: container, kind: .permission)
    }

    func dictate(target: String?) {
        guard input.isEditable, target == send.actionID, let container,
              let window, window.isKeyWindow, window.makeFirstResponder(input), window.firstResponder === input,
              !input.hasMarkedText() else { return }
        if !startDictation() {
            ComposerPopover.show(for: self, in: container)
        }
    }
}

/// Read-only guidance for a single composer tool.
final class ComposerPopover: DesktopOverlay {
    enum Kind { case permission, dictation }
    let kind: Kind

    private weak var owner: Composer?
    let panel: Panel
    private let look: DesktopAppearance
    private lazy var host = NSHostingView(rootView: contents())
    private let scroll = NSScrollView()
    private let original: Composer.PasteLocation

    static func show(for editor: Composer, in workspace: Workspace, kind: Kind = .dictation) {
        workspace.completions.dismiss()
        let popup = ComposerPopover(editor, kind: kind)
        editor.popover = popup
        workspace.composerPopup = popup
        popup.frame = workspace.bounds
        popup.autoresizingMask = [.width, .height]
        workspace.install(popup)
        popup.layoutSubtreeIfNeeded()
        popup.panel.reveal(fromBelow: popup.panel.frame.minY < editor.convert(editor.bounds, to: popup).minY,
                           origin: 0.77)
        editor.window?.makeFirstResponder(popup)
        NSAccessibility.post(element: popup, notification: .created)
    }

    private init(_ editor: Composer, kind: Kind) {
        owner = editor
        self.kind = kind
        look = editor.theme
        original = editor.pasteLocation()
        panel = Panel(editor.theme, kind == .permission ? .compactTool : .info)
        super.init(frame: .zero)
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel(kind == .permission ? "工具权限" : "系统听写")
        install(panel)
        // This surface measures its content, unlike a host constrained to a fixed tray.
        host.sizingOptions = [.intrinsicContentSize]
        if #available(macOS 13.3, *) { host.safeAreaRegions = [] }
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.documentView = host
        panel.install(scroll)
    }

    required init?(coder: NSCoder) { nil }

    override var acceptsFirstResponder: Bool { true }

    private func contents() -> ComposerPopupContent {
        ComposerPopupContent(look: look, permission: kind == .permission ? owner?.permission : nil,
                             dismiss: { [weak self] in self?.close() })
    }

    func apply() {
        guard owner != nil else { return }
        panel.apply()
        host.rootView = contents()
        needsLayout = true
    }

    func close(restore: Bool = true) {
        guard let workspace = superview as? Workspace else { return }
        workspace.composerPopup = nil
        if let owner {
            owner.popover = nil
            if restore && !owner.covered && owner.input.isEditable && !owner.isHiddenOrHasHiddenAncestor {
                if window?.makeFirstResponder(owner.input) == true && owner.inputVersion == original.version &&
                    owner.input.selectedRange() != original.range {
                    owner.input.setSelectedRange(original.range)
                }
            }
        }
        removeFromSuperview()
    }

    override func mouseDown(with event: NSEvent) {
        if !panel.frame.contains(convert(event.locationInWindow, from: nil)) { close() }
    }

    func handle(_ event: NSEvent) -> Bool {
        guard event.keyCode == 53 else { return false }
        close()
        return true
    }

    override func layout() {
        super.layout()
        guard let owner, owner.window === window else { return }
        let tray = owner.convert(owner.bounds, to: self)
        let width = min(bounds.width - 32, kind == .permission ? 256 : DesktopMetrics.infoWidth)
        let ideal = ceil(host.intrinsicContentSize.height)
        let leading = tray.maxX - width
        let x = min(bounds.width - width - 16, max(16, leading))
        let above = tray.minY - 8 - 44
        let below = bounds.height - 8 - (tray.maxY + 8)
        let down = below >= ideal && !owner.location.isHidden || above < ideal && below > above
        let height = min(ideal, max(0, down ? below : above))
        panel.place(x, down ? tray.maxY + 8 : tray.minY - 8 - height, width, height)
        scroll.frame = panel.bounds
        host.place(0, 0, width, ideal)
    }
}

private struct ComposerPopupContent: View {
    let look: DesktopAppearance
    let permission: ComposerPermission?
    let dismiss: () -> Void
    private var p: Palette { look.palette }
    private var motion: Bool { look.animatesControls }

    var body: some View {
        VStack(alignment: .leading, spacing: DesktopMetrics.infoGap) {
            HStack(spacing: 8) {
                NianGaoSymbol(permission?.icon ?? .microphone, look, size: 18)
                Text(permission?.title ?? "系统听写").font(.desktop(permission == nil ? .title : .labelStrong))
                Spacer()
                Button(action: dismiss) { NianGaoSymbol(.close, look, size: 16) }
                    .buttonStyle(DesktopButtonStyle(palette: p, motion: motion, kind: .close))
                    .accessibilityLabel("关闭")
            }
            Text(permission?.detail ?? "你可以在「编辑」菜单选择「开始听写」，或前往「系统设置」中的「键盘」打开听写。")
                .font(.desktop(permission == nil ? .body : .caption)).lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, 4)
            if permission == nil {
                Button("返回输入框", action: dismiss)
                    .buttonStyle(DesktopButtonStyle(palette: p, motion: motion, kind: .secondary, fullWidth: true))
            }
        }
        .padding(permission == nil ? DesktopMetrics.infoInset : 16)
        .frame(maxWidth: permission == nil ? DesktopMetrics.infoWidth : 256)
        .fixedSize(horizontal: false, vertical: true)
        .foregroundStyle(Color(nsColor: p.ink))
        .environment(\.colorScheme, look.isDark ? .dark : .light)
    }
}
