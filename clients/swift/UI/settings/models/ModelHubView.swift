import SwiftUI
import OmpClient

struct ModelHubView: View {
    let workspace: ModelWorkspace

    init(context: SettingsContext, roles: Bool) {
        workspace = ModelWorkspace(context: context, roles: roles)
    }

    var body: some View { ModelSurface(desk: workspace) }
}

struct ModelPresetView: View {
    let workspace: ModelWorkspace

    init(context: SettingsContext, action: String, name: String) {
        workspace = ModelWorkspace(context: context, action: PresetAction(rawValue: action) ?? .list, name: name)
    }

    var body: some View { ModelSurface(desk: workspace) }
}

private struct ModelSurface: View {
    @StateObject var desk: ModelWorkspace

    var body: some View {
        let p = desk.look.palette
        GeometryReader { area in
            let compact = area.size.width < (desk.presetMode == nil ? 830 : 650)
            ZStack(alignment: .bottom) {
                VStack(spacing: 0) {
                    if desk.loading || desk.page == nil {
                        HStack {
                            Text(desk.presetMode == nil ? "模型设置" : "模型预设").font(.desktop(.panelTitle))
                            Spacer()
                            HubClose(title: "关闭") { desk.context.close() }
                        }.padding(14)
                        Spacer()
                        if desk.loading { ProgressView("正在读取模型目录…").controlSize(.small) }
                        Spacer()
                    } else if desk.presetMode != nil {
                        PresetEditor(compact: compact, short: area.size.height < 275)
                    } else {
                        HubPanel(size: area.size)
                    }
                    if let message = desk.message, desk.strip == nil {
                        HStack(spacing: 7) {
                            Image(systemName: "exclamationmark.circle")
                            Text(message).fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 4)
                            if desk.stale { HubAction("刷新", icon: "arrow.clockwise") { desk.reload() } }
                            else { HubClose(title: "关闭提示") { desk.message = nil } }
                        }
                        .padding(.horizontal, 15).padding(.vertical, 4)
                        .foregroundStyle(Color(nsColor: p.warning))
                        .background(Color(nsColor: p.hover))
                    }
                }
                .frame(width: area.size.width, height: area.size.height)
                .disabled(desk.strip != nil || desk.saving)
                .accessibilityHidden(desk.strip != nil)
                if let strip = desk.strip {
                    Color(nsColor: p.scrim).onTapGesture { desk.cancelOverlay() }
                    HubOverlay(strip: strip, height: area.size.height)
                        .padding(area.size.height < 270 ? 8 : 14)
                        .transition(desk.look.animatesControls ? .move(edge: .bottom).combined(with: .opacity) : .identity)
                }
                if desk.saving {
                    Color(nsColor: p.scrim)
                    ProgressView("正在应用…").controlSize(.small)
                        .padding(16).background(DesktopSurface(palette: p, role: .dialog))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .animation(desk.look.animatesControls ? DesktopMotion.selection : nil, value: desk.strip != nil)
            .onAppear { desk.narrow = compact; desk.begin() }
            .hubObserve(compact) { smaller in
                desk.narrow = smaller
                if !smaller { desk.info = false }
            }
            .onDisappear { desk.end() }
        }
        .font(.desktop(.label))
        .settingsAppearance(desk.look, refresh: desk.objectWillChange)
        .environmentObject(desk)
        .clipped()
    }
}

/// Size to the actual card, including when the window itself is constrained.
struct HubLayout {
    let size: CGSize
    var short: Bool { size.height < 645 }
    var stacked: Bool { size.width < 570 }
    var iconsOnly: Bool { size.width < 800 }
    var small: Bool { size.width < 905 }
    var condensed: Bool { size.width < 1010 }
    var showMetrics: Bool { size.width >= 685 }
    var roleCount: Int { size.width < 840 ? 0 : condensed ? 1 : 2 }
    var side: CGFloat {
        if iconsOnly { return 60 }
        if small { return size.width >= 840 ? 185 : 162 }
        return condensed ? 178 : size.width >= 1050 ? 206 : 202
    }
    func inspector(assigning: Bool) -> CGFloat {
        if assigning { return small ? 286 : condensed ? 297 : 345 }
        if !showMetrics { return 207 }
        if small { return 232 }
        return condensed ? 251 : size.width >= 1050 ? 310 : 290
    }
    var inset: CGFloat { !showMetrics ? 14 : condensed ? 16 : 20 }
}

private struct HubPanel: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let size: CGSize
    private var layout: HubLayout { HubLayout(size: size) }
    private var p: Palette { desk.look.palette }
    private var assigning: Bool { desk.assignment != nil }
    @Namespace private var cursor

    var body: some View {
        VStack(spacing: 0) {
            header.disabled(assigning).accessibilityHidden(assigning).opacity(assigning ? 0.62 : 1)
            Divider()
            GeometryReader { area in
                if layout.stacked {
                    VStack(spacing: 0) {
                        if !assigning && !desk.info { browser; Divider() }
                        inspector.frame(height: assigning || desk.info ? nil : area.size.height * 0.30)
                    }
                } else {
                    HStack(spacing: 0) {
                        if !desk.info { browser; Divider() }
                        inspector.frame(width: desk.info ? nil : layout.inspector(assigning: assigning))
                    }
                }
            }
            .animation(desk.look.animatesControls ? DesktopMotion.selection : nil, value: assigning)
            Divider()
            HubFooter(layout: layout)
        }
    }

    private var header: some View {
        let roles = desk.scope == .roles
        let count = roles ? desk.rows.filter { if case .role = $0 { return true }; return false }.count : desk.choices.count
        return HStack(spacing: layout.iconsOnly ? 14 : 22) {
            HStack(spacing: 11) {
                if desk.info {
                    HubAction("返回列表", icon: "chevron.left", iconOnly: true) { desk.info = false }
                } else if size.width >= 340 {
                    NianGaoSymbol(.model, desk.look, size: 19)
                }
                Text("模型设置").font(.desktop(.title, size: 17)).fixedSize()
            }
            .padding(.trailing, size.width < 460 ? 0 : 20)
            .overlay(alignment: .trailing) { if size.width >= 460 { Divider().frame(height: 24) } }
            HubInput(field: .search, title: roles ? "搜索角色或模型" : "搜索模型", inline: true)
                .frame(maxWidth: .infinity)
            if !desk.editable && !desk.saving { HubToken(title: "只读") }
            else if desk.draft.dirty { HubToken(title: "未应用", active: true) }
            if !desk.filtering && size.width >= 360 {
                Text(String(count)).font(.desktop(.label)).monospacedDigit()
                    .foregroundStyle(Color(nsColor: p.muted)).fixedSize()
                    .accessibilityLabel(roles ? "\(count) 个角色" : "\(count) 个模型")
            }
        }
        .padding(.horizontal, layout.iconsOnly ? 18 : 23)
        .frame(height: layout.short ? 51 : 59)
    }

    private var browser: some View {
        HStack(spacing: 0) {
            sidebar.frame(width: layout.side - 1)
                .background { DesktopSurface(desk.look, role: .dialog, radius: 0) }
            Divider()
            HubBrowserView(layout: layout)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .disabled(assigning).allowsHitTesting(!assigning)
        .accessibilityHidden(assigning)
        .opacity(assigning ? 0.62 : 1)
    }

    @ViewBuilder private var inspector: some View {
        if let task = desk.assignment {
            HubAssignmentPane(task: task, short: size.height < 485)
        } else {
            HubDetails(layout: layout)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var sidebar: some View {
        let all = desk.scopeList
        let providers = all.compactMap(\.provider)
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 3) {
                    sideRow(.roles).id(0)
                    sideRow(.all).id(1)
                    ForEach([true, false], id: \.self) { available in
                        let ids = providers.filter { desk.scopeAuthorized($0) == available }
                        if !ids.isEmpty {
                            Text(available ? "供应商" : "未登录")
                                .font(.desktop(.captionStrong, size: layout.iconsOnly ? 10 : 12))
                                .foregroundStyle(Color(nsColor: p.muted))
                                .padding(.leading, layout.iconsOnly ? 0 : 10)
                                .frame(maxWidth: .infinity, alignment: layout.iconsOnly ? .center : .leading)
                                .padding(.top, layout.iconsOnly ? 12 : 19).padding(.bottom, 5)
                            ForEach(ids, id: \.self) { id in
                                sideRow(.provider(id), available: available)
                                    .id(all.firstIndex(of: .provider(id)) ?? -1)
                            }
                        }
                    }
                }
                .padding(.horizontal, layout.small ? 7 : layout.condensed ? 9 : 11)
                .padding(.vertical, layout.small ? 9 : 14)
                .animation(desk.look.animatesControls ? DesktopMotion.selection : nil, value: desk.scope)
            }
            .hubObserve(desk.scope) { scope in
                if let index = all.firstIndex(of: scope) { proxy.scrollTo(index) }
            }
        }
    }

    private func sideRow(_ scope: HubScope, available: Bool = true) -> some View {
        let selected = scope == desk.scope
        let name = desk.scopeTitle(scope)
        let amount = available ? String(desk.scopeCount(scope)) : "未登录"
        return Button {
            desk.chooseScope(scope)
        } label: {
            HStack(spacing: layout.condensed ? 7 : 9) {
                if let id = scope.provider { ProviderMark(id: id, size: 18, look: desk.look) }
                else {
                    Group {
                        if scope == .roles { Image(systemName: "star").font(.desktop(.title)) }
                        else { NianGaoSymbol(.prList, desk.look, size: 18) }
                    }
                        .frame(width: 18, height: 18)
                        .foregroundStyle(Color(nsColor: selected ? p.accent : p.ink))
                }
                if !layout.iconsOnly {
                    Text(name).font(.desktop(.label, size: layout.condensed ? 12.5 : 13))
                        .lineLimit(1).truncationMode(.tail)
                    Spacer(minLength: 0)
                    if available {
                        Text(amount).font(.desktop(.caption)).monospacedDigit().fixedSize()
                            .foregroundStyle(Color(nsColor: p.muted))
                    } else {
                        Circle().strokeBorder(Color(nsColor: p.muted)).frame(width: 7, height: 7)
                    }
                }
            }
            .foregroundStyle(Color(nsColor: available ? p.ink : p.muted))
            .padding(.horizontal, layout.condensed ? 8 : 10)
            .frame(maxWidth: .infinity, minHeight: 36)
            .background(HubHighlight(active: selected, namespace: cursor, focused: desk.rail))
        }
        .buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p))
        .disabled(!available).opacity(available || p.highContrast ? 1 : 0.71)
        .accessibilityLabel(name).accessibilityValue(amount)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .help(available ? name : name + " · 未登录")
    }
}
