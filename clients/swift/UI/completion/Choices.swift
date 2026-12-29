import SwiftUI

struct ChoiceList: View {
    let items: [CompletionItem]
    let selected: Int
    let palette: Palette
    let motion: Bool
    let action: (Int, Bool) -> Void
    var feedback: String
    var references: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private func row(_ index: Int) -> some View {
        let p = palette
        let item = items[index]
        let content = HStack(spacing: 9) {
            Image(systemName: item.icon).font(.system(size: CommandMenu.iconSize)).frame(width: 20)
                .foregroundStyle(Color(nsColor: p.accent))
            Text(item.title).fontWeight(.medium).layoutPriority(1)
            Text(item.detail).foregroundStyle(Color(nsColor: p.secondary)).truncationMode(.middle)
            Spacer(minLength: 0)
            if !item.context.isEmpty {
                Text(item.context).monospacedDigit().frame(minWidth: 52, alignment: .trailing)
                    .font(.system(size: 12)).foregroundStyle(Color(nsColor: p.muted))
            }
            if !item.status.isEmpty {
                Text(item.status).monospacedDigit().frame(minWidth: item.context.isEmpty ? 0 : 74, alignment: .trailing)
                    .font(.system(size: 12)).foregroundStyle(Color(nsColor: p.muted))
            }
        }
        .lineLimit(1).padding(.horizontal, 9).frame(height: CommandMenu.rowHeight)
        .opacity(item.disabled ? 0.58 : 1)
        .contentShape(Rectangle())
        .modifier(GlassFeedback(motion: motion, radius: GlassMetrics.controlRadius))
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(index == selected ? [.isSelected, .isButton] : .isButton)
        .accessibilityLabel([item.title, item.detail, item.context, item.status].filter { !$0.isEmpty }.joined(separator: " "))
        .accessibilityAction { action(index, false) }
        .disabled(item.disabled)
        return Group {
            if references {
                content.onTapGesture { action(index, false) }
            } else {
                content.gesture(TapGesture(count: 2).exclusively(before: TapGesture()).onEnded { tap in
                    switch tap {
                    case .first: action(index, true)
                    case .second: action(index, false)
                    }
                })
            }
        }
    }

    var body: some View {
        let p = palette
        VStack(spacing: 0) {
            if items.isEmpty { Text(feedback).foregroundStyle(Color(nsColor: p.secondary)) }
            ForEach(items.indices, id: \.self) { index in row(index) }
        }
        .frame(maxWidth: .infinity)
        .background(alignment: .top) {
            if items.indices.contains(selected) {
                RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous)
                    .fill(Color(nsColor: p.picked))
                    .frame(height: CommandMenu.rowHeight)
                    .offset(y: CGFloat(selected) * CommandMenu.rowHeight)
                    .animation(motion && !reduceMotion ? GlassMotion.selection : nil, value: selected)
                    .allowsHitTesting(false)
            }
        }
        .font(.system(size: 13)).foregroundStyle(Color(nsColor: p.ink))
    }
}

struct ReferenceTabs: View {
    static let keys = SDKEditor.scopes
    static let labels = ["文件", "模型", "会话", "Git", "集成", "SSH", "密钥"]
    static let icons = ["doc", "shippingbox", "bubble.left", "arrow.triangle.branch", "puzzlepiece", "terminal", "key"]
    let palette: Palette
    let motion: Bool
    let selected: Int
    let pick: (Int) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var indicator

    var body: some View {
        HStack(spacing: 2) {
            ForEach(Self.keys.indices, id: \.self) { i in
                Button { pick(i) } label: {
                    ViewThatFits(in: .horizontal) {
                        Label(Self.labels[i], systemImage: Self.icons[i]).fixedSize()
                        Image(systemName: Self.icons[i])
                    }
                    .font(.system(size: 12, weight: .medium))
                    .frame(maxWidth: .infinity, minHeight: 28)
                    .foregroundStyle(Color(nsColor: i == selected ? palette.accent : palette.secondary))
                    .background {
                        if i == selected {
                            Capsule().fill(Color(nsColor: palette.picked))
                                .matchedGeometryEffect(id: "scope", in: indicator)
                        }
                    }
                }
                .buttonStyle(GlassPress(motion: motion))
                .accessibilityAddTraits(i == selected ? .isSelected : [])
                .help(Self.labels[i]).accessibilityLabel(Self.labels[i])
            }
        }
        .animation(motion && !reduceMotion ? GlassMotion.selection : nil, value: selected)
    }
}
