import SwiftUI

struct CompletionItem {
    let value, title, detail, icon: String
    var disabled = false
    var status = ""

    init(_ value: String, _ detail: String, _ icon: String, title: String? = nil,
         disabled: Bool = false, status: String = "") {
        self.value = value
        self.title = title ?? (value.hasPrefix("/") ? String(value.dropFirst()) : value)
        self.detail = detail
        self.icon = icon
        self.disabled = disabled
        self.status = status
    }
}

struct ChoiceList: View {
    let items: [CompletionItem]
    let selected: Int
    let theme: DesktopAppearance
    let action: (Int, Bool) -> Void
    var feedback: String
    var preview: Bool

    private func row(_ index: Int) -> some View {
        let p = theme.palette
        let item = items[index]
        return HStack(spacing: 9) {
            Image(systemName: item.icon).font(.system(size: 15)).frame(width: 20)
                .foregroundStyle(Color(nsColor: p.accent))
            Text(item.title).fontWeight(.medium).layoutPriority(1)
            Text(item.detail).foregroundStyle(Color(nsColor: p.secondary))
            Spacer(minLength: 0)
            Text(item.status).font(.system(size: 12)).foregroundStyle(Color(nsColor: p.muted))
        }
        .lineLimit(1).padding(.horizontal, 9).frame(height: 32)
        .background {
            if index == selected {
                RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous)
                    .fill(Color(nsColor: p.picked))
            }
        }
        .opacity(item.disabled ? 0.58 : 1)
        .contentShape(Rectangle())
        .modifier(GlassFeedback(motion: theme.animatesControls, radius: GlassMetrics.controlRadius))
        .onTapGesture(count: 2) { action(index, true) }
        .onTapGesture { action(index, false) }
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(index == selected ? [.isSelected, .isButton] : .isButton)
        .accessibilityLabel(item.value + " " + item.detail)
        .accessibilityAction { action(index, false) }
        .disabled(item.disabled)
    }

    var body: some View {
        let p = theme.palette
        HStack(spacing: 8) {
            if preview, items.indices.contains(selected) {
                VStack(alignment: .leading, spacing: 6) {
                    Image(systemName: items[selected].icon).foregroundStyle(Color(nsColor: p.accent))
                    Text(items[selected].title).lineLimit(3)
                    Text(items[selected].detail).font(.caption).foregroundStyle(Color(nsColor: p.secondary))
                }.frame(width: 144)
            }
            VStack(spacing: 0) {
                if items.isEmpty { Text(feedback).foregroundStyle(Color(nsColor: p.secondary)) }
                ForEach(items.indices, id: \.self) { index in
                    row(index)
                }
            }
        }
        .font(.system(size: 13)).foregroundStyle(Color(nsColor: p.ink))
        .environment(\.colorScheme, theme.isDark ? .dark : .light)
    }
}

struct ReferenceTabs: View {
    static let keys = ["file", "m", "chat", "git", "int", "ssh", "s"]
    static let labels = ["文件", "模型", "会话", "Git", "集成", "SSH", "密钥"]
    static let icons = ["doc", "shippingbox", "bubble.left", "arrow.triangle.branch", "puzzlepiece", "terminal", "key"]
    let theme: DesktopAppearance
    let selected: Int
    let pick: (Int) -> Void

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
                    .foregroundStyle(Color(nsColor: i == selected ? theme.palette.accent : theme.palette.secondary))
                    .background {
                        if i == selected { Capsule().fill(Color(nsColor: theme.palette.picked)) }
                    }
                }
                .buttonStyle(GlassPress(motion: theme.animatesControls))
                .help(Self.labels[i]).accessibilityLabel(Self.labels[i])
            }
        }
    }
}
