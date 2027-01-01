import SwiftUI
import OmpClient

struct HubBrowserView: View {
    @EnvironmentObject private var desk: ModelWorkspace
    @Namespace private var cursor
    @Namespace private var tab
    let layout: HubLayout
    private var p: Palette { desk.look.palette }
    private var roles: Bool { desk.scope == .roles }
    private var focusID: String { roles ? desk.row.id : desk.selected }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if roles {
                if desk.managesRoles { roleTabs }
            } else if let target = desk.target {
                HStack(spacing: 7) {
                    HubAction("返回上一步", icon: "arrow.left", iconOnly: true) { desk.finishPicking() }
                    Text(taskText(target)).font(.desktop(.bodyStrong)).lineLimit(2).truncationMode(.middle)
                }
                .padding(.horizontal, 14).frame(height: 52)
            } else { kindTabs }
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if roles {
                            if desk.rows.isEmpty { HubEmpty(title: "没有匹配的角色") }
                            else { roleRows }
                        } else if desk.filtering {
                            ProgressView("正在筛选…").controlSize(.small)
                                .frame(maxWidth: .infinity).padding(.top, 34)
                        } else if desk.choices.isEmpty { empty }
                        else { modelRows }
                    }
                    .padding(.horizontal, layout.small ? 7 : 12).padding(.bottom, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .animation(desk.look.animatesControls ? DesktopMotion.selection : nil, value: focusID)
                }
                .background {
                    GeometryReader { area in
                        let rows = max(1, Int(area.size.height / (roles ? 52 : 40)))
                        Color.clear.onAppear { desk.pageStep = rows }.hubObserve(rows) { desk.pageStep = $0 }
                    }
                }
                .onAppear { proxy.scrollTo(focusID) }
                .hubObserve(focusID) { proxy.scrollTo($0) }
                .hubObserve(desk.filtering) { if !$0 { proxy.scrollTo(focusID) } }
            }
        }
    }

    private func taskText(_ target: HubTask) -> String {
        switch target {
        case let .assign(role): "为「\(ModelRoleName.label(role))」选择模型"
        case let .backup(owner, index): "为「\(desk.ownerLabel(owner))」\(index == nil ? "添加" : "替换")备用模型"
        case .protect: "先选择需要备用链的主模型"
        }
    }

    private var empty: some View {
        VStack {
            if desk.page?.items.isEmpty == true {
                HubEmpty(title: "暂无可用模型", detail: "请先检查供应商授权和登录状态。", symbol: "lock")
            } else {
                let filtered = !desk.query.isEmpty || desk.ability != .all || desk.kind != nil
                HubEmpty(title: "没有匹配的模型",
                         detail: filtered ? "" : "当前范围没有符合用途与授权条件的模型。")
                if filtered { HubAction("清除筛选") { desk.clearFilters() } }
            }
        }
        .frame(maxWidth: .infinity).padding(.vertical, 15)
    }

    private var roleTabs: some View {
        let all = desk.draft.roles
        let chat = all.filter { $0.section == .chat }.count
        let options: [(value: ModelCenter.Role.Section?, title: String)] = [
            (nil, "全部 \(all.count)"), (.chat, "对话 \(chat)"), (.kind, "专项 \(all.count - chat)"),
        ]
        return HStack(spacing: 8) {
            DesktopSegments(options: options, selection: Binding(get: { desk.section }, set: { section in
                desk.section = section
                desk.keepVisibleSelection()
            }), palette: p, motion: desk.look.animatesControls)
            .accessibilityLabel("角色类别")
            Spacer(minLength: 2)
            Button { desk.present(.groups) } label: {
                HStack(spacing: 5) {
                    Image(systemName: "sparkles")
                    if !layout.small {
                        Text(desk.draft.group ?? "切换预设").lineLimit(1).truncationMode(.middle)
                    }
                    if desk.draft.modified { Circle().frame(width: 5, height: 5) }
                    NianGaoSymbol(.down, desk.look, size: 14)
                }
                .foregroundStyle(Color(nsColor: p.accent))
                .padding(.horizontal, 7).frame(height: 28)
            }
            .buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p))
            .help("管理模型预设")
        }
        .padding(.horizontal, 14).frame(height: 52)
    }

    private var kindTabs: some View {
        let kinds: [String?] = [nil] + (desk.page?.kinds ?? [])
        let width: CGFloat = layout.small ? 27 : layout.condensed ? 29 : 33
        let first: CGFloat = layout.condensed ? 60 : 68
        let span = first + (width + 2) * CGFloat(kinds.count - 1)
        return ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    ForEach(kinds, id: \.self) { id in
                        let info = HubKind(id ?? "")
                        let active = id == desk.kind
                        Button {
                            desk.kind = active ? nil : id
                            desk.browse()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: info.icon).font(.desktop(.label)).frame(width: 16)
                                if id == nil { Text(info.name).font(.desktop(.captionStrong)) }
                            }
                            .foregroundStyle(Color(nsColor: active ? p.ink : p.muted))
                            .frame(width: id == nil ? first : width, height: 29)
                            .background {
                                if active {
                                    DesktopSurface(palette: p, role: .thumb, radius: 15)
                                        .shadow(color: .black.opacity(0.08), radius: 2, y: 1)
                                        .matchedGeometryEffect(id: "kind", in: tab)
                                }
                            }
                        }
                        .id(id ?? "").buttonStyle(DesktopPress(motion: desk.look.animatesControls, radius: 15, palette: p))
                        .help(info.name).accessibilityLabel(info.name)
                        .accessibilityAddTraits(active ? .isSelected : [])
                    }
                }
            }
            .frame(maxWidth: span).frame(height: 29)
            .padding(3)
            .background(Color(nsColor: p.dark ? p.row : p.panel), in: Capsule())
            .animation(desk.look.animatesControls ? DesktopMotion.selection : nil, value: desk.kind)
            .hubObserve(desk.kind) { proxy.scrollTo($0 ?? "") }
        }
        .padding(.horizontal, layout.small ? 8 : layout.condensed ? 11 : 14)
        .padding(.top, layout.short ? 8 : 13).padding(.bottom, 7)
    }

    private func metrics(_ model: ModelCenter.Item?) -> some View {
        HStack(spacing: layout.small ? 4 : 11) {
            if layout.showMetrics {
                Text(model == nil ? "智能" : model?.intelligence?.formatted() ?? "")
                    .frame(width: layout.small ? 29 : 34, alignment: .trailing)
                Text(model == nil ? "t/s" : model?.speed.map { "~" + $0.rounded().formatted() } ?? "")
                    .frame(width: layout.small ? 31 : 37, alignment: .trailing)
            }
            HubCheck().opacity(model?.id == desk.currentModel ? 1 : 0).frame(width: 18)
        }
        .font(.desktop(.caption)).lineLimit(1).monospacedDigit()
        .foregroundStyle(Color(nsColor: p.muted))
    }

    private func heading(_ name: String, count: Int, first: Bool) -> some View {
        HStack(spacing: 7) {
            Text(name).font(.desktop(.captionStrong)).lineLimit(1)
            if !roles { Text(String(count)).font(.desktop(.micro)).foregroundStyle(Color(nsColor: p.faint)) }
            Spacer(minLength: 2)
            if first && !roles { metrics(nil) }
        }
        .foregroundStyle(Color(nsColor: p.muted))
        .padding(.horizontal, layout.small ? 7 : 10)
        .frame(height: first && !roles ? 27 : 33)
        .padding(.top, first ? 3 : 8)
    }

    @ViewBuilder private var modelRows: some View {
        let sections = desk.modelSections
        ForEach(sections) { section in
            heading(section.title, count: section.items.count, first: sections.first?.id == section.id)
            ForEach(section.items, id: \.selector) { model in
                modelRow(model).id(model.selector)
            }
        }
    }

    private func modelRow(_ model: ModelCenter.Item) -> some View {
        let selected = desk.selected == model.selector
        let current = desk.currentModel == model.id
        let associated = desk.draft.roles.filter { $0.selector == model.selector }
        return Button {
            desk.field = nil
            desk.rail = false
            if selected { desk.enter() }
            else { desk.selected = model.selector }
        } label: {
            HStack(spacing: layout.small ? 7 : 9) {
                ProviderMark(id: model.provider, size: 18, look: desk.look)
                Text(model.id).lineLimit(1).truncationMode(.middle)
                    .font(.desktop(selected ? .labelStrong : .label, size: layout.small ? 13 : 13.5))
                    .layoutPriority(1)
                if layout.roleCount > 0, let first = associated.first {
                    ViewThatFits(in: .horizontal) {
                        if layout.roleCount > 1 {
                            HStack(spacing: 5) {
                                ForEach(associated.prefix(layout.roleCount)) { HubTag(title: $0.title, marked: true) }
                            }.fixedSize()
                        }
                        HubTag(title: first.title, marked: true).fixedSize()
                        Color.clear.frame(width: 0)
                    }
                }
                Spacer(minLength: 0)
                metrics(model).fixedSize()
            }
            .padding(.horizontal, layout.small ? 7 : 10).frame(height: 39)
            .background(HubHighlight(active: selected, namespace: cursor))
        }
        .buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p))
        .padding(.bottom, 1)
        .help(model.selector + (current ? " · 当前会话" : ""))
        .accessibilityValue(current ? "当前会话" : "")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    @ViewBuilder private var roleRows: some View {
        let sections = desk.roleSections
        ForEach(sections) { group in
            heading(group.title, count: group.items.count, first: sections.first?.id == group.id)
            ForEach(group.items) { row in
                let selected = row == desk.row
                Button {
                    desk.field = nil
                    desk.rail = false
                    if selected { desk.enter() }
                    else { desk.row = row }
                } label: {
                    Group {
                        if !desk.managesRoles, case let .role(id) = row { roleSummary(id, model: desk.origin(row)) }
                        else { roleLabel(row) }
                    }
                    .padding(.horizontal, 12).frame(height: desk.managesRoles ? 36 : 52)
                    .background(HubHighlight(active: selected, namespace: cursor))
                }
                .buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p)).id(row.id)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
    }

    private func roleSummary(_ id: String, model: ModelCenter.Item?) -> some View {
        HStack(spacing: 9) {
            VStack(alignment: .leading, spacing: 2) {
                Text(ModelRoleName.label(id)).font(.desktop(.bodyStrong))
                Text("@" + id).font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
            }
            Spacer(minLength: 0)
            if let model, layout.showMetrics { ProviderMark(id: model.provider, size: 16, look: desk.look) }
            Text(model?.title ?? "未分配")
                .font(.desktop(layout.small ? .caption : .label)).foregroundStyle(Color(nsColor: p.muted))
            NianGaoSymbol(.right, desk.look, size: 15).foregroundStyle(Color(nsColor: p.muted))
        }
        .lineLimit(1).truncationMode(.middle)
    }

    private func roleLabel(_ row: HubRow) -> some View {
        let item = desk.origin(row)
        return HStack(spacing: 7) {
            switch row {
            case let .role(id):
                let role = desk.draft.role(id)
                Text(ModelRoleName.label(id)).font(.desktop(.labelStrong))
                    .foregroundStyle(Color(nsColor: p.ink))
                if let index = desk.draft.rotation.firstIndex(of: id) {
                    HubToken(title: "轮换 \(index + 1)", active: true)
                }
                if role?.title != id { Text(id).font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted)) }
                Spacer(minLength: 3)
                let auto = role?.automatic == true
                Text(item.map { (auto ? "自动 → " : "") + $0.id } ?? (auto ? "自动" : "—"))
                    .truncationMode(.middle)
                effort(item, role?.effort)
            case let .backup(owner, index):
                Image(systemName: "arrow.turn.down.right").padding(.leading, 14)
                Text("备用 \(index + 1)").foregroundStyle(Color(nsColor: p.muted))
                if let item { ProviderMark(id: item.provider, size: 15, look: desk.look) }
                Text(item?.selector ?? "不可用").truncationMode(.middle)
                Spacer(minLength: 3)
                let entries = desk.draft.targets(owner)
                effort(item, entries.indices.contains(index) ? entries[index].effort : nil)
            case let .chain(owner):
                Image(systemName: "point.3.connected.trianglepath.dotted")
                Text(desk.ownerLabel(owner)).font(.desktop(.labelStrong))
                Spacer()
                Text("\(desk.draft.targets(owner).count) 个备用").foregroundStyle(Color(nsColor: p.muted))
            case .newRole, .newChain:
                Label(row == .newRole ? "新建角色…" : "新建模型备用链…", systemImage: "plus")
                    .foregroundStyle(Color(nsColor: desk.row == row ? p.ink : p.accent))
                Spacer()
            }
        }
        .lineLimit(1)
    }

    private func effort(_ item: ModelCenter.Item?, _ value: String?) -> some View {
        Text(item?.levels.isEmpty == false ? ModelRoleName.effort(value) : "—")
            .frame(width: 50, alignment: .trailing)
    }
}

struct HubKind {
    let name, icon: String
    init(_ id: String) {
        (name, icon) = switch id {
        case "": ("全部", "square.grid.2x2")
        case "chat": ("对话", "bubble.left")
        case "tiny": ("小模型", "bolt")
        case "image": ("图像生成", "photo")
        case "tts": ("朗读", "speaker.wave.2")
        case "stt": ("听写", "mic")
        case "search": ("搜索", "magnifyingglass")
        case "judge": ("评审", "scalemass")
        case "embedding": ("嵌入", "square.grid.3x3")
        case "rerank": ("重排", "list.number")
        case "video": ("视频", "video")
        default: (id, "square.dashed")
        }
    }
}
