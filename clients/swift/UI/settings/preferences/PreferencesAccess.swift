import SwiftUI
import OmpClient

extension ToolRestriction.Rule {
    var display: String {
        switch self {
        case .inherit: "继承"
        case .prompt: "逐次确认"
        case .deny: "拒绝"
        }
    }

    var outcome: String { self == .inherit ? "按项目审批" : display }
}

extension ToolRestriction {
    private static let labels = [
        "read": "读取文件", "grep": "搜索文件内容", "glob": "搜索文件名",
        "edit": "编辑文件", "write": "写入文件", "bash": "执行命令", "lsp": "代码诊断",
        "ast_grep": "按语法结构查找", "ast_edit": "按语法结构编辑",
    ]
    var title: String { Self.labels[tool] ?? tool }
    var choices: [Rule] {
        // Display only the existing restriction plus transitions that may
        // narrow it. Removing the local layer always rechecks the SDK result.
        if effective == .deny && restriction == nil { return [] }
        if effective != .inherit && restriction != .prompt { return [.inherit, .deny] }
        return [.inherit, .prompt, .deny]
    }
}

extension RuntimeSettings {
    var policySummary: String {
        guard let current = browser?.current else { return "" }
        return (listing?.restrictions ?? []).compactMap { row -> String? in
            guard let original = current.restrictions.first(where: { $0.tool == row.tool }), original != row else { return nil }
            let before = original.effective.outcome, after = row.effective.outcome
            if before != after { return "\(row.title)　\(before) → \(after)" }
            return "\(row.title)　本机改为\((row.restriction ?? .inherit).display)，实际仍为\(after)"
        }.joined(separator: "\n")
    }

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
        case .tools: policy
        case .layers: layers
        case .paths: paths
        case .secrets: secrets
        }
    }

    @ViewBuilder private var policy: some View {
        if form.project {
            block("仅限已授权项目") {
                row("工具审批", "按当前会话和具体调用确认。此处不能增加目录、网络或工具权限。") {
                    chip("逐次确认")
                }
            }
            if let rules = form.listing?.restrictions, !rules.isEmpty {
                block("工具限制") {
                    ForEach(rules, id: \.tool) { item in
                        if item != rules.first { rule }
                        restriction(item)
                    }
                }
                information("移除本机限制会恢复项目原有规则。读取限制同时影响文件搜索和代码诊断。", "shield")
            } else if !form.busy {
                information("当前项目没有可调整的工具权限。")
            }
        }
        block(form.project ? "其他环境" : "当前环境") {
            row("个人对话", "不使用项目授权。运行设置仅允许调整消息分流。") { chip("工具关闭") }
        }
    }

    private func restriction(_ item: ToolRestriction) -> some View {
        let original = form.browser?.current?.restrictions.first { $0.tool == item.tool }
        let changed = original?.restriction != item.restriction
        let before = original?.effective ?? item.effective
        let outcome = before.outcome + (before != item.effective ? " → \(item.effective.outcome)（待应用）" : "")
        let detail = "\(item.tool) · 实际限制　\(outcome)"
        return row(item.title, detail) {
            if item.choices.isEmpty { chip("策略锁定") }
            else {
                VStack(alignment: .trailing, spacing: 4) {
                    HStack(spacing: 5) {
                        Menu((item.restriction ?? .inherit).display) {
                            ForEach(item.choices, id: \.self) { option in
                                Button(option.display) { form.restrict(item, to: option) }
                            }
                        }
                        .frame(width: 102)
                        .accessibilityLabel(item.title + "的本机限制")
                        .accessibilityIdentifier("settings.policy." + item.tool)
                        reset(item.title + "限制", enabled: item.restriction != nil) { form.restrict(item, to: .inherit) }
                    }
                    .disabled(!form.writable || form.busy || form.secretTicket != nil)
                    if changed { chip("待应用") }
                }
            }
        }
    }

    @ViewBuilder private var layers: some View {
        let local = form.localItems
        block("配置来源 · 只读") {
            row("本机覆盖", "保存在当前隔离配置中。还原后重新采用下层提供的值。") { chip("\(local.count) 项") }
            if form.project {
                rule
                row("项目配置", "只有获准设置可以生效，不能写入用户配置或增加工具权限。") { chip("项目内") }
            }
            rule
            row("用户配置", "由本机授权方提供。这里不显示路径或凭据。") { chip("当前用户") }
            rule
            row("SDK 默认值") { chip("内置") }
        }
        block("本机覆盖") {
            if local.isEmpty {
                jump(.omp, "还没有本机覆盖。")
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
            }.labelsHidden().frame(width: 123)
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

    @ViewBuilder private var secrets: some View {
        if let message = form.secretNotice {
            information(message, "lock")
        } else if form.writable, form.context.session.focused, let list = form.aliases {
            if list.items.isEmpty {
                information("当前会话没有已批准的名称。", "lock")
            } else {
                block("已批准的名称") {
                    ForEach(list.items, id: \.title) { item in
                        if item.title != list.items.first?.title { rule }
                        alias(item)
                    }
                }
                information("只能添加已批准来源中的名称。管理和委托分别授权，委托需要单独确认。", "lock")
                if let reference = form.reference {
                    block("引用预览") {
                        row(reference.title, "只插入受保护的占位符。切换会话、撤销授权或断线后无法继续使用。") {
                            Button("插入草稿") { form.insertSecret() }
                                .buttonStyle(DesktopButtonStyle(palette: p, motion: form.look.animatesControls, kind: .primary))
                                .disabled(!form.canManage || form.context.insertSecret == nil)
                                .accessibilityIdentifier("settings.secret.insert")
                        }
                    }
                }
            }
        } else if !form.busy {
            information("请从当前可编辑的会话重新查看授权。", "lock")
        }
        if !form.busy && form.secretTicket == nil {
            Button("重新核对授权") { form.perform { await form.readSecrets() } }
                .buttonStyle(DesktopButtonStyle(palette: p, motion: form.look.animatesControls, kind: .secondary))
                .disabled(!form.active)
        }
        block("登录凭据") {
            jump(.accounts, "登录身份独立管理，不向项目委托账号凭据。")
        }
    }

    private func alias(_ item: SecretAlias) -> some View {
        let pending = form.secretTicket?.title == item.title ? form.secretTicket?.action : nil
        let scope = item.delegate ? (item.manage ? "可管理和委托" : "仅可委托") : item.manage ? "仅可管理" : "只读"
        let state = pending == .add ? "待添加" : pending == .remove ? "待移除" : item.stored ? "已添加" : "未添加"
        return row(item.title, state + " · " + scope) {
            if pending != nil {
                Button("撤销更改") { form.cancelSecret() }.disabled(form.busy)
            } else {
                if item.manage {
                    Button(item.stored ? "移除…" : "添加…") {
                        form.stageSecret(item, action: item.stored ? .remove : .add)
                    }.disabled(!form.canManage || !item.stored && !item.available)
                }
                if item.delegate {
                    Button("委托…") { form.stageSecret(item, action: .delegate) }
                        .disabled(!form.canManage || !item.stored || form.context.insertSecret == nil)
                }
            }
        }
        .buttonStyle(DesktopButtonStyle(palette: p, motion: form.look.animatesControls, kind: .secondary))
        .accessibilityIdentifier("settings.alias." + item.title)
    }
}
