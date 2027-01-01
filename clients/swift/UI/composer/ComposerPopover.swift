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
              !isHiddenOrHasHiddenAncestor, !covered, input.isEditable, !input.hasMarkedText(),
              window?.attachedSheet == nil else { return nil }
        return workspace
    }

    func presentAdditions() {
        guard examples.isEnabled, let menu = examples.menu else { return }
        guard let container else {
            if !(window?.contentView is Workspace) { examples.presentMenu() }
            return
        }
        ComposerPopover.show(.add(menu), for: self, in: container)
    }

    func presentPermissions(target: String?, revoke: (() -> Void)?) {
        guard expanded, target == send.actionID, let container else { return }
        ComposerPopover.show(.permissions(attachments.project, revoke), for: self, in: container)
    }

    func dictate(target: String?) {
        guard expanded, target == send.actionID, let container,
              let window, window.isKeyWindow, window.makeFirstResponder(input), window.firstResponder === input,
              !input.hasMarkedText() else { return }
        if !startDictation() {
            ComposerPopover.show(.dictation, for: self, in: container)
        }
    }
}

/// A single transient surface owns keyboard input. The menu entries remain the
/// same AppKit actions used by the responder chain and accessibility commands.
final class ComposerPopover: DesktopOverlay {
    enum Content {
        case add(NSMenu), permissions(Bool, (() -> Void)?), dictation
        var menu: NSMenu? {
            if case let .add(menu) = self { return menu }
            return nil
        }
    }

    private weak var owner: Composer?
    let content: Content
    let panel: Panel
    private let look: DesktopAppearance
    private lazy var host = NSHostingView(rootView: contents())
    private var selection: Int?
    private var indices: [Int] {
        guard let menu = content.menu else { return [] }
        return menu.items.indices.filter { !menu.items[$0].isSeparatorItem && menu.items[$0].isEnabled }
    }

    static func show(_ content: Content, for editor: Composer, in workspace: Workspace) {
        workspace.completions.dismiss()
        let popup = ComposerPopover(editor, content)
        editor.popover = popup
        workspace.composerPopup = popup
        if editor.expanded { editor.anchor = popup }
        if content.menu != nil { editor.examples.rotate(open: true) }
        popup.frame = workspace.bounds
        popup.autoresizingMask = [.width, .height]
        workspace.install(popup)
        popup.layoutSubtreeIfNeeded()
        popup.panel.reveal(fromBelow: popup.panel.frame.minY < editor.convert(editor.bounds, to: popup).minY)
        editor.window?.makeFirstResponder(popup)
        NSAccessibility.post(element: popup, notification: .created)
    }

    private init(_ editor: Composer, _ content: Content) {
        owner = editor
        look = editor.theme
        self.content = content
        panel = Panel(editor.theme, content.menu == nil ? .info : .menu)
        super.init(frame: .zero)
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel(content.menu == nil ? "输入工具" : "添加附件或插入示例提问")
        install(panel)
        // This surface measures its content, unlike a host constrained to a fixed tray.
        host.sizingOptions = [.intrinsicContentSize]
        if #available(macOS 13.3, *) { host.safeAreaRegions = [] }
        panel.install(host)
    }

    required init?(coder: NSCoder) { nil }

    override var acceptsFirstResponder: Bool { true }

    private func contents() -> ComposerPopupContent {
        ComposerPopupContent(look: look, content: content, selection: selection,
                             dismiss: { [weak self] in self?.close() },
                             pick: { [weak self] in self?.choose($0) })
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
            if content.menu != nil { owner.examples.rotate(open: false) }
            if restore && !owner.covered && owner.input.isEditable && !owner.isHiddenOrHasHiddenAncestor {
                window?.makeFirstResponder(owner.input)
            }
            if owner.anchor === self { owner.anchor = nil }
        }
        removeFromSuperview()
    }

    private func choose(_ index: Int) {
        guard let owner, owner.popover === self, !owner.covered, owner.input.isEditable,
              !owner.input.hasMarkedText(), let menu = content.menu, indices.contains(index) else { return }
        close()
        menu.performActionForItem(at: index)
    }

    override func mouseDown(with event: NSEvent) {
        if !panel.frame.contains(convert(event.locationInWindow, from: nil)) { close() }
    }

    func handle(_ event: NSEvent) -> Bool {
        if event.keyCode == 53 { close(); return true }
        guard content.menu != nil, !indices.isEmpty else { return false }
        switch event.keyCode {
        case 125, 126, 48:
            let rows = indices
            let forward = event.keyCode == 125 || (event.keyCode == 48 && !event.modifierFlags.contains(.shift))
            let current = selection.flatMap { rows.firstIndex(of: $0) } ?? (forward ? -1 : 0)
            selection = rows[(current + (forward ? 1 : -1) + rows.count) % rows.count]
            host.rootView = contents()
            return true
        case 36, 76, 49:
            if let selection { choose(selection) }
            return true
        default: return false
        }
    }

    override func layout() {
        super.layout()
        guard let owner, owner.window === window else { return }
        let tray = owner.convert(owner.bounds, to: self)
        let width = min(bounds.width - 32, content.menu == nil ? DesktopMetrics.infoWidth : 304)
        let height = min(bounds.height - 60, ceil(host.intrinsicContentSize.height))
        let x = min(bounds.width - width - 16, max(16, tray.minX))
        let top = tray.minY - 8 - height
        let below = tray.maxY + 8
        let fits = below + height <= bounds.height - DesktopMetrics.footer - 8
        let welcome = !owner.location.isHidden
        // In a short window the location row can tuck behind the menu. Keep
        // the editor and its actions visible even at the minimum window size.
        let above = top < 44 && welcome ? top + owner.welcomeInset : top
        let y = fits && (welcome || above < 44) ? below : max(44, above)
        panel.place(x, y, width, height)
        host.frame = panel.bounds
    }
}

private struct ComposerPopupContent: View {
    let look: DesktopAppearance
    let content: ComposerPopover.Content
    let selection: Int?
    let dismiss: () -> Void
    let pick: (Int) -> Void
    private var p: Palette { look.palette }
    private var motion: Bool { look.animatesControls }

    var body: some View {
        Group {
            switch content {
            case .add(let menu): additions(menu)
            case .permissions(let project, let revoke):
                info(.shield, title: "工具权限",
                     message: project ? "当前会话在本机项目中工作。需要确认的写入操作会先展示改动，等你决定。" :
                        "需要你确认时，年糕会先展示准备执行的操作。你可以允许这一次，也可以拒绝。",
                     revoke: revoke)
            case .dictation:
                info(.microphone, title: "系统听写",
                     message: "你可以在「编辑」菜单选择「开始听写」，或前往「系统设置」中的「键盘」打开听写。",
                     revoke: nil)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .foregroundStyle(Color(nsColor: p.ink))
        .environment(\.colorScheme, look.isDark ? .dark : .light)
    }

    private func additions(_ menu: NSMenu) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("示例问题").font(.desktop(.captionStrong)).foregroundStyle(Color(nsColor: p.secondary))
                .padding(.horizontal, 12).frame(height: 28)
            ForEach(menu.items.indices, id: \.self) { index in
                let item = menu.items[index]
                if item.isSeparatorItem {
                    Divider().padding(.horizontal, 12).padding(.vertical, 5)
                } else {
                    Button { pick(index) } label: {
                        HStack(spacing: 9) {
                            NianGaoSymbol(item.action == #selector(Composer.chooseAttachments) ? .file : .bubble,
                                         look, size: 16)
                            Text(item.title).font(.desktop(.label)).lineLimit(1)
                        }
                        .padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(Color(nsColor: p.action)).opacity(selection == index ? 1 : 0))
                    }
                    .buttonStyle(DesktopPress(motion: motion, radius: 12, palette: p))
                    .disabled(!item.isEnabled)
                }
            }
        }
        .padding(6).frame(width: 304)
    }

    private func info(_ icon: NianGaoIcon, title: String, message: String, revoke: (() -> Void)?) -> some View {
        VStack(alignment: .leading, spacing: DesktopMetrics.infoGap) {
            HStack(spacing: 8) {
                NianGaoSymbol(icon, look, size: 18)
                Text(title).font(.desktop(.title))
                Spacer()
                Button(action: dismiss) { NianGaoSymbol(.close, look, size: 16) }
                    .buttonStyle(DesktopButtonStyle(palette: p, motion: motion, kind: .close))
                    .accessibilityLabel("关闭")
            }
            Text(message).font(.desktop(.body)).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, 4)
            if let revoke {
                Button("撤销本会话命令许可") { dismiss(); revoke() }
                    .buttonStyle(DesktopButtonStyle(palette: p, motion: motion, kind: .secondary, fullWidth: true))
            }
            Button("返回输入框", action: dismiss)
                .buttonStyle(DesktopButtonStyle(palette: p, motion: motion, kind: .secondary, fullWidth: true))
        }
        .padding(DesktopMetrics.infoInset)
        .frame(width: DesktopMetrics.infoWidth)
    }
}
