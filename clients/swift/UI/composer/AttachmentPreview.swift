import SwiftUI
import OmpClient

/// A frozen excerpt from one prompt. Never dereference a path, session, or secret.
final class AttachmentPreview: NSPanel {
    enum Change { case save, expand }
    typealias Apply = (Change, String) -> Void

    let field = NSTextView()
    let done, expand, dismiss: Action
    override var canBecomeKey: Bool { true }

    init(_ theme: DesktopAppearance, text: String, label: String, reference: PromptReference? = nil,
         apply: Apply? = nil) {
        let editable = apply != nil && reference == nil
        let body = reference?.safeTitle ?? text
        let heading = reference.map { $0.caption + "引用" } ??
            String(label.dropFirst().dropLast()).replacingOccurrences(of: "#", with: "")
        let symbol = reference?.symbol ?? (label.hasPrefix("〔文档") ? "doc.text" : "doc.on.clipboard")
        let width: CGFloat = reference == nil ? 510 : 358
        let height: CGFloat = reference == nil ? 366 : 170
        done = Action(theme, "保存", text: "保存", style: .primary)
        expand = Action(theme, "展开到输入框", icon: "arrow.up.left.and.arrow.down.right", text: "展开到输入框", style: .accent)
        let cancel = editable ? "取消" : "关闭"
        dismiss = Action(theme, cancel, text: cancel, style: .subtle)
        super.init(contentRect: .init(x: 0, y: 0, width: width, height: height),
                   styleMask: .borderless, backing: .buffered, defer: true)
        title = heading
        appearance = NSAppearance(named: theme.isDark ? .darkAqua : .aqua)
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        let p = theme.palette, surface = Panel(theme, .notice)
        contentView = surface
        let badge = NSHostingView(rootView: GlassBadge(title: heading, symbol: symbol, palette: p, glass: theme.usesGlass))
        // Give the symbol and the CJK title the same rounding allowance as inline chips.
        let headerWidth = ceil(badge.intrinsicContentSize.width) + 4
        badge.matchContainer()
        badge.place(16, 14, headerWidth, 27)
        let note = caption(reference == nil ? "\(PasteStyle.lines(body)) 行" : "仅引用")
        note.textColor = p.secondary
        note.font = theme.font(.caption)
        note.alignment = .right
        note.place(badge.frame.maxX + 8, 20, width - badge.frame.maxX - 28, 18)
        let background = NSHostingView(rootView: GlassInset(palette: p))
        background.matchContainer()
        background.place(16, 52, width - 32, height - 112)
        let scroll = NSScrollView(frame: background.frame.insetBy(dx: 3, dy: 4))
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        field.frame = scroll.bounds
        field.isEditable = editable
        field.isRichText = false
        field.allowsUndo = editable
        field.drawsBackground = false
        field.textColor = p.ink
        field.insertionPointColor = p.accent
        field.font = theme.font(.body)
        field.textContainerInset = NSSize(width: 5, height: 6)
        field.isVerticallyResizable = true
        field.autoresizingMask = [.width]
        field.textContainer?.widthTracksTextView = true
        field.setAccessibilityLabel(heading)
        field.string = body
        scroll.documentView = field
        surface.install(badge, note, background, scroll, dismiss)
        dismiss.place(width - (editable ? 152 : 80), height - 46, 64, 30)
        let dismissGlass = GlassHost(theme, radius: dismiss.radius)
        dismissGlass.frame = dismiss.frame
        surface.addSubview(dismissGlass, positioned: .below, relativeTo: dismiss)
        dismiss.keyEquivalent = "\u{1b}"
        dismiss.keyEquivalentModifierMask = []
        dismiss.perform = { [weak self] in self?.cancelOperation(nil) }
        guard editable, let apply else { return }
        surface.install(done, expand)
        done.place(width - 80, height - 46, 64, 30)
        done.keyEquivalent = "\r"
        done.keyEquivalentModifierMask = .command
        expand.place(16, height - 46, 128, 30)
        for (button, action) in [(done, Change.save), (expand, .expand)] {
            button.perform = { [weak self] in
                guard let self, !field.hasMarkedText() else { return }
                let value = field.string
                guard action == .expand || !value.isEmpty else {
                    note.stringValue = "空文本请展开或删除标签"
                    note.textColor = p.error
                    return
                }
                guard value == body || !ProtectedPaste.matches(value) else {
                    note.stringValue = "请在输入框中粘贴敏感内容"
                    note.textColor = p.error
                    return
                }
                cancelOperation(nil)
                apply(action, value)
            }
        }
    }

    override func cancelOperation(_ sender: Any?) { sheetParent?.endSheet(self) }

    func show(in parent: NSWindow) {
        let initial = parent.firstResponder
        parent.beginSheet(self) { [weak parent, weak initial] _ in
            if let initial { parent?.makeFirstResponder(initial) }
        }
        makeFirstResponder(field)
    }
}

extension TranscriptDocument {
    func openChip(_ range: NSRange) {
        guard let window, let row = blocks.firstIndex(where: { $0.chips.contains(range) }),
              let line = blocks[row].prompt, let slot = textStorage?.attribute(PromptChips.attribute,
                  at: range.location, effectiveRange: nil) as? Int, line.chips.indices.contains(slot) else { return }
        let chip = line.chips[slot]
        if let image = chip.imageIndex {
            let indices = line.imageIndices.isEmpty ? Array(line.images.indices) : line.imageIndices
            guard let index = indices.firstIndex(of: image), row > 0, blocks[row-1].kind == .media,
                  blocks[row-1].id == line.id else { return }
            blocks[row-1].rich?.openImage(at: index)
        } else if let source = Range(chip.range, in: line.text) {
            let excerpt = chip.reference == nil ? String(line.text[source]) : ""
            badges.present(AttachmentPreview(theme, text: excerpt, label: chip.label, reference: chip.reference), window)
        }
    }
}
