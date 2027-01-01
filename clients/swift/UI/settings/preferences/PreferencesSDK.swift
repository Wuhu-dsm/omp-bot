import SwiftUI
import OmpClient

extension SettingRow.Source {
    var display: String {
        switch self {
        case .default: "SDK 默认值"
        case .global: "用户配置"
        case .env: "环境"
        case .project: "项目配置"
        case .overlay: "覆盖层"
        case .runtime: "运行时"
        }
    }
}

extension SettingRow.Access {
    var display: String {
        switch self {
        case .file: "配置文件"
        case .readonly: "只读"
        case .policy: "策略"
        case .dedicated: "专用入口"
        case .setting: "可调整"
        }
    }
}

extension SettingRow {
    var category: String {
        if id == "advisor.enabled" && consumer == .policy { return "按请求核对" }
        return reason == "terminal-only" ? "仅终端" : access.display
    }

    var explanation: String {
        if consumer == .policy {
            switch id {
            case "advisor.enabled": return "已设置顾问策略。每次发送时核对主模型、顾问角色和授权，实际调用单独计量。"
            case "advisor.reviewMode", "advisor.syncBacklog": return "仅在本次请求获准调用顾问时使用。"
            case "retry.usageReservePct": return "采用操作员的账号默认预留比例。账号另有规定时以该账号为准。"
            default: break
            }
        }
        switch access {
        case .policy: return "上层策略决定实际结果，本机不能放宽。"
        case .dedicated: return "请在专用入口管理。此处不显示凭据。"
        case .file: return "通过配置文件管理。此处只显示标识和来源。"
        case .setting: return "仅覆盖本机当前配置，不改写项目和用户配置。"
        case .readonly:
            switch reason {
            case "terminal-only": return "仅适用于终端，不改变 macOS 窗口。"
            case "not-authorized": return "当前桌面环境未启用此项。"
            case "host-limit": return "受当前运行环境限制，只能查看。"
            default: return "当前只能查看。"
            }
        }
    }

    var takesEffect: String? {
        guard reload == .next else { return nil }
        if consumer == .aside { return "下次发送时" }
        if id == "defaultThinkingLevel" { return "新会话未指定档位时" }
        return "下次使用时"
    }

    func display(_ value: PreferenceValue?) -> String {
        switch value {
        case .flag(let flag): return flag ? "开启" : "关闭"
        case .number(let number):
            if value == initial, choices?.contains("default") == true { return "SDK 默认值" }
            if id == "compaction.thresholdPercent" || id == "retry.usageReservePct" { return number.formatted() + "%" }
            if id == "compaction.thresholdTokens" { return number.formatted() + " 词元" }
            return number.formatted()
        case .option(let option):
            if id == ComposerPermission.setting {
                guard let mode = ComposerPermission.Mode(rawValue: option) else { return "未知模式" }
                return mode == .remember ? "确认并记住许可" : mode.title
            }
            if id == "advisor.reviewMode" && option == "agent-end" { return "最终回复后" }
            if id == "advisor.reviewMode" && option == "turn" { return "每轮结束后" }
            if id == "advisor.syncBacklog" && option == "strict" { return "等待全部复核" }
            return Self.words[option] ?? option
        case nil: return "未公开"
        }
    }

    func choice(_ raw: String) -> PreferenceValue? {
        if kind != .number { return .option(raw) }
        guard let value = Double(raw), value.isFinite else { return nil }
        return .number(value)
    }

    static let words = [
        "off": "关闭", "minimal": "极低", "low": "低", "medium": "中", "high": "高", "xhigh": "极高",
        "max": "最高", "auto": "自动", "default": "默认", "inherit": "继承",
        "one-at-a-time": "逐个处理", "after-gap": "间隔后重复",
        "always": "始终", "never": "从不", "on": "开启", "none": "无", "manual": "手动",
        "local": "本机", "all": "全部", "enabled": "启用", "disabled": "关闭", "steer": "插话",
        "aside": "侧问", "discard": "丢弃", "keep": "保留", "once": "仅一次", "unset": "未指定",
        "notify": "通知", "assistant": "助手", "idle": "空闲时",
        "inline": "行内", "global": "全局", "fallback": "备用", "capped": "受限", "blob": "数据块",
        "catalog": "目录", "branches": "分支", "centered": "居中", "classic": "经典", "collapsed": "折叠",
        "detailed": "详细", "embedded": "内嵌", "fork": "分支", "full": "完整", "generic": "通用",
        "handoff": "交接", "immediate": "立即", "lite": "精简", "mechanical": "机械", "med": "中", "mid": "中",
        "patch": "补丁", "prompt": "询问", "raster": "位图", "rebuild": "重建", "repo": "仓库",
        "rewind": "回退", "session": "会话", "sloppy": "宽松", "stable": "稳定", "standard": "标准",
        "summary": "摘要", "any": "任意", "5m": "5 分钟", "powerline-thin": "细分隔线", "nf+emoji": "图标与表情",
    ]
}

extension RuntimeSettings {
    func changed(_ row: SettingRow) -> Bool { browser?.edits.contains { $0.key == row.id } == true }

    var visibleSettings: [SettingRow] {
        guard let listing else { return [] }
        return listing.visible(tab: tab).filter { !onlyEditable || $0.access == .setting && writable }
    }

    func selectTab(_ id: String) {
        guard listing?.tabs.contains(id) == true else { return }
        expanded = nil
        onlyEditable = false
        tab = id
    }

    func choose(_ row: SettingRow, _ raw: String) {
        guard row.choices?.contains(raw) == true else { return }
        if let value = row.choice(raw) { set(row, value: value) }
        else if raw == "default", case .number = row.initial { set(row, value: row.initial) }
    }
}

extension SettingsContent {
    private static let pageIcons = [
        "appearance": "paintpalette", "model": "cpu", "interaction": "bubble.left.and.bubble.right",
        "context": "text.alignleft", "memory": "brain", "files": "folder", "shell": "terminal",
        "tools": "wrench.and.screwdriver", "tasks": "checklist", "providers": "network",
    ]

    @ViewBuilder var runtime: some View {
        if let listing = form.listing {
            let visible = listing.visible(tab: form.tab)
            let writable = form.writable ? visible.filter { $0.access == .setting }.count : 0
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 5), spacing: 5) {
                ForEach(listing.tabs, id: \.self) { id in pageButton(id) }
            }
            HStack {
                if writable > 0 {
                    DesktopSegments(options: [(false, "全部 \(visible.count)"), (true, "可调整 \(writable)")],
                                    selection: $form.onlyEditable, palette: p, motion: form.look.animatesControls)
                        .accessibilityLabel("筛选设置")
                } else {
                    chip("\(visible.count) 项 · 仅查看")
                }
                Spacer()
                Button("配置来源 ›") { form.navigate(.access, access: .layers) }.buttonStyle(.borderless).buttonPointer()
            }
            if form.tab == "appearance" {
                HStack {
                    detail("终端主题与本机外观分开管理。")
                    Spacer()
                    Button("本机外观 ›") { form.navigate(.appearance) }.buttonStyle(.borderless).buttonPointer()
                }
            } else if writable > 0 {
                detail("应用后仅覆盖本机当前配置。")
            }
            let filtered = form.visibleSettings
            let groups = Dictionary(grouping: filtered, by: { $0.groupTitle ?? "通用" })
            let order = filtered.reduce(into: [String]()) { ids, row in
                let group = row.groupTitle ?? "通用"
                if !ids.contains(group) { ids.append(group) }
            }
            ForEach(order, id: \.self) { group in
                if let items = groups[group] {
                    block("\(group) · \(items.count) 项") {
                        ForEach(items) { item in
                            if item != items.first { rule }
                            setting(item, listing: listing).id(item.id)
                        }
                    }
                }
            }
        } else if !form.busy { information("暂时无法读取运行设置。") }
    }

    private func pageButton(_ id: String) -> some View {
        let active = form.tab == id
        return Button { form.selectTab(id) } label: {
            HStack(spacing: compact ? 3 : 6) {
                Image(systemName: Self.pageIcons[id] ?? "slider.horizontal.3")
                Text(SettingText.pages[id] ?? id).lineLimit(1).allowsTightening(true)
            }
            .font(.desktop(active ? .labelStrong : .label))
            .foregroundStyle(active ? Color(nsColor: p.ink) : secondary)
            .frame(maxWidth: .infinity, minHeight: 32)
            .background { if active { DesktopSelection(palette: p) } }
        }
        .buttonStyle(press)
        .accessibilityIdentifier("settings.tab." + id)
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    private func setting(_ item: SettingRow, listing: SettingsListing) -> some View {
        let open = form.expanded == item.id
        let title = item.text?.title ?? item.id
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: gap) {
                Button {
                    withAnimation(form.look.animatesControls ? DesktopMotion.selection : nil) {
                        form.expanded = open ? nil : item.id
                    }
                } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        Image(systemName: "chevron.right").font(.system(size: 10, weight: .medium))
                            .rotationEffect(.degrees(open ? 90 : 0)).foregroundStyle(secondary)
                        name(title, item.text?.detail ?? "")
                    }
                }
                .buttonStyle(press)
                .accessibilityValue(open ? "已展开" : "已折叠")
                .accessibilityIdentifier("settings.row." + item.id)
                VStack(alignment: .trailing, spacing: 5) {
                    if item.access == .setting {
                        HStack(spacing: 4) {
                            control(item, title)
                            reset(title, enabled: listing.canReset(item)) { form.set(item, value: nil) }
                        }
                        .disabled(form.busy || !form.writable)
                        if form.changed(item) { chip("待应用") } else if item.stored { detail("本机覆盖") }
                    } else {
                        if let effective = item.effective { detail(item.display(effective)) }
                        chip(item.category)
                    }
                }.frame(maxWidth: compact ? 147 : 191, alignment: .trailing)
            }
            if open { details(item) }
        }.padding(.vertical, 11).padding(.horizontal, gap)
    }

    @ViewBuilder private func control(_ item: SettingRow, _ label: String) -> some View {
        if item.kind == .boolean {
            Toggle(label, isOn: Binding(get: { item.configured == .flag(true) }, set: { value in
                form.set(item, value: .flag(value))
            })).buttonPointer().toggleStyle(.switch).labelsHidden().controlSize(.small)
        } else if let choices = item.choices, !choices.isEmpty {
            Menu(item.display(item.configured)) {
                ForEach(choices, id: \.self) { choice in
                    if let value = item.choice(choice) {
                        Button(item.display(value)) { form.choose(item, choice) }
                    } else if choice == "default", case .number = item.initial {
                        Button("SDK 默认值") { form.choose(item, choice) }
                    } else {
                        Text("此选项仅可查看")
                    }
                }
            }.buttonPointer().accessibilityLabel(label)
        } else { detail(item.display(item.configured)) }
    }

    private func datum(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).foregroundStyle(secondary).frame(width: 76, alignment: .leading)
            Text(value).fixedSize(horizontal: false, vertical: true)
        }.font(.desktop(.caption))
    }

    private func details(_ item: SettingRow) -> some View {
        let live = form.browser?.current?.items.first(where: { $0.id == item.id }) ?? item
        return VStack(alignment: .leading, spacing: 7) {
            datum("设置标识", item.id)
            datum("配置来源", live.source.display)
            if let initial = live.initial { datum("默认值", item.display(initial)) }
            if let configured = live.configured { datum("已配置", item.display(configured)) }
            if let effective = live.effective { datum("实际生效", item.display(effective)) }
            if form.changed(item) {
                datum("待应用", item.display(item.effective ?? item.configured) + " · " + item.source.display)
            }
            if let when = item.takesEffect { datum("生效时间", when) }
            detail(item.explanation)
            dedicated(item)
        }.padding(.leading, 17)
    }

    @ViewBuilder func dedicated(_ item: SettingRow) -> some View {
        Group {
            if item.id.hasPrefix("tools.approval") {
                Button("查看审批设置 ›") { form.navigate(.access) }.buttonPointer()
            } else if ["modelRoles", "modelPreset", "modelPresets", "cycleOrder"].contains(item.id) {
                Button("角色与预设 ›") { form.leave(.roles) }.buttonPointer().disabled(!form.canOpen(.roles))
            } else if ["auth.accountPolicies", "auth.unpausedProviders"].contains(item.id) {
                Button("查看账号 ›") { form.navigate(.accounts) }.buttonPointer().disabled(!form.canOpen(.accounts))
            } else if item.id == "retry.fallbackChains" {
                Button("查看备用方案 ›") { form.navigate(.models) }.buttonPointer().disabled(!form.canOpen(.models))
            }
        }.buttonStyle(.borderless)
    }
}
