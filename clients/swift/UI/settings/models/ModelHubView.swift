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
                            Text(desk.presetMode == nil ? "模型中心" : "模型预设").font(.glass(.panelTitle))
                            Spacer()
                            HubAction("关闭", icon: "xmark", iconOnly: true) { desk.context.close() }
                        }.padding(14)
                        Spacer()
                        if desk.loading { ProgressView("正在读取模型目录…").controlSize(.small) }
                        Spacer()
                    } else if desk.presetMode != nil {
                        PresetPanel(compact: compact, short: area.size.height < 275)
                    } else {
                        HubPanel(rail: area.size.width >= 990, compact: compact, width: area.size.width)
                    }
                    if let message = desk.message, desk.strip == nil {
                        HStack(spacing: 7) {
                            Image(systemName: "exclamationmark.circle")
                            Text(message).fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 4)
                            if desk.stale { HubAction("刷新", icon: "arrow.clockwise") { desk.reload() } }
                            else { HubAction("关闭提示", icon: "xmark", iconOnly: true) { desk.message = nil } }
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
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                if desk.saving {
                    Color(nsColor: p.scrim)
                    ProgressView("正在应用…").controlSize(.small)
                        .padding(16).background(GlassInset(palette: p))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .onAppear { desk.narrow = compact; desk.begin() }
            .hubObserve(compact) { smaller in
                desk.narrow = smaller
                if !smaller { desk.info = false }
            }
            .onDisappear { desk.end() }
        }
        .font(.glass(.label))
        .foregroundStyle(Color(nsColor: p.ink))
        .tint(Color(nsColor: p.accent))
        .environmentObject(desk)
        .clipped()
    }
}

private struct HubPanel: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let rail, compact: Bool
    let width: CGFloat
    @Namespace private var cursor

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            HStack(spacing: 0) {
                if rail {
                    sidebar.frame(width: min(200, width * 0.18))
                    Divider()
                }
                if !compact || !desk.info {
                    HubBrowserView(compact: compact)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Color(nsColor: desk.look.palette.control).opacity(0.24))
                }
                if !compact { Divider() }
                if !compact || desk.info {
                    HubDetails()
                        .frame(width: compact ? nil : min(324, max(278, width * 0.29)))
                        .frame(maxWidth: compact ? .infinity : nil)
                }
            }
            Divider()
            HubFooter(width: width)
        }
    }

    private var header: some View {
        let p = desk.look.palette
        return HStack(spacing: compact ? 8 : 12) {
            if desk.target != nil {
                HubAction("返回上一步", icon: "chevron.left", iconOnly: true) { desk.finishPicking() }
            } else {
                Image(systemName: "cpu").settingsSymbol().foregroundStyle(Color(nsColor: p.secondary))
                    .accessibilityHidden(true)
            }
            Text("模型中心").font(.glass(.panelTitle)).fixedSize()
            if !rail {
                Menu {
                    ForEach(desk.scopeList.indices, id: \.self) { index in
                        let choice = desk.scopeList[index]
                        Button {
                            desk.chooseScope(choice)
                        } label: {
                            let label = desk.scopeTitle(choice) + "　" + String(desk.scopeCount(choice))
                            if choice == desk.scope { Label(label, systemImage: "checkmark") }
                            else { Text(label) }
                        }
                    }
                } label: {
                    HStack {
                        Text(desk.scopeTitle(desk.scope)).lineLimit(1)
                        Text(String(desk.scopeCount(desk.scope))).monospacedDigit()
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.down").font(.system(size: 10))
                    }
                    .padding(.horizontal, 10).frame(height: 29)
                    .background(GlassInset(palette: p))
                    .overlay(RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous)
                        .strokeBorder(Color(nsColor: p.accent).opacity(desk.rail ? 1 : 0), lineWidth: GlassStroke.focus))
                }
                .menuStyle(.borderlessButton).menuIndicator(.hidden)
                .frame(width: width < 535 ? 110 : 142).accessibilityLabel("选择模型范围")
            }
            if desk.scope != .roles {
                HubInput(field: .search, title: "搜索模型或供应商").frame(maxWidth: 420)
                    .padding(.leading, rail ? 10 : 0)
            } else if !compact {
                Text("角色指派仅限本会话，轮换与备用链由工作区共用").font(.glass(.caption)).foregroundStyle(Color(nsColor: p.muted)).lineLimit(1)
            }
            Spacer(minLength: 0)
            if !desk.editable && !desk.saving { HubToken(title: "只读") }
            else if desk.draft.dirty { HubToken(title: "未应用", active: true) }
            if rail { Text(String(desk.scope == .roles ? desk.draft.roles.count : desk.choices.count)).monospacedDigit() }
            if compact {
                HubAction(desk.info ? "返回列表" : "查看详情", icon: desk.info ? "list.bullet" : "info.circle", iconOnly: true) {
                    desk.info.toggle()
                    desk.field = nil
                }
            }
            HubAction("关闭模型中心", icon: "xmark", iconOnly: true) { desk.leave() }
        }
        .padding(.horizontal, compact ? 13 : 20)
        .frame(height: compact ? 52 : 58)
    }

    private var sidebar: some View {
        let p = desk.look.palette
        let all = desk.scopeList
        let enabled = all.compactMap(\.provider).filter { desk.scopeAuthorized($0) }
        let others = all.compactMap(\.provider).filter { !desk.scopeAuthorized($0) }
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 3) {
                    sideRow(.roles).id(0)
                    sideRow(.all).id(1)
                    ForEach([true, false], id: \.self) { available in
                        let ids = available ? enabled : others
                        if !ids.isEmpty {
                            Text(available ? "供应商" : "未登录").font(.glass(.captionStrong))
                                .foregroundStyle(Color(nsColor: p.muted))
                                .padding(.leading, 12).padding(.top, 16).padding(.bottom, 6)
                            ForEach(ids, id: \.self) { id in
                                sideRow(.provider(id)).id(all.firstIndex(of: .provider(id)) ?? -1)
                            }
                        }
                    }
                }.padding(12)
                .animation(desk.look.animatesControls ? GlassMotion.selection : nil, value: desk.scope)
            }
            .hubObserve(desk.scope) { scope in
                if let index = all.firstIndex(of: scope) { proxy.scrollTo(index) }
            }
        }
    }

    private func sideRow(_ scope: HubScope) -> some View {
        let p = desk.look.palette
        let selected = scope == desk.scope
        let permitted = scope.provider.map { desk.scopeAuthorized($0) } ?? true
        return Button {
            desk.chooseScope(scope)
        } label: {
            HStack(spacing: 6) {
                if let id = scope.provider { ProviderMark(id: id, size: 17, look: desk.look) }
                else { Image(systemName: scope == .roles ? "sparkles" : "list.bullet").settingsSymbol() }
                Text(desk.scopeTitle(scope)).font(.glass(selected ? .labelStrong : .label))
                    .lineLimit(1).minimumScaleFactor(GlassTextRole.caption.size / GlassTextRole.labelStrong.size).allowsTightening(true)
                Spacer(minLength: 3)
                if scope.provider != nil {
                    Circle().fill(Color(nsColor: permitted ? p.success : p.line)).frame(width: 6, height: 6)
                }
                if permitted { Text(String(desk.scopeCount(scope))).font(.glass(.caption)).monospacedDigit().foregroundStyle(Color(nsColor: p.muted)) }
            }
            .foregroundStyle(Color(nsColor: selected ? p.ink : p.secondary))
            .padding(.horizontal, 10).frame(height: 36)
            .background(HubHighlight(active: selected, namespace: cursor, focused: desk.rail))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .help(desk.scopeTitle(scope))
    }
}
