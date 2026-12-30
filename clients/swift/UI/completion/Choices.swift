import SwiftUI
import OmpClient

extension CompletionItem {
    @MainActor
    init?(mention item: MentionPage.Item) {
        guard let slot = ReferenceTabs.keys.firstIndex(of: item.kind),
              !ProtectedPaste.matches(item.value), !ProtectedPaste.matches(item.title),
              !ProtectedPaste.matches(item.detail) else { return nil }
        self.init(item.value, item.detail, item.directory ? "folder" : ReferenceTabs.icons[slot],
                  title: item.title, status: item.directory ? "进入目录" : item.facts?.price ?? "",
                  context: item.facts?.context ?? "")
        mention = item
    }
}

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
            Image(systemName: item.icon).symbolRenderingMode(.monochrome)
                .font(.system(size: CommandMenu.iconSize)).frame(width: 20)
                .foregroundStyle(Color(nsColor: p.accent))
            Text(item.title).font(.glass(.labelStrong)).layoutPriority(1)
            Text(item.detail).foregroundStyle(Color(nsColor: p.secondary)).truncationMode(.middle)
            Spacer(minLength: 0)
            if !item.context.isEmpty {
                Text(item.context).monospacedDigit().frame(minWidth: 52, alignment: .trailing)
                    .font(.glass(.caption)).foregroundStyle(Color(nsColor: p.muted))
            }
            if !item.status.isEmpty {
                Text(item.status).monospacedDigit().frame(minWidth: item.context.isEmpty ? 0 : 74, alignment: .trailing)
                    .font(.glass(.caption)).foregroundStyle(Color(nsColor: p.muted))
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
                GlassSelection(palette: p)
                    .frame(height: CommandMenu.rowHeight)
                    .offset(y: CGFloat(selected) * CommandMenu.rowHeight)
                    .animation(motion && !reduceMotion ? GlassMotion.selection : nil, value: selected)
                    .allowsHitTesting(false)
            }
        }
        .font(.glass(.label)).foregroundStyle(Color(nsColor: p.ink))
    }
}

struct ReferenceTabs: View {
    static let keys = SDKEditor.scopes
    static let labels = ["文件", "模型", "会话", "Git", "集成", "SSH", "密钥"]
    static let icons = ["doc", "shippingbox", "bubble.left", "arrow.triangle.branch", "puzzlepiece", "terminal", "key"]
    static let height: CGFloat = 34
    let palette: Palette
    let motion: Bool
    let glass: Bool
    let dark: Bool
    let selected: Int
    let typed: String?
    let highlighted: CompletionItem?
    let pick: (Int) -> Void
    let confirm: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorSchemeContrast) private var contrast

    private var selectionFinish: some View {
        let capsule = Capsule()
        let light = Color(nsColor: palette.shine)
        let tint = Color(nsColor: palette.accent)
        let edge = Color(nsColor: palette.line)
        return capsule.fill(
            LinearGradient(colors: [light.opacity(glass ? 0.08 : dark ? 0.09 : 0.30), tint.opacity(dark ? 0.06 : 0.025)],
                           startPoint: .top, endPoint: .bottom)
        )
        .overlay {
            capsule.strokeBorder(
                LinearGradient(colors: [light.opacity(glass ? 0.26 : dark ? 0.32 : 0.85), edge.opacity(dark ? 0.45 : 0.65)],
                               startPoint: .top, endPoint: .bottom),
                lineWidth: GlassStroke.selection
            )
        }
    }

    private func shape(_ diameter: CGFloat, active: Bool) -> some View {
        let edge = active ? palette.accent.withAlphaComponent(0.30) : palette.ink.withAlphaComponent(0.12)
        return GlassSurface(glass: glass, dark: dark, radius: diameter / 2, solid: palette.popover, border: edge)
            .overlay {
                if active && contrast != .increased { selectionFinish }
            }
            .overlay {
                if contrast == .increased {
                    Capsule().strokeBorder(Color(nsColor: palette.ink), lineWidth: GlassStroke.contrast)
                }
            }
            .shadow(color: Color(nsColor: palette.shadow).opacity(dark ? 0.16 : 0.08), radius: 4, y: 2)
            .allowsHitTesting(false)
    }

    private var otherScopes: [Int] {
        guard typed == "" else { return [] }
        return (1..<Self.keys.count).map { (selected + $0) % Self.keys.count }
    }

    private func rail(diameter: CGFloat, spacing: CGFloat) -> some View {
        let searching = typed != ""
        let title = highlighted?.title ?? (searching ? "" : Self.labels[selected])
        return HStack(spacing: spacing) {
            Button { if searching || highlighted != nil { confirm() } else { pick(selected) } } label: {
                HStack(spacing: 7) {
                    Image(systemName: searching ? "magnifyingglass" : Self.icons[selected])
                        .symbolRenderingMode(.monochrome)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Color(nsColor: palette.accent))
                    if let typed, !typed.isEmpty {
                        Text(typed).lineLimit(1).truncationMode(.middle).layoutPriority(1)
                    }
                    Text(title).lineLimit(1).truncationMode(.middle)
                        .foregroundStyle(Color(nsColor: searching ? palette.secondary : palette.ink))
                    Spacer(minLength: 0)
                    if let price = highlighted?.status, !price.isEmpty {
                        Text(price).monospacedDigit().lineLimit(1)
                            .foregroundStyle(Color(nsColor: palette.accent))
                    }
                }
                .font(.glass(.labelStrong))
                .foregroundStyle(Color(nsColor: palette.ink))
                .padding(.horizontal, 10)
                .frame(minWidth: diameter * 2.6, maxWidth: .infinity)
                .frame(height: diameter)
                .background { shape(diameter, active: true) }
            }
            .buttonStyle(GlassPress(motion: motion, radius: diameter / 2))
            .disabled(searching && highlighted == nil)
            .accessibilityLabel(searching ? "搜索引用" : Self.labels[selected])
            .accessibilityValue([typed, highlighted?.title, highlighted?.status].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " "))
            .accessibilityHint(highlighted == nil ? (searching ? "" : "锁定当前分类") : "插入所选引用")
            .accessibilityAddTraits(.isSelected)
            .help(title)
            ForEach(otherScopes, id: \.self) { index in
                Button { pick(index) } label: {
                    Image(systemName: Self.icons[index])
                        .symbolRenderingMode(.monochrome)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Color(nsColor: palette.ink))
                        .frame(width: diameter, height: diameter)
                        .background { shape(diameter, active: false) }
                }
                .buttonStyle(GlassPress(motion: motion, radius: diameter / 2))
                .accessibilityLabel(Self.labels[index])
                .help(Self.labels[index])
            }
        }
    }

    private var controls: some View {
        ViewThatFits(in: .horizontal) {
            rail(diameter: Self.height, spacing: 6)
            rail(diameter: 29, spacing: 4)
        }
    }

    var body: some View {
        controls
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
            .animation(motion && !reduceMotion ? GlassMotion.selection : nil, value: selected)
    }
}
