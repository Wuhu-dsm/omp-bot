import SwiftUI
import OmpClient

extension QueueItem {
    var canAdvance: Bool {
        mode == .followUp && chips?.contains(where: { $0.reference?.grant != nil }) != true
    }
}

struct QueueCard: View {
    let rows: [QueueItem]
    let collapsed, busy: Bool
    let editing: QueueItem?
    let palette: Palette
    let theme: DesktopAppearance
    let isDark, motion: Bool
    let retry: Bool
    let act: (Operation, String?) -> Void

    enum Operation { case toggle, advance, edit, remove, cancel, retry }

    private func button(_ title: String, _ symbol: String, _ operation: Operation, _ id: String?) -> some View {
        Button { act(operation, id) } label: {
            Image(systemName: symbol).font(.system(size: 13, weight: .medium))
                .frame(width: 28, height: 28)
        }
        .help(title).accessibilityLabel(title)
        .buttonStyle(GlassPress(motion: motion))
        .disabled(busy)
    }

    private var header: some View {
        HStack(spacing: 8) {
            Text(editing == nil ? "待发消息" : "编辑待发消息").font(.glass(.labelStrong))
            if let editing {
                if editing.images > 0 { Text("已有 \(editing.images) 张图片，可继续添加").foregroundStyle(.secondary) }
                Spacer()
                button("取消编辑", "xmark", .cancel, nil)
            } else {
                Text(String(rows.count)).font(.glass(.captionStrong))
                    .padding(.horizontal, 7).padding(.vertical, 2)
                    .background {
                        if theme.usesGlass { Capsule().systemGlass() }
                        else { Capsule().fill(Color(nsColor: palette.picked)) }
                    }
                Text(rows.first?.mode == .steer ? "本轮插话" : "当前轮次结束后发送")
                    .foregroundStyle(Color(nsColor: palette.secondary))
                Spacer()
                button(collapsed ? "展开待发消息" : "折叠待发消息", collapsed ? "chevron.up" : "chevron.down", .toggle, nil)
            }
        }.lineLimit(1).frame(height: 34)
    }

    private func row(_ item: QueueItem) -> some View {
        HStack(spacing: 4) {
            if ProtectedPaste.matches(item.text) {
                Text("含敏感内容").lineLimit(1)
            } else if let chips = item.chips, !chips.isEmpty {
                QueuePrompt(content: PromptComposition(text: item.text, chips: chips), theme: theme,
                            ink: palette.ink, glass: theme.usesGlass)
                    .frame(maxWidth: .infinity).frame(height: 24)
            } else {
                Text(item.text).lineLimit(1).truncationMode(.tail)
            }
            Spacer(minLength: 2)
            if item.images > 0 {
                Label(String(item.images), systemImage: "photo").font(.glass(.caption)).foregroundStyle(.secondary)
            }
            if item.mode == .steer { Text("插话").font(.glass(.caption)).foregroundStyle(.secondary) }
            let advance = item.mode == .followUp && !item.canAdvance ? "含保护引用，需等当前轮次结束后发送" : "提前发送"
            button(advance, "arrow.up.to.line", .advance, item.id).disabled(!item.canAdvance)
            button("编辑", "pencil", .edit, item.id)
            button("撤回", "trash", .remove, item.id)
        }
        .frame(height: 32)
        .accessibilityElement(children: .contain)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if retry {
                Button { act(.retry, nil) } label: {
                    Label(busy ? "正在重试…" : "重新发送", systemImage: "arrow.clockwise")
                        .padding(.horizontal, 10).frame(height: 30)
                }
                .disabled(busy)
                .buttonStyle(GlassPress(motion: motion))
                .help("重新发送失败的消息（F5 或 ⌥ R）")
            }
            if !rows.isEmpty {
                header
                if !collapsed && editing == nil {
                    ScrollView(.vertical) {
                        VStack(spacing: 0) {
                            ForEach(rows) { item in row(item) }
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.horizontal, 12)
        .font(.glass(.label))
        .foregroundStyle(Color(nsColor: palette.ink))
        .environment(\.colorScheme, isDark ? .dark : .light)
    }
}

/// Keep the same TextKit placeholders as the editable draft, within a single queue row.
private struct QueuePrompt: NSViewRepresentable {
    let content: PromptComposition
    let theme: DesktopAppearance
    let ink: NSColor
    let glass: Bool

    final class Line: NSTextView {
        let badges = InlineBadges()
        override var intrinsicContentSize: NSSize { NSSize(width: NSView.noIntrinsicMetric, height: 24) }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }

        override func layout() {
            super.layout()
            guard let layoutManager, let textContainer, bounds.width > 1 else { return }
            textContainer.containerSize = NSSize(width: bounds.width, height: 24)
            layoutManager.ensureLayout(for: textContainer)
            badges.position(in: self, layout: layoutManager, container: textContainer, clipped: true)
        }
    }

    func makeNSView(context: Context) -> Line {
        let container = NSTextContainer()
        let layout = NSLayoutManager()
        let storage = NSTextStorage()
        storage.addLayoutManager(layout)
        layout.addTextContainer(container)
        container.lineFragmentPadding = 0
        container.maximumNumberOfLines = 1
        container.lineBreakMode = .byTruncatingTail
        let line = Line(frame: .zero, textContainer: container)
        line.isEditable = false
        line.isSelectable = false
        line.isVerticallyResizable = false
        line.drawsBackground = false
        line.textContainerInset = .zero
        layout.delegate = line.badges
        return line
    }

    func updateNSView(_ view: Line, context: Context) {
        guard let layout = view.layoutManager else { return }
        let span = PromptChips.presentation(content)
        let paragraph = NSMutableParagraphStyle()
        // Keep the title baseline and the full capsule inside the 24 pt queue row.
        paragraph.minimumLineHeight = GlassBadge.inlineHeight
        paragraph.maximumLineHeight = GlassBadge.inlineHeight
        paragraph.lineBreakMode = .byTruncatingTail
        span.addAttributes([.font: theme.font(.label), .foregroundColor: ink, .paragraphStyle: paragraph],
                           range: NSRange(location: 0, length: span.length))
        view.textStorage?.setAttributedString(span)
        view.badges.update(in: view, ranges: PromptChips.ranges(span), theme: theme, layout: layout)
        view.needsLayout = true
    }
}
