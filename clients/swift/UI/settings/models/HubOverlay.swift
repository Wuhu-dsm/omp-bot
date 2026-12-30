import SwiftUI
import OmpClient

struct HubOverlay: View {
    @EnvironmentObject private var desk: ModelWorkspace
    let strip: HubStrip
    let height: CGFloat
    private var p: Palette { desk.look.palette }

    private var heading: (title: String, hint: String) {
        switch strip {
        case let .name(save): save ? ("保存模型预设", "保存角色与默认思考档位，轮换和备用链保持不变") : ("新建角色", "")
        case .help: ("模型中心快捷键", "")
        case .groups: ("模型预设", "应用后生效")
        case let .assign(item, protect): (protect ? "为谁设置备用？" : "分配角色", item.title)
        case let .effort(item, _, _, _): ("思考档位", item.title)
        case let .compact(item): ("压缩点", item.title)
        case let .confirm(action): (confirmation(action).title, "")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack(spacing: 9) {
                Text(heading.title).font(.glass(.panelTitle)).lineLimit(2)
                    .truncationMode(.middle).help(heading.title)
                if !heading.hint.isEmpty {
                    Text(heading.hint).font(.glass(.caption)).foregroundStyle(Color(nsColor: p.muted)).lineLimit(2)
                }
                Spacer(minLength: 0)
                if desk.previewBusy { ProgressView().controlSize(.small) }
                HubAction("返回", icon: "xmark", iconOnly: true) { desk.cancelOverlay() }
            }
            ViewThatFits(in: .vertical) {
                contents.fixedSize(horizontal: false, vertical: true)
                ScrollViewReader { proxy in
                    ScrollView { contents }
                        .onAppear { proxy.scrollTo(desk.cursor) }
                        .hubObserve(desk.cursor) { proxy.scrollTo($0) }
                }
            }
            .frame(maxHeight: max(55, height - 148))
            .fixedSize(horizontal: false, vertical: true)
            if let message = desk.message {
                Text(message).foregroundStyle(Color(nsColor: p.warning)).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 17).padding(.top, 11).padding(.bottom, 16)
        .background {
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(Color(nsColor: p.popover))
                .shadow(color: Color(nsColor: p.shadow).opacity(0.18), radius: 14, y: 3)
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private var contents: some View {
        switch strip {
        case let .name(save):
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    HubInput(field: .name, title: save ? "预设名，如 Daily" : "角色标识，如 reviewer")
                    HubAction("取消") { desk.cancelOverlay() }
                    HubAction(save ? "保存" : "下一步", primary: true,
                              disabled: !desk.editable || desk.nameProblem(save: save) != nil) { desk.submitName(save: save) }
                }
                if desk.message == nil {
                    Text(desk.nameProblem(save: save) ?? "以英文字母开头，可使用字母、数字、短横线和下划线，最多 64 个字符。")
                        .font(.glass(.caption))
                        .foregroundStyle(Color(nsColor: !desk.name.isEmpty && desk.nameProblem(save: save) != nil ? p.warning : p.muted))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        case let .confirm(action):
            let item = confirmation(action)
            VStack(alignment: .leading, spacing: 12) {
                Text(item.detail).font(.glass(.body)).fixedSize(horizontal: false, vertical: true)
                HStack {
                    Spacer()
                    HubAction("取消") { desk.cancelOverlay() }
                    HubAction(item.confirm, primary: true, destructive: item.destructive,
                              disabled: !desk.canConfirm(action)) { desk.confirm(action) }
                }
            }
        case let .compact(item):
            Text((item.compact.map { "当前模型的压缩点为 \($0.formatted()) 个词元。" } ?? "此模型未上报压缩点。")
                + "暂不支持单模型覆盖，可在「设置 → omp 设置 → 上下文」查看通用规则。")
                .fixedSize(horizontal: false, vertical: true)
        case .help: shortcuts
        case .groups:
            VStack(alignment: .leading, spacing: 10) {
                if desk.draft.names.isEmpty { Text("暂无预设。按 S 保存当前角色组。") }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 188), spacing: 9)], alignment: .leading) {
                    ForEach(desk.stripChoices.indices, id: \.self) { i in
                        let item = desk.stripChoices[i]
                        HStack(spacing: 4) {
                            chip(item, i)
                            if let id = item.preset, !id.isEmpty {
                                HubAction("删除 " + id, icon: "trash", iconOnly: true,
                                          disabled: !desk.editable || !desk.draft.personal.contains(id)) {
                                    desk.removePreset(id)
                                }
                            }
                        }
                    }
                }
                HStack {
                    Text("P / ⇧P 依次切换　·　Esc 返回").font(.glass(.caption)).foregroundStyle(Color(nsColor: p.muted))
                    Spacer()
                    HubAction("保存当前预设", disabled: !desk.editable) { desk.showName(save: true) }
                }
            }
        case let .assign(_, protect):
            let options = desk.stripChoices
            let split = options.firstIndex { if case .protect = $0.value { return true }; return false } ?? options.count
            VStack(alignment: .leading, spacing: 11) {
                if !protect { chips(options, 0..<split) }
                if split > 0 && split < options.count { Divider() }
                if split < options.count { chips(options, split..<options.count) }
                Text("← → 选择　·　回车确认　·　Esc 返回" + (protect ? "" : "　·　带勾的角色可取消指定"))
                    .font(.glass(.caption)).foregroundStyle(Color(nsColor: p.muted))
            }
        case let .effort(_, _, _, assigned):
            VStack(alignment: .leading, spacing: 11) {
                chips(desk.stripChoices, desk.stripChoices.indices)
                Text(assigned ? "已加入草稿。继承时使用默认档位，按 Esc 保留当前选择。" : "继承默认档位，按 ← → 选择其他档位。")
                    .font(.glass(.caption)).foregroundStyle(Color(nsColor: p.muted))
            }
        }
    }

    private func chips(_ items: [HubChoice], _ range: Range<Int>) -> some View {
        HubFlow(spacing: 7) {
            ForEach(range, id: \.self) { i in chip(items[i], i) }
        }
    }

    private func chip(_ option: HubChoice, _ i: Int) -> some View {
        let active = desk.cursor == i
        let unavailable = option.disabled || !desk.editable
        let preset = option.preset.flatMap { desk.previews[$0] }
        let model = preset?.roles.first { $0.id == "default" }.flatMap { desk.item($0.selector) }
        return Button {
            desk.chooseChip(i)
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    if option.held { Image(systemName: "checkmark").accessibilityHidden(true).font(.system(size: 11)) }
                    Text(option.title).lineLimit(1).truncationMode(.middle).font(.glass(.labelStrong))
                }
                .foregroundStyle(Color(nsColor: active || option.held ? p.accent : p.ink))
                if option.preset != nil {
                    let details = model.map { " · " + $0.title } ?? ""
                    Text(option.hint + details).font(.glass(.caption))
                        .lineLimit(1).foregroundStyle(Color(nsColor: p.muted))
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .frame(maxWidth: option.preset == nil ? nil : .infinity, alignment: .leading)
            .background {
                if active { GlassSelection(palette: p) }
                else { RoundedRectangle(cornerRadius: 10).fill(Color(nsColor: p.control).opacity(0.76)) }
            }
        }
        .id(i).disabled(unavailable).opacity(unavailable ? 0.4 : 1)
        .buttonStyle(GlassPress(motion: desk.look.animatesControls, radius: 10))
        .accessibilityValue(option.held ? "已选用" : "")
        .accessibilityAddTraits(active ? .isSelected : [])
        .help(option.hint)
    }

    private var shortcuts: some View {
        let rows = [
            ("Tab", "在范围和列表间切换"), ("⌘ F", "搜索模型或供应商"), ("⌥ R", "在角色与模型间切换"),
            ("↑ ↓", "选择条目"), ("↩", "打开或确认"), ("← →", "切换焦点或选项"),
            ("⌥ ← →", "切换用途或类别"), ("F", "添加备用模型"), ("T", "调整思考档位"),
            ("[ ]", "移动轮换或备用顺序"), ("C", "加入或退出轮换"), ("X", "恢复自动或删除备用"),
            ("K", "查看模型压缩点"), ("N", "新建角色"), ("S", "保存模型预设"),
            ("P / ⇧P", "切换预设"), ("⌘ ↩", "应用草稿"), ("Esc", "返回或取消"),
        ]
        return LazyVGrid(columns: [GridItem(.adaptive(minimum: 205))], alignment: .leading, spacing: 9) {
            ForEach(rows.indices, id: \.self) { i in
                HStack {
                    HubToken(title: rows[i].0, active: true).frame(width: 58, alignment: .leading)
                    Text(rows[i].1)
                }
            }
        }
    }

    private func deletionHint(_ name: String) -> String {
        guard desk.draft.group == name else { return "删除保存的角色分组。轮换顺序、备用链和已发送的消息不受影响。" }
        if desk.previewBusy { return "正在核对退出后的默认模型…" }
        guard let base = desk.previews[""], base.available else { return "配置中的默认模型不可用，已保留当前预设。" }
        let role = base.roles.first { $0.id == "default" }
        let title = desk.item(role?.selector)?.title ?? "自动选择"
        let warning = desk.draft.modified ? "未保存的角色调整将被放弃。" : ""
        return "将退出当前预设，恢复配置中的角色与默认模型（" + title + "）。" + warning + "轮换顺序与备用链保持不变。"
    }

    private func confirmation(_ value: HubConfirm) -> (title: String, detail: String, confirm: String, destructive: Bool) {
        switch value {
        case .discard: ("放弃未应用的修改？", "取消可继续编辑，已保存的配置不变。", "放弃修改", true)
        case let .removeRole(name):
            ("移除自定义角色「\(name)」？", "该角色也会从工作区共用的轮换与备用链中移除。其他会话的模型指派及已保存的预设保持不变。", "移除角色", true)
        case let .removeChain(owner):
            ("删除整条备用链？", "将移除「\(desk.ownerLabel(owner))」的 \(desk.draft.targets(owner).count) 个备用模型。其他备用链保持不变。", "删除整条", true)
        case let .replace(name):
            ("覆盖预设「\(name)」？", "将用当前角色和思考档位替换已保存的组合。", "确认覆盖", true)
        case let .delete(name):
            ("删除预设「\(name)」？", deletionHint(name), "删除", true)
        case .use: ("放弃未保存的角色调整？", "切换后，未保存为预设的角色和思考档位会丢失。", "切换预设", true)
        case .capacity:
            ("切换前需先压缩上下文", "当前上下文超出目标模型的窗口。此处仅保存选择，下一次发送前需先压缩。", "保留选择", false)
        }
    }
}
