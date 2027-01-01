import SwiftUI
import OmpClient

/// SettingsPanel owns the anchored .menu surface for this entire editor.
struct PresetEditor: View {
    @EnvironmentObject private var desk: ModelWorkspace
    @Namespace private var cursor
    let compact, short: Bool
    private var p: Palette { desk.look.palette }
    private var deleting: Bool { desk.presetMode == .delete }
    private var saving: Bool { desk.presetMode == .save }
    private var empty: Bool { desk.draft.names.isEmpty && !saving && desk.presetMode != .clear }

    private var title: String {
        if empty { return "模型预设" }
        switch desk.presetMode {
        case .list: return "已保存的预设"
        case .delete: return "删除预设"
        case .save: return "保存模型预设"
        case .clear: return "退出模型预设"
        default: return "切换模型预设"
        }
    }

    var body: some View {
        HStack(spacing: 0) {
            if !compact || !desk.info || saving || empty {
                VStack(alignment: .leading, spacing: 0) {
                    header
                    Divider()
                    if saving || empty { form }
                    else {
                        HubInput(field: .search, title: "按名称搜索…")
                            .padding(.horizontal, 11).padding(.vertical, short ? 3 : 8)
                        list
                    }
                    Divider()
                    actions
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            if !saving && !empty && (!compact || desk.info) {
                if !compact { Divider() }
                PresetPreview(compact: compact)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    private var header: some View {
        HStack(spacing: 8) {
            Image(systemName: "square.3.layers.3d").settingsSymbol()
                .foregroundStyle(Color(nsColor: p.secondary)).accessibilityHidden(true)
            Text(title).font(.desktop(.title)).lineLimit(1).layoutPriority(1)
            Spacer(minLength: 1)
            if !desk.editable { HubToken(title: "只读") }
            if !saving && !empty {
                Text("/modelpreset").font(.desktop(.code))
                    .foregroundStyle(Color(nsColor: p.muted)).lineLimit(1)
            }
            HubClose(title: "关闭模型预设") { desk.leave() }
        }
        .padding(.horizontal, 13)
        .frame(height: short ? 36 : 48)
    }

    private var list: some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(spacing: 3) {
                    if desk.filteredNames.isEmpty {
                        HubEmpty(title: "没有匹配的预设")
                        HubAction("清除搜索") { desk.search("") }
                    }
                    ForEach(desk.filteredNames, id: \.self) { id in
                        row(id).id(id)
                    }
                }
                .animation(desk.look.animatesControls ? DesktopMotion.selection : nil, value: desk.previewName)
                .padding(.horizontal, 8).padding(.bottom, 8)
            }
            .onAppear { reader.scrollTo(desk.previewName) }
            .hubObserve(desk.previewName) { reader.scrollTo($0) }
        }
    }

    private func row(_ id: String) -> some View {
        let preview = desk.previews[id]
        let focused = desk.previewName == id
        let active = !desk.draft.modified && (desk.draft.group ?? "") == id
        let readOnly = !id.isEmpty && !desk.draft.personal.contains(id)
        return Button {
            if focused && !desk.previewBusy { desk.activatePreset() }
            else { desk.selectPreset(id) }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: id.isEmpty ? "arrow.uturn.backward" : "square.3.layers.3d")
                    .settingsSymbol().foregroundStyle(Color(nsColor: focused ? p.ink : p.secondary))
                    .frame(width: short ? 24 : 31, height: short ? 24 : 31)
                VStack(alignment: .leading, spacing: 3) {
                    Text(desk.presetLabel(id)).lineLimit(1).truncationMode(.middle).font(.desktop(.labelStrong))
                    if !short {
                        Text(subtitle(preview, id: id, readOnly: readOnly)).lineLimit(1)
                            .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
                    }
                }
                Spacer(minLength: 4)
                if readOnly { NianGaoSymbol(.lock, desk.look, size: 16).foregroundStyle(Color(nsColor: p.secondary)) }
                if active { NianGaoSymbol(.tick, desk.look, size: 16).foregroundStyle(Color(nsColor: p.accent)) }
            }
            .padding(.horizontal, 12)
            .frame(height: short ? 34 : 50)
            .background(HubHighlight(active: focused, namespace: cursor))
            .contentShape(Rectangle())
        }
        .buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p))
        .accessibilityAddTraits(focused ? .isSelected : [])
        .accessibilityValue(active ? "当前预设" : "")
        .help(desk.presetLabel(id))
    }

    private func subtitle(_ preset: HubPreset?, id: String, readOnly: Bool) -> String {
        let status = id.isEmpty ? "恢复配置" : readOnly ? "工作区 · 只读" : "个人预设"
        guard let preset else { return status }
        guard preset.available else { return "默认模型不可用" }
        let main = desk.item(preset.roles.first { $0.id == "default" }?.selector)?.title ?? "自动选择"
        let suffix = id.isEmpty ? status : "\(preset.roles.filter { !$0.automatic }.count) 个角色"
        return main + " · " + suffix
    }

    @ViewBuilder private var form: some View {
        if saving {
            let error = desk.nameProblem(save: true)
            VStack(alignment: .leading, spacing: 10) {
                Text("预设名称").font(.desktop(.labelStrong))
                HubInput(field: .name, title: "例如 Focus")
                Text(!desk.name.isEmpty && error != nil ? error ?? "" : desk.draft.personal.contains(desk.name) ?
                    "已有同名预设，保存前将请你确认覆盖。" : "保存当前角色模型和默认思考档位，轮换和备用链保持不变。")
                    .font(.desktop(.caption)).fixedSize(horizontal: false, vertical: true)
                    .foregroundStyle(Color(nsColor: !desk.name.isEmpty && error != nil ? p.warning : p.muted))
            }
            .padding(.horizontal, 18).padding(.vertical, short ? 6 : 16)
            .frame(maxHeight: .infinity, alignment: .top)
        } else {
            HubEmpty(title: "还没有模型预设", symbol: "square.3.layers.3d")
                .frame(maxHeight: .infinity)
        }
    }

    @ViewBuilder private var actions: some View {
        let locked = !desk.editable
        let personal = desk.draft.personal.contains(desk.previewName)
        HStack(spacing: 5) {
            if saving || empty || deleting {
                HubAction(empty ? "关闭" : "取消") {
                    if empty { desk.leave() } else { desk.returnToPresets() }
                }
            } else {
                HubAction("另存为", icon: "plus", disabled: locked) { desk.showName(save: true) }
                HubAction("删除所选预设", icon: "trash", iconOnly: true,
                          disabled: locked || !personal || desk.previewed == nil) { desk.removePreset(desk.previewName) }
            }
            Spacer(minLength: 2)
            if saving {
                HubAction(desk.draft.personal.contains(desk.name) ? "覆盖预设…" : "保存预设",
                          primary: true, disabled: locked || desk.nameProblem(save: true) != nil) { desk.activatePreset() }
            } else if empty {
                HubAction("保存当前组合", primary: true, disabled: locked) { desk.showName(save: true) }
            } else {
                if compact {
                    HubAction("检查角色差异", icon: "eye", iconOnly: true, disabled: desk.previewed == nil) {
                        desk.field = nil
                        desk.info = true
                    }
                }
                let title = deleting ? "删除…" : desk.previewName.isEmpty ? "恢复配置" : "切换"
                let disabled = locked || desk.previewBusy || desk.previewed == nil ||
                    (deleting ? !personal : desk.previewed?.available != true)
                HubAction(title, primary: true, destructive: deleting, disabled: disabled) { desk.activatePreset() }
            }
        }
        .padding(.horizontal, 13).frame(height: short ? 40 : 48)
    }
}

private struct PresetPreview: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let compact: Bool
    private var p: Palette { desk.look.palette }

    private func differs(_ role: HubRole) -> Bool {
        guard let before = desk.draft.role(role.id) else { return true }
        return before.automatic != role.automatic || before.selector != role.selector || before.effort != role.effort
    }

    private func lines(_ preset: HubPreset) -> [HubRole] {
        let omitted = desk.draft.roles.filter { old in
            !old.automatic && !preset.roles.contains { $0.id == old.id }
        }
        let next = preset.roles + omitted.map { HubRole($0.id, section: $0.section, model: nil) }
        let changed = next.filter { $0.id != "default" && differs($0) }
        let same = next.filter { $0.id != "default" && !differs($0) && !$0.automatic }
        return next.filter { $0.id == "default" } + changed + same
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if compact {
                HubAction("预设列表", icon: "chevron.left") { desk.info = false; desk.field = .search }
            }
            if desk.previewBusy {
                Spacer()
                ProgressView("正在核对预设…").controlSize(.small).frame(maxWidth: .infinity)
                Spacer()
            } else if let detail = desk.previewed {
                let rows = lines(detail)
                let changes = rows.filter(differs).count
                HStack(alignment: .firstTextBaseline) {
                    Text(detail.id.isEmpty ? "配置中的角色" : detail.id)
                        .font(.desktop(compact ? .panelTitle : .title)).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 6)
                    Text(detail.id.isEmpty ? "恢复配置" : desk.draft.personal.contains(detail.id) ? "个人预设" : "工作区 · 只读")
                        .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
                }
                HStack {
                    Text("默认思考 · " + ModelSelection.label(detail.effort))
                    Spacer()
                    Text(changes == 0 ? "与当前角色一致" : "\(changes) 项变化")
                        .foregroundStyle(Color(nsColor: changes > 0 ? p.ink : p.muted))
                }
                Divider()
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(rows) { entry in row(entry) }
                    }.id(detail.id)
                }
                Divider()
                Label(detail.available ? "轮换顺序与备用链保持不变" : "默认模型不可用，原选择已保留",
                      systemImage: detail.available ? "info.circle" : "exclamationmark.triangle")
                    .font(.desktop(.caption)).foregroundStyle(Color(nsColor: detail.available ? p.muted : p.warning))
            } else { HubEmpty(title: "选择预设以查看差异", symbol: "square.3.layers.3d") }
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
    }

    private func row(_ entry: HubRole) -> some View {
        let changed = differs(entry)
        let item = desk.item(entry.selector)
        let previous = desk.draft.role(entry.id)
        let before = desk.item(previous?.selector)?.title ?? "自动选择"
        return HStack(spacing: 6) {
            Circle().fill(Color(nsColor: p.accent)).frame(width: 4, height: 4).opacity(changed ? 1 : 0)
            Text(entry.title).lineLimit(1).frame(width: 71, alignment: .leading)
            if let item { ProviderMark(id: item.provider, size: 14, look: desk.look) }
            Text(item?.title ?? "自动选择").lineLimit(1).truncationMode(.middle).font(.desktop(.labelStrong))
            Spacer(minLength: 2)
            Text(item?.levels.isEmpty == false ? ModelRoleName.effort(entry.effort) : "—")
        }
        .foregroundStyle(Color(nsColor: changed ? p.ink : p.secondary))
        .frame(height: 28)
        .help("原来 \(before) · \(ModelRoleName.effort(previous?.effort)) → \(item?.title ?? "自动选择") · \(ModelRoleName.effort(entry.effort))")
    }
}
