import SwiftUI
import OmpClient

struct HubBrowserView: View {
    @EnvironmentObject private var desk: ModelWorkspace
    @Namespace private var cursor
    let compact: Bool
    private var p: Palette { desk.look.palette }
    private var roles: Bool { desk.scope == .roles }
    private var focusID: String { roles ? desk.row.id : desk.selected }

    private var doubleClicked: Bool {
        guard let event = NSApp.currentEvent, event.type == .leftMouseDown || event.type == .leftMouseUp else { return false }
        return event.clickCount == 2
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                if roles { roleTabs }
                else { kindTabs }
            }
            .padding(.horizontal, 14)
            .frame(height: compact ? 48 : 52)
            Divider()
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        if roles { roleRows }
                        else {
                            if let target = desk.target {
                                Label(taskText(target), systemImage: "arrow.left.arrow.right")
                                    .font(.desktop(.captionStrong))
                                    .foregroundStyle(Color(nsColor: p.accent))
                                    .padding(.horizontal, 12).padding(.vertical, 8)
                            }
                            if desk.filtering {
                                ProgressView("正在筛选…").controlSize(.small)
                                    .frame(maxWidth: .infinity).padding(.top, 34)
                            } else if desk.choices.isEmpty { empty }
                            else { modelRows }
                        }
                    }
                    .padding(.horizontal, 11).padding(.bottom, 14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .animation(desk.look.animatesControls ? DesktopMotion.selection : nil, value: focusID)
                }
                .onAppear { proxy.scrollTo(focusID) }
                .hubObserve(focusID) { proxy.scrollTo($0) }
                .hubObserve(desk.filtering) { if !$0 { proxy.scrollTo(focusID) } }
            }
        }
    }

    private func taskText(_ target: HubTask) -> String {
        switch target {
        case let .assign(role): "为「\(ModelRoleName.label(role))」指定模型"
        case let .backup(owner, index): "为「\(desk.ownerLabel(owner))」\(index == nil ? "添加" : "替换")备用模型"
        case .protect: "先选择需要备用链的主模型"
        }
    }

    @ViewBuilder private var empty: some View {
        VStack {
            let unsigned = desk.scope.provider.map { !desk.scopeAuthorized($0) } ?? false
            let filtered = !desk.query.isEmpty || desk.ability != .all || desk.kind != nil
            if unsigned || desk.page?.items.isEmpty == true {
                HubEmpty(title: "暂无可用模型", detail: "请先检查供应商授权和登录状态。", symbol: "lock")
                HubAction("管理账号", disabled: !desk.editable || desk.draft.dirty) { desk.context.show(.accounts) }
            } else {
                HubEmpty(title: "没有匹配的模型",
                         detail: filtered ? "" : "当前范围没有符合用途与授权条件的模型。")
                if filtered { HubAction("清除筛选") { desk.clearFilters() } }
            }
        }
        .frame(maxWidth: .infinity).padding(.vertical, 15)
    }

    @ViewBuilder private var roleTabs: some View {
        let all = desk.draft.roles
        let chat = all.filter { $0.section == .chat }.count
        let options: [(value: ModelCenter.Role.Section?, title: String)] = [
            (nil, "全部 \(all.count)"), (.chat, "对话 \(chat)"), (.kind, "类型 \(all.count - chat)"),
        ]
        DesktopSegments(options: options, selection: Binding(get: { desk.section }, set: { section in
            desk.section = section
            desk.info = false
            desk.keepVisibleSelection()
        }), palette: p, motion: desk.look.animatesControls)
        .accessibilityLabel("角色类别")
        Spacer(minLength: 2)
        Button { desk.present(.groups) } label: {
            HStack(spacing: 6) {
                Image(systemName: "sparkles")
                Text(desk.draft.group ?? "切换预设").lineLimit(1).truncationMode(.middle)
                if desk.draft.modified { Circle().frame(width: 5, height: 5) }
                NianGaoSymbol(.down, desk.look, size: 14)
            }
            .foregroundStyle(Color(nsColor: p.accent))
            .padding(.horizontal, 7).frame(height: 28)
        }
        .buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p))
        .help("管理模型预设")
    }

    @ViewBuilder private var kindTabs: some View {
        let kinds = [""] + (desk.page?.kinds ?? [])
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    ForEach(kinds, id: \.self) { id in
                        let info = HubKind(id)
                        let active = id == (desk.kind ?? "")
                        Button {
                            desk.kind = id.isEmpty ? nil : id
                            desk.browse()
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: info.icon).frame(width: 16)
                                if id.isEmpty { Text(info.name) }
                            }
                            .font(.desktop(.labelStrong))
                            .foregroundStyle(Color(nsColor: active ? p.ink : p.secondary))
                            .padding(.horizontal, 7).frame(height: 28)
                            .background { if active { DesktopSurface(palette: p, role: .thumb) } }
                        }
                        .id(id).buttonStyle(DesktopPress(motion: desk.look.animatesControls, radius: 14, palette: p))
                        .help(info.name).accessibilityLabel(info.name)
                        .accessibilityAddTraits(active ? .isSelected : [])
                    }
                }
            }
            .padding(4)
            .background(Color(nsColor: p.track), in: Capsule())
            .animation(desk.look.animatesControls ? DesktopMotion.selection : nil, value: desk.kind)
            .hubObserve(desk.kind) { proxy.scrollTo($0 ?? "") }
        }
        Picker("能力", selection: Binding(get: { desk.ability }, set: {
            desk.ability = $0
            desk.keepVisibleSelection()
        })) {
            ForEach(HubAbility.allCases, id: \.rawValue) { Text($0.rawValue).tag($0) }
        }
        .pickerStyle(.menu).labelsHidden().controlSize(.small).frame(width: 97)
    }

    private func heading(_ name: String, count: Int, metrics: Bool = false) -> some View {
        HStack(spacing: 6) {
            Text(name).font(.desktop(.captionStrong)).lineLimit(1)
            HubToken(title: String(count))
            Spacer(minLength: 6)
            if metrics {
                Text("智能度").frame(width: 43, alignment: .trailing)
                Text("t/s").frame(width: 46, alignment: .trailing)
                Color.clear.frame(width: 15, height: 1)
            } else if roles && name != "模型备用链" {
                Text("模型")
                Text("思考").frame(width: 50, alignment: .trailing)
            }
        }
        .font(.desktop(.caption)).foregroundStyle(Color(nsColor: p.muted))
        .padding(.horizontal, 12).padding(.top, compact ? 7 : 13).padding(.bottom, compact ? 4 : 6)
    }

    @ViewBuilder private var modelRows: some View {
        let sections = desk.modelSections
        ForEach(sections) { section in
            heading(section.title, count: section.items.count, metrics: sections.first?.id == section.id)
            ForEach(section.items, id: \.selector) { model in
                let selected = desk.selected == model.selector
                let current = desk.appliedModel == model.id
                let roles = desk.draft.roles.filter { $0.selector == model.selector }
                Button {
                    desk.field = nil
                    desk.rail = false
                    desk.selected = model.selector
                    if selected && doubleClicked { desk.enter() }
                } label: {
                    HStack(spacing: 6) {
                        ProviderMark(id: model.provider, size: 18, look: desk.look)
                        let prefix = Text(model.providerLabel + " / ").font(.desktop(.label)).foregroundColor(Color(nsColor: p.muted))
                        let label = Text(model.id).foregroundColor(Color(nsColor: p.ink))
                        Text("\(prefix)\(label)")
                            .lineLimit(1).truncationMode(.middle)
                            .font(.desktop(.labelStrong)).layoutPriority(1)
                        if let first = roles.first {
                            ViewThatFits(in: .horizontal) {
                                HStack(spacing: 4) {
                                    ForEach(roles.prefix(2)) { HubToken(title: $0.title, active: !$0.automatic) }
                                }.fixedSize()
                                HubToken(title: first.title, active: !first.automatic).fixedSize()
                                Color.clear.frame(width: 0)
                            }
                        }
                        Spacer(minLength: 0)
                        Text(model.intelligence?.formatted() ?? "—").frame(width: 43, alignment: .trailing)
                        Text(model.speed.map { "~" + $0.formatted() } ?? "—").frame(width: 46, alignment: .trailing)
                        NianGaoSymbol(.tick, desk.look, size: 15).foregroundStyle(Color(nsColor: p.accent))
                            .opacity(current ? 1 : 0)
                    }
                    .lineLimit(1).monospacedDigit()
                    .padding(.horizontal, 12).frame(height: compact ? 36 : 40)
                    .background(HubHighlight(active: selected, namespace: cursor))
                    .contentShape(Rectangle())
                }
                .buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p)).id(model.selector)
                .help(model.selector + (current ? " · 当前会话" : ""))
                .accessibilityValue(current ? "当前会话" : "")
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
    }

    @ViewBuilder private var roleRows: some View {
        ForEach(desk.roleSections) { group in
            let count = group.items.filter {
                switch $0 { case .role, .chain: true; default: false }
            }.count
            heading(group.title, count: count)
            ForEach(group.items) { row in
                let selected = row == desk.row
                Button {
                    desk.rail = false
                    desk.row = row
                    if selected && doubleClicked { desk.enter() }
                } label: {
                    roleLabel(row)
                        .padding(.horizontal, 12).frame(height: 36)
                        .background(HubHighlight(active: selected, namespace: cursor))
                        .contentShape(Rectangle())
                }
                .buttonStyle(DesktopPress(motion: desk.look.animatesControls, palette: p)).id(row.id)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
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
