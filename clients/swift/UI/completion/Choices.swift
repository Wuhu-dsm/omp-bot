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

struct ChoiceLayout {
    let command: Bool
    var rowHeight: CGFloat { command ? CommandMenu.rowHeight : DesktopMetrics.rowHeight }

    func capacity(_ available: CGFloat, padding: CGFloat) -> Int {
        let height = command ? min(available, CommandMenu.heightLimit) : available
        return min(10, max(1, Int((height - padding) / rowHeight)))
    }
}

extension Completions {
    static let listInset: CGFloat = 6
    static let barGap: CGFloat = 6
    static let editorGap: CGFloat = 8
    static var referenceControlsHeight: CGFloat { ReferenceTabs.height + barGap }
    static var referenceReserve: CGFloat { 2 * listInset + referenceControlsHeight + DesktopMetrics.rowHeight + editorGap }

    // Both the launch skeleton and the welcome page reserve the first two
    // slash rows before typing so /btw stays discoverable in a 640 × 480 window.
    static var welcomeReserve: CGFloat {
        max(referenceReserve, 2 * listInset + 2 * CommandMenu.rowHeight + editorGap)
    }

    func present(_ progress: CGFloat) {
        alphaValue = progress
        layer?.sublayerTransform = CATransform3DMakeTranslation(0, (1 - progress) * Self.editorGap, 0)
    }

    func hideChoices() {
        guard body.look.animatesControls, window?.isVisible == true, alphaValue > 0 else {
            isHidden = true
            return
        }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = DesktopMotion.suggestionsDuration
            animator().isHidden = true
        }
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
    let layout: ChoiceLayout
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private func commandLabel(_ item: CompletionItem) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(item.value).font(.desktop(.body)).frame(height: 20)
            if !item.detail.isEmpty {
                Text(item.detail).font(.desktop(.caption))
                    .foregroundStyle(Color(nsColor: palette.secondary)).frame(height: 16)
            }
        }
        .truncationMode(.tail)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func row(_ index: Int) -> some View {
        let p = palette
        let item = items[index]
        let content = HStack(spacing: 9) {
            if layout.command {
                commandLabel(item)
            } else {
                Image(systemName: item.icon).symbolRenderingMode(.monochrome)
                    .font(.system(size: CommandMenu.iconSize, weight: .medium)).frame(width: 20)
                    .foregroundStyle(Color(nsColor: index == selected ? p.ink : p.secondary))
                Text(item.title).font(.desktop(.bodyStrong)).truncationMode(.middle).layoutPriority(1)
                Text(item.detail).foregroundStyle(Color(nsColor: p.secondary)).truncationMode(.middle)
                Spacer(minLength: 0)
            }
            if !item.context.isEmpty {
                Text(item.context).monospacedDigit().frame(minWidth: 52, alignment: .trailing)
                    .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
            }
            if layout.command && !item.status.isEmpty {
                Text(item.status).font(.desktop(.caption))
                    .padding(.horizontal, 8).frame(height: 20)
                    .background(Color(nsColor: p.action), in: Capsule())
            } else if !item.status.isEmpty {
                Text(item.status).monospacedDigit().frame(minWidth: item.context.isEmpty ? 0 : 74, alignment: .trailing)
                    .font(.desktop(.caption))
                    .foregroundStyle(Color(nsColor: item.mention?.facts?.price == nil ? p.muted : p.accent))
            }
        }
        .lineLimit(1).padding(.horizontal, 12).frame(height: layout.rowHeight)
        .opacity(item.disabled ? 0.58 : 1)
        .contentShape(Rectangle())
        .modifier(DesktopFeedback(motion: motion, radius: DesktopMetrics.controlRadius, palette: p))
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
                DesktopSurface(palette: p, role: .badge)
                    .frame(height: layout.rowHeight)
                    .offset(y: CGFloat(selected) * layout.rowHeight)
                    .animation(motion && !reduceMotion ? DesktopMotion.selection : nil, value: selected)
                    .allowsHitTesting(false)
            }
        }
        .font(.desktop(.label)).foregroundStyle(Color(nsColor: p.ink))
    }
}

struct ReferenceTabs: View {
    static let keys = SDKEditor.scopes
    static let labels = ["文件", "模型", "会话", "Git", "集成", "SSH", "密钥"]
    static let icons = ["doc", "shippingbox", "bubble.left", "arrow.triangle.branch", "puzzlepiece", "terminal", "key"]
    static let height: CGFloat = 34
    let palette: Palette
    let motion: Bool
    let dark: Bool
    let selected: Int
    let typed: String?
    let highlighted: CompletionItem?
    let pick: (Int) -> Void
    let confirm: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorSchemeContrast) private var contrast

    private func shape(_ diameter: CGFloat, active: Bool) -> some View {
        DesktopSurface(palette: palette, role: .popup, radius: diameter / 2)
            .overlay {
                if active {
                    Capsule().fill(Color(nsColor: palette.accent).opacity(contrast == .increased ? 0.22 : dark ? 0.14 : 0.09))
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
                        .font(.system(size: CommandMenu.iconSize, weight: .medium))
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
                .font(.desktop(.labelStrong))
                .foregroundStyle(Color(nsColor: palette.ink))
                .padding(.horizontal, 10)
                .frame(minWidth: diameter * 2.6, maxWidth: .infinity)
                .frame(height: diameter)
                .background { shape(diameter, active: true) }
            }
            .buttonStyle(DesktopPress(motion: motion, radius: diameter / 2, palette: palette))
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
                        .font(.system(size: CommandMenu.iconSize, weight: .medium))
                        .foregroundStyle(Color(nsColor: palette.ink))
                        .frame(width: diameter, height: diameter)
                        .background { shape(diameter, active: false) }
                }
                .buttonStyle(DesktopPress(motion: motion, radius: diameter / 2, palette: palette))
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
            .animation(motion && !reduceMotion ? DesktopMotion.selection : nil, value: selected)
    }
}
