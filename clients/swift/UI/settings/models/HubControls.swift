import SwiftUI
import OmpClient

struct HubAction: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let title: String
    var icon: String?
    var keyHint: String?
    var iconOnly = false
    var primary = false
    var destructive = false
    var disabled = false
    let run: () -> Void

    init(_ title: String, icon: String? = nil, keyHint: String? = nil, iconOnly: Bool = false,
         primary: Bool = false, destructive: Bool = false, disabled: Bool = false, run: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.keyHint = keyHint
        self.iconOnly = iconOnly
        self.primary = primary
        self.destructive = destructive
        self.disabled = disabled
        self.run = run
    }

    var body: some View {
        let look = desk.look
        let p = look.palette
        Group {
            if primary {
                Button(action: run) {
                    if destructive { Text(title).foregroundStyle(Color(nsColor: p.error)) }
                    else { Text(title) }
                }
                .buttonStyle(DesktopButtonStyle(palette: p, motion: look.animatesControls,
                                                kind: destructive ? .secondary : .primary))
                .fixedSize()
            } else {
                Button(action: run) {
                    HStack(spacing: 5) {
                        if let keyHint {
                            Text(keyHint).font(.desktop(.captionStrong)).padding(.horizontal, 4)
                                .frame(minWidth: 18, minHeight: 18)
                                .background(DesktopSurface(palette: p, role: .tile, radius: 5))
                        }
                        if let icon { Image(systemName: icon).font(.system(size: iconOnly ? 14 : 12, weight: .medium)) }
                        if !iconOnly { Text(title).font(.desktop(.labelStrong)) }
                    }
                    .lineLimit(1).fixedSize()
                    .padding(.horizontal, iconOnly ? 0 : 6)
                    .frame(minWidth: iconOnly ? 28 : 0, minHeight: 28)
                    .foregroundStyle(Color(nsColor: destructive ? p.error : p.ink))
                }
                .buttonStyle(DesktopPress(motion: look.animatesControls, radius: iconOnly ? 14 : 10, palette: p))
                .opacity(disabled ? 0.5 : 1)
            }
        }
        .accessibilityLabel(title)
        .help(keyHint.map { title + " · " + $0 } ?? title)
        .disabled(disabled)
    }
}

struct HubClose: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let title: String
    let run: () -> Void

    var body: some View {
        let look = desk.look
        Button(action: run) { NianGaoSymbol(.close, look, size: 14) }
            .buttonStyle(DesktopButtonStyle(palette: look.palette, motion: look.animatesControls, kind: .close))
            .accessibilityLabel(title).help(title)
    }
}

struct HubToken: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let title: String
    var active = false

    var body: some View {
        let p = desk.look.palette
        Text(title).font(.desktop(.captionStrong)).lineLimit(1)
            .foregroundStyle(Color(nsColor: active ? p.ink : p.secondary))
            .padding(.horizontal, 6).frame(height: 19)
            .background(Color(nsColor: active ? p.picked : p.control), in: Capsule())
    }
}

struct HubCheck: View {
    @EnvironmentObject private var desk: ModelWorkspace

    var body: some View {
        let p = desk.look.palette
        NianGaoSymbol(.tick, desk.look, size: 13)
            .foregroundStyle(Color(nsColor: p.dark ? p.dialog : p.primaryForeground))
            .frame(width: 17, height: 17)
            .background(Color(nsColor: p.accent), in: Circle())
            .accessibilityHidden(true)
    }
}

struct HubTag: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let title: String
    var marked = false

    var body: some View {
        let p = desk.look.palette
        HStack(spacing: 5) {
            if marked {
                Circle().fill(Color(nsColor: p.alternate)).frame(width: 5, height: 5)
            }
            Text(title).font(.desktop(.micro)).lineLimit(1)
        }
        .foregroundStyle(Color(nsColor: p.muted))
        .padding(.horizontal, 8).frame(height: 19)
        .background(Color(nsColor: p.hover), in: Capsule())
    }
}

struct HubInput: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let field: HubField
    let title: String
    var inline = false
    @FocusState private var focused: Bool

    var body: some View {
        let look = desk.look
        let p = look.palette
        let binding = field == .search ? Binding(get: { desk.query }, set: { desk.search($0) }) :
            Binding(get: { desk.name }, set: { desk.name = String($0.prefix(65)); desk.message = nil })
        HStack(spacing: inline ? 11 : 8) {
            if inline && desk.scope != .roles {
                Menu {
                    Picker("能力", selection: Binding(get: { desk.ability }, set: {
                        desk.ability = $0
                        desk.keepVisibleSelection()
                    })) {
                        ForEach(HubAbility.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                } label: {
                    HStack(spacing: 4) {
                        NianGaoSymbol(.fieldSearch, look, size: 19).foregroundStyle(Color(nsColor: p.muted))
                        if desk.ability != .all { HubToken(title: desk.ability.rawValue) }
                    }
                }
                .menuStyle(.borderlessButton).buttonPointer().menuIndicator(.hidden).fixedSize()
                .accessibilityLabel("按模型能力筛选").help("按模型能力筛选")
            } else if field == .search {
                NianGaoSymbol(.fieldSearch, look, size: inline ? 19 : 16).foregroundStyle(Color(nsColor: p.muted))
            }
            TextField(title, text: binding)
                .textFieldStyle(.plain)
                .font(.desktop(inline ? .input : .body))
                .focused($focused)
                .accessibilityLabel(title)
                .onAppear { focused = desk.field == field }
                .hubObserve(desk.field) { focused = $0 == field }
                .hubObserve(focused) { active in
                    if active { desk.field = field }
                    else if desk.field == field { desk.field = nil }
                }
            if field == .search && !desk.query.isEmpty {
                HubAction("清除搜索", icon: "xmark.circle.fill", iconOnly: true) {
                    desk.search("")
                    desk.field = .search
                }
            }
        }
        .padding(.horizontal, inline ? 0 : 12)
        .frame(height: 34)
        .background { if !inline { DesktopSurface(palette: p, role: .tile, radius: 17) } }
        .overlay {
            if focused && (!inline || p.highContrast) {
                Capsule().strokeBorder(Color(nsColor: p.focus), lineWidth: DesktopStroke.focus)
            }
        }
    }
}

struct HubEmpty: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let title: String
    var detail = ""
    var symbol = "magnifyingglass"

    var body: some View {
        VStack(spacing: 9) {
            Image(systemName: symbol).font(.system(size: 21))
            Text(title).font(.desktop(.title))
            if !detail.isEmpty { Text(detail).font(.desktop(.caption)).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true) }
        }
        .foregroundStyle(Color(nsColor: desk.look.palette.muted))
        .frame(maxWidth: .infinity).padding(.vertical, 15)
    }
}

/// The moving cursor and the model used by the session have separate marks.
struct HubHighlight: View {
    @Environment(\.colorSchemeContrast) private var contrast
    @EnvironmentObject private var desk: ModelWorkspace
    let active: Bool
    let namespace: Namespace.ID
    var focused = false

    var body: some View {
        if active {
            let p = desk.look.palette
            let shape = RoundedRectangle(cornerRadius: DesktopMetrics.controlRadius, style: .continuous)
            DesktopSelection(palette: p)
                .overlay {
                    if focused {
                        shape.strokeBorder(Color(nsColor: contrast == .increased ? p.ink : p.accent),
                                           lineWidth: contrast == .increased ? DesktopStroke.contrast : DesktopStroke.focus)
                    }
                }
                .matchedGeometryEffect(id: "cursor", in: namespace)
                .allowsHitTesting(false)
        }
    }
}

struct HubFlow: Layout {
    var spacing: CGFloat = 6
    private func flow(_ subviews: Subviews, width: CGFloat) -> ([CGPoint], CGFloat) {
        var points = [CGPoint]()
        var x: CGFloat = 0, y: CGFloat = 0, height: CGFloat = 0
        for item in subviews {
            let size = item.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width {
                y += height + spacing
                x = 0
                height = 0
            }
            points.append(.init(x: x, y: y))
            x += size.width + spacing
            height = max(height, size.height)
        }
        return (points, y + height)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
        return CGSize(width: width, height: flow(subviews, width: width).1)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let origins = flow(subviews, width: bounds.width).0
        for (item, origin) in zip(subviews, origins) {
            item.place(at: .init(x: bounds.minX + origin.x, y: bounds.minY + origin.y), proposal: .unspecified)
        }
    }
}

extension View {
    @ViewBuilder
    func hubObserve<T: Equatable>(_ value: T, perform: @escaping (T) -> Void) -> some View {
        if #available(macOS 14, *) { onChange(of: value) { _, next in perform(next) } }
        else { onChange(of: value, perform: perform) }
    }
}
