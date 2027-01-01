import SwiftUI
import OmpClient

struct HubDetails: View {
    @EnvironmentObject private var desk: ModelWorkspace
    private var p: Palette { desk.look.palette }
    let layout: HubLayout

    var body: some View {
        GeometryReader { box in
            ScrollViewReader { reader in
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Color.clear.frame(height: 0).id("start")
                        if desk.scope == .roles {
                            if desk.rows.isEmpty { HubEmpty(title: "暂无角色详情", symbol: "star") }
                            else if desk.managesRoles { roleDetails }
                            else if case let .role(id) = desk.row {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(ModelRoleName.label(id)).font(.desktop(.title, size: 17))
                                    Text("@" + id).foregroundStyle(Color(nsColor: p.muted))
                                }
                                Divider()
                                if id == "advisor" { advisorPolicy }
                                if let item = desk.selectedItem { modelFacts(item) }
                                else { HubEmpty(title: "尚未分配模型", symbol: "cpu") }
                            }
                        } else if let item = desk.selectedItem {
                            modelFacts(item, showGraph: true)
                        } else if !desk.filtering {
                            HubEmpty(title: "暂无模型详情", symbol: "cpu")
                        }
                        Color.clear.frame(height: 2).id("end")
                    }
                    .padding(.horizontal, layout.inset).padding(.top, layout.inset - 12).padding(.bottom, 13)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(GeometryReader { frame in
                        let clipped = frame.frame(in: .global).maxY > box.frame(in: .global).maxY + 4
                        Color.clear.onAppear { desk.moreAvailable = clipped }
                            .hubObserve(clipped) { desk.moreAvailable = $0 }
                    })
                }
                .hubObserve(desk.scope == .roles ? desk.row.id : desk.selected) { _ in reader.scrollTo("start", anchor: .top) }
                .overlay(alignment: .bottom) {
                    if desk.moreAvailable {
                        HubAction("查看更多", icon: "chevron.down", iconOnly: true) {
                            withAnimation(desk.look.animatesControls ? DesktopMotion.selection : nil) {
                                if layout.iconsOnly && !desk.info { desk.info = true }
                                else { reader.scrollTo("end", anchor: .bottom) }
                            }
                        }
                        .background(DesktopSurface(palette: p, role: .tile, radius: 14))
                        .padding(.bottom, 5)
                    }
                }
            }
        }
    }

    @ViewBuilder private var roleDetails: some View {
        if let owner = desk.row.owner {
            let role = owner.type == .role ? desk.draft.role(owner.id) : nil
            let backup = desk.row.index
            let item = desk.origin(desk.row)
            let title = backup.map { "备用 \($0 + 1)" } ?? desk.ownerLabel(owner)
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.desktop(.title))
                Text(ownerHint(owner, role: role, backup: backup)).font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
            }
            if role?.id == "advisor", backup == nil { advisorPolicy }
            if !desk.isChain {
                if let item {
                    HStack(spacing: 10) {
                        ProviderMark(id: item.provider, size: 20, look: desk.look)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(item.title).font(.desktop(.labelStrong))
                            Text(item.selector + " · " + (backup != nil ? "备用" : role?.automatic == true ? "自动选择" : "已指定"))
                                .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
                        }
                    }
                    .padding(.vertical, 4)
                    if !item.levels.isEmpty {
                        HStack {
                            Text("思考档位").font(.desktop(.labelStrong))
                            Spacer()
                            HubAction(ModelRoleName.effort(assignedLevel(owner, role, backup)),
                                      icon: "chevron.down", disabled: !desk.editable || !desk.canThink) { desk.editEffort() }
                                .background(DesktopSurface(palette: p, role: .tile, radius: 14))
                        }
                    }
                } else { Text("未指定可用模型，请检查角色用途或供应商授权。").foregroundStyle(Color(nsColor: p.muted)) }
                if let role, backup == nil, role.custom && !role.automatic {
                    HubAction("移除角色", icon: "trash", destructive: true, disabled: !desk.editable) {
                        desk.clear(.role(role.id))
                    }
                } else if let role, backup == nil {
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("自动选择").font(.desktop(.labelStrong))
                            Text(role.automatic ? "由系统选择适用模型。" : "开启后清除指定模型。")
                                .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
                        }
                        Spacer()
                        Toggle("自动选择", isOn: Binding(get: { role.automatic }, set: { automatic in
                            if automatic { desk.clear(.role(role.id)) }
                            else { desk.startPicking(.assign(role.id), selected: item) }
                        })).labelsHidden().buttonPointer().toggleStyle(.switch).controlSize(.small).disabled(!desk.editable)
                    }
                }
            }
            if role?.section != .kind { chain(owner) }
            if let role, desk.canCycle { rotation(role.id) }
            if let item {
                Divider().padding(.vertical, 3)
                Text("模型规格").font(.desktop(.title))
                modelFacts(item)
            }
        } else {
            let new = desk.row == .newRole
            HubEmpty(title: new ? "新建角色" : "新建模型备用链",
                     detail: new ? "命名后选择用于该角色的对话模型。" : "先选主模型，再选择保护范围和备用项。",
                     symbol: new ? "sparkles" : "point.3.connected.trianglepath.dotted")
            if !new { policy }
        }
    }

    private var advisorPolicy: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("独立请求和用量").font(.desktop(.title))
                Spacer()
                HubToken(title: desk.advisorStatus)
            }
            Text(desk.advisorDetail).font(.desktop(.caption)).fixedSize(horizontal: false, vertical: true)
                .foregroundStyle(Color(nsColor: p.muted))
            if desk.managesRoles {
                HubAction("查看策略设置", icon: "gearshape",
                          disabled: desk.context.connection?.supportsPreferences != true || desk.draft.dirty) {
                    desk.context.show(.settings)
                }
            }
        }.task { await desk.inspectAdvisor() }
    }

    private func ownerHint(_ owner: ModelCenter.Owner, role: HubRole?, backup: Int?) -> String {
        if backup != nil { return desk.ownerLabel(owner) + " 的备用模型" }
        if let role { return "@\(role.id)　·　" + (role.section == .chat ? "对话角色" : "类型角色") }
        return owner.type == .provider ? "供应商下的获准模型共用这条备用链" : "仅适用于指定模型"
    }

    private func assignedLevel(_ owner: ModelCenter.Owner, _ role: HubRole?, _ index: Int?) -> String? {
        let entries = desk.draft.targets(owner)
        if let index, entries.indices.contains(index) { return entries[index].effort }
        return role?.effort
    }

    private func slot(_ entry: HubRow, _ i: Int, _ count: Int, title: String, level: String? = nil) -> some View {
        HStack(spacing: 0) {
            Button {
                if case let .role(id) = entry { desk.showRole(id) }
                else { desk.row = entry }
            } label: {
                HStack(spacing: 5) {
                    HubToken(title: String(i + 1), active: true)
                    Text(title).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 2)
                    if let level { Text(level).foregroundStyle(Color(nsColor: p.muted)) }
                }
                .contentShape(Rectangle())
            }.buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p)).help(title)
            HubAction("上移", icon: "chevron.up", iconOnly: true, disabled: !desk.editable || i == 0) {
                desk.move(entry, -1)
            }
            HubAction("下移", icon: "chevron.down", iconOnly: true, disabled: !desk.editable || i + 1 == count) {
                desk.move(entry, 1)
            }
            if entry.index != nil {
                HubAction("移除备用 \(i + 1)", icon: "minus", iconOnly: true, disabled: !desk.editable) {
                    desk.clear(entry)
                }
            }
        }
        .padding(.leading, 4).frame(height: 29)
        .background { if desk.row == entry { DesktopSelection(palette: p) } }
    }

    @ViewBuilder private func chain(_ owner: ModelCenter.Owner) -> some View {
        let entries = desk.draft.targets(owner)
        Divider().padding(.vertical, 3)
        HStack {
            Text(owner.type == .role ? "角色备用链" : "模型备用链").font(.desktop(.title))
            Spacer()
            HubAction("添加", icon: "plus", disabled: !desk.editable || !desk.canAdd(owner)) { desk.add(owner) }
        }
        if entries.isEmpty { Text("还没有备用模型。").foregroundStyle(Color(nsColor: p.muted)) }
        else {
            VStack(spacing: 3) {
                ForEach(entries.indices, id: \.self) { i in
                    let entry = entries[i]
                    let valid = desk.sources(owner).contains(entry.model)
                    let adjustable = desk.item(id: entry.model)?.levels.isEmpty == false
                    slot(.backup(owner, i), i, entries.count, title: entry.model,
                         level: valid ? (adjustable ? ModelRoleName.effort(entry.effort) : nil) : "已跳过")
                }
            }
            HubAction("删除整条", icon: "trash", destructive: true, disabled: !desk.editable) {
                desk.clear(.chain(owner))
            }
        }
        policy
        if owner.type != .role {
            Text("匹配顺序　指定模型 → 供应商 → 角色 → 默认").font(.desktop(.caption))
                .foregroundStyle(Color(nsColor: p.muted))
        }
    }

    private var policy: some View {
        VStack(alignment: .leading, spacing: 6) {
            Toggle("允许按顺序回退", isOn: Binding(
                get: { desk.draft.policy == true },
                set: { desk.setPolicy($0) }
            )).buttonPointer().toggleStyle(.switch).controlSize(.small)
                .disabled(!desk.editable || desk.draft.policy == nil)
            Text(desk.draft.policy == nil ? "当前工作区未授权回退。" :
                    desk.draft.policy == true ? "授权范围内依次尝试，跳过原模型及不可用项。" : "已保留顺序，发生错误时不会切换。")
                .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder private func rotation(_ id: String) -> some View {
        let order = desk.draft.rotation
        Divider().padding(.vertical, 3)
        HStack {
            Text("角色轮换").font(.desktop(.title))
            Spacer()
            HubAction(order.contains(id) ? "退出" : "加入", disabled: !desk.editable) { desk.toggleCycle(id) }
        }
        VStack(spacing: 3) {
            ForEach(order.indices, id: \.self) { index in
                let role = order[index]
                slot(.role(role), index, order.count, title: ModelRoleName.label(role))
            }
        }
    }

    private func fact(_ name: String, _ value: String?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(name).foregroundStyle(Color(nsColor: p.muted)).fixedSize()
            Spacer(minLength: 0)
            Text(value ?? "未上报").multilineTextAlignment(.trailing).monospacedDigit()
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func price(_ value: Double?) -> String? {
        value.map { "$" + $0.formatted(.number.precision(.fractionLength(0...8))) }
    }

    private func media(_ value: String) -> String {
        switch value {
        case "text": "文本"
        case "image": "图像"
        case "audio": "音频"
        case "video": "视频"
        default: value
        }
    }

    @ViewBuilder private func graph(_ item: ModelCenter.Item) -> some View {
        let visible = Set(desk.choices.map(\.selector))
        if item.kind == "chat", let page = desk.results,
           page.points.contains(where: { $0.price > 0 && !visible.isDisjoint(with: $0.routes) }) {
            ModelFrontier(page: page, selected: item.selector, palette: p, selectors: visible,
                          motion: desk.look.animatesControls) { selector in
                desk.rail = false
                desk.selected = selector
            }
            .frame(height: min(208, layout.inspector(assigning: false) * 0.70))
            .padding(.bottom, 6)
        }
    }

    private func summary(_ item: ModelCenter.Item) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(item.title).font(.desktop(.title, size: layout.stacked ? 16 : 19))
                .fixedSize(horizontal: false, vertical: true)
            Text(item.selector).font(.desktop(.caption))
                .foregroundStyle(Color(nsColor: p.muted)).textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
            HubFlow(spacing: 5) {
                if desk.currentModel == item.id { HubTag(title: "当前") }
                if !item.levels.isEmpty { HubTag(title: "推理") }
                if item.vision == true { HubTag(title: "视觉") }
                if item.kind != "chat" { HubTag(title: HubKind(item.kind).name) }
            }
        }
    }

    @ViewBuilder private func modelFacts(_ item: ModelCenter.Item, showGraph: Bool = false) -> some View {
        if layout.stacked && showGraph {
            HStack(alignment: .top, spacing: 12) {
                summary(item)
                graph(item).frame(maxWidth: layout.size.width * 0.37)
            }
        } else {
            if showGraph { graph(item) }
            summary(item)
        }
        VStack(alignment: .leading, spacing: 12) {
            fact("上下文", item.context.formatted())
            if let compact = item.compact {
                let ratio = Double(compact) / Double(item.context)
                fact("自动压缩", compact.formatted() + " · " + ratio.formatted(.percent.precision(.fractionLength(0))))
            }
            if let limit = item.maximum { fact("最大输出", limit.formatted()) }
            if let detail = item.priceDetail, !detail.isEmpty { fact("价格", detail) }
            else if let cost = item.cost {
                let normal = [price(cost.input).map { $0 + " 输入" }, price(cost.output).map { $0 + " 输出" }]
                let cached = [price(cost.cacheRead).map { $0 + " 缓存读" }, price(cost.cacheWrite).map { $0 + " 缓存写" }]
                let rows = [normal, cached].map { $0.compactMap { $0 }.joined(separator: " · ") }.filter { !$0.isEmpty }
                fact("价格 / 百万", rows.joined(separator: "\n"))
            }
            if let speed = item.speed { fact("速度", speed.rounded().formatted() + " t/s") }
            if let score = item.intelligence { fact("智能评分", score.formatted()) }
            if let input = item.input { fact("输入", input.map(media).joined(separator: "、")) }
            if !item.levels.isEmpty { fact("推理", "支持") }
        }
        .font(.desktop(.caption, size: layout.small ? 12 : 12.5))
        .padding(.vertical, 5)
        if let used = desk.context.session.snapshot.usage?.used, used > item.context {
            Text("当前上下文超出窗口，下一次发送前需先压缩。").foregroundStyle(Color(nsColor: p.warning))
        }
        let roles = desk.draft.roles.filter { $0.selector == item.selector }
        if !roles.isEmpty {
            Divider()
            Text("已分配角色").font(.desktop(.captionStrong)).foregroundStyle(Color(nsColor: p.muted))
            HubFlow(spacing: 5) {
                ForEach(roles) { role in
                    HubTag(title: role.title).help(role.automatic ? "自动选择" : "已指定")
                }
            }
        }
        Divider()
        VStack(alignment: .leading, spacing: 10) {
            fact("图片", item.vision.map { $0 ? "支持" : "不支持" })
            fact("原生工具", item.tools.map { $0 ? "支持" : "不支持" })
            fact("思考档位", item.levels.isEmpty ? "不可调" : item.levels.map(ModelRoleName.effort).joined(separator: " · "))
            if let tier = item.tier { fact("服务档位", tier) }
        }
        .font(.desktop(.caption))
        HubAction("查看压缩规则", icon: "info.circle") { desk.present(.compact(item)) }
        if showGraph && desk.target == nil && desk.managesRoles && item.kind == "chat" {
            HubAction("设置备用", icon: "point.3.connected.trianglepath.dotted", disabled: !desk.editable) {
                desk.present(.backupPlan(item, protect: false))
            }
        }
    }
}

extension ModelWorkspace {
    var advisorStatus: String {
        guard !stale && valid, let advisor else { return "未知" }
        if advisor.consumer == .policy && advisor.access == .policy && advisor.reload == .next {
            return advisor.category
        }
        if advisor.consumer == .disabled && advisor.access == .readonly && advisor.reason == "not-authorized" {
            return "未授权"
        }
        return "未知"
    }

    var advisorDetail: String {
        let policy = valid && !stale && advisor?.consumer == .policy && advisor?.access == .policy &&
            advisor?.reload == .next ? advisor?.explanation : nil
        return "分配角色不会开启顾问。" + (policy ?? "需另行获得工作区授权，实际调用单独计量。")
    }
}
