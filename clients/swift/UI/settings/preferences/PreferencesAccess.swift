import SwiftUI
import OmpClient

extension RuntimeSettings {
    var internalItems: [SettingRow] {
        let query = pathQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        return listing?.visible(tab: "internal").filter { item in
            (pathFilter == nil || item.access == pathFilter) &&
                (query.isEmpty || [item.id, item.category, item.source.display].contains { $0.localizedCaseInsensitiveContains(query) })
        } ?? []
    }

    var localItems: [SettingRow] {
        listing?.items.filter { $0.access == .setting && ($0.stored || changed($0)) } ?? []
    }
}

extension SettingsContent {
    @ViewBuilder var trust: some View {
        DesktopSegments(options: TrustSection.allCases.map { ($0, $0.rawValue) },
                        selection: Binding(get: { form.access }, set: { form.navigate(.access, access: $0) }),
                        palette: p, motion: form.look.animatesControls)
        .accessibilityLabel("权限与信任")
        .accessibilityIdentifier("settings.access")
        switch form.access {
        case .tools: approval
        case .layers: layers
        case .paths: paths
        }
    }

    @ViewBuilder private var approval: some View {
        if let mode = form.listing?.items.first(where: { $0.id == "tools.approvalMode" }),
           let effective = mode.effective {
            block("审批设置") {
                row("工具审批模式", mode.source.display) { chip(mode.display(effective)) }
            }
        }
    }

    @ViewBuilder private var layers: some View {
        let local = form.localItems
        block("配置来源 · 只读") {
            row("SDK 全局设置", "工作区设置优先。还原会移除已保存的全局值。") { chip("\(local.count) 项") }
            if form.listing?.items.contains(where: { $0.source == .project }) == true {
                rule
                row("项目配置", "工作区内的 SDK 配置。") { chip("项目内") }
            }
            rule
            row("SDK 默认值") { chip("内置") }
        }
        block("SDK 全局设置") {
            if local.isEmpty {
                jump(.omp, "还没有已保存的全局设置。")
            } else {
                ForEach(local) { item in
                    if item != local.first { rule }
                    if item.visible {
                        jump(item.text?.title ?? item.id, item.id + " · " + item.display(item.configured) +
                             (form.changed(item) ? "（待应用）" : ""), "slider.horizontal.3") { form.reveal(item) }
                    } else {
                        row(item.text?.title ?? item.id, "在运行设置中启用对应条件后可以查看。") {
                            chip("条件未满足")
                        }
                    }
                }
            }
        }
        if let selected = form.catalog {
            block("模型与思考档位") {
                jump(.models, modelTitle + " · " + (selected.effort.map { SettingRow.words[$0] ?? $0 } ?? "跟随模型"))
                if let row = form.listing?.items.first(where: { $0.id == "defaultThinkingLevel" && $0.visible }) {
                    rule
                    jump(row.text?.title ?? row.id, row.source.display + " · " + row.display(row.configured), "cpu") {
                        form.reveal(row)
                    }
                }
            }
        }
    }

    @ViewBuilder private var paths: some View {
        let items = form.internalItems
        information("这些设置由配置文件、策略或专用入口管理。")
        HStack {
            TextField("搜索标识或来源", text: $form.pathQuery).font(.desktop(.body)).textFieldStyle(.roundedBorder)
            Picker("筛选标识", selection: $form.pathFilter) {
                Text("全部分类").tag(SettingRow.Access?.none)
                ForEach([SettingRow.Access.file, .policy, .dedicated, .readonly], id: \.self) { kind in
                    Text(kind.display).tag(Optional(kind))
                }
            }.buttonPointer().labelsHidden().frame(width: 123)
        }
        heading("内部标识 · \(items.count) 项")
        if items.isEmpty {
            information("没有符合当前条件的标识。", "magnifyingglass")
        } else {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(items) { item in
                    if item != items.first { rule }
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(item.id).font(.desktop(.code))
                                .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 5)
                            chip(item.category)
                        }
                        detail(item.source.display + " · " + item.explanation)
                        dedicated(item)
                    }
                    .padding(gap)
                    .accessibilityIdentifier("settings.path." + item.id)
                }
            }.background(DesktopSurface(palette: p, role: .tile))
        }
    }
}
