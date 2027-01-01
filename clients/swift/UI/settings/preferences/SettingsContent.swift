import SwiftUI
import OmpClient

extension RuntimeSettings {
    var needsReload: Bool {
        !busy && active && client?.supportsPreferences == true && (!loaded || expired) && secretTicket == nil
    }

    var footer: String {
        if let notice { return notice }
        if !active { return "连接或会话已变化，请重新打开设置。" }
        if busy { return "正在核对设置…" }
        if !writable { return "只读 · 当前不能修改设置" }
        if changedLocal && changedSDK { return "本机和运行设置需分别应用" }
        if changedPolicy { return "权限更改需确认后生效" }
        if secretTicket != nil { return "命名密钥等待确认" }
        if changedSDK { return "运行设置尚未应用" }
        if changedLocal { return "本机偏好尚未应用" }
        return "没有待应用的更改"
    }

    func canOpen(_ route: SettingsRoute?) -> Bool {
        active && (route?.available(context.session) ?? true)
    }

    var matchingSections: [PreferenceSection] {
        let phrase = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return PreferenceSection.allCases.filter { section in
            var terms = [section.heading.title, section.heading.hint, section.keywords]
            if section == .keys {
                for key in DesktopAction.allCases {
                    terms.append(key.settingName)
                    if let shortcut = recorder?.preview[key] { terms.append(shortcut.shortcutLabel) }
                }
            }
            return terms.contains { $0.localizedCaseInsensitiveContains(phrase) }
        }
    }
}

@MainActor
struct SettingsContent: View {
    @ObservedObject var form: RuntimeSettings
    let compact: Bool
    let showingResults: Bool

    var p: Palette { form.look.palette }
    var secondary: Color { Color(nsColor: p.secondary) }
    var accent: Color { Color(nsColor: p.accent) }
    var press: DesktopPress { DesktopPress(motion: form.look.animatesControls, radius: 12, palette: p) }
    var gap: CGFloat { compact ? 12 : 16 }
    var modelTitle: String { form.model?.title ?? "尚未选择模型" }

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            if showingResults { search }
            else {
                switch form.section {
                case .general: general
                case .appearance: appearance.disabled(!form.canEditLocal)
                case .keys: keys.disabled(!form.canEditLocal)
                case .agent: agent
                case .config: configuration
                case .omp: runtime
                case .access: trust
                default: EmptyView()
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    func block<Content: View>(_ title: String = "", @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            if !title.isEmpty { heading(title) }
            VStack(alignment: .leading, spacing: 0) { content() }
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(DesktopSurface(palette: p, role: .tile))
        }
    }

    func heading(_ text: String) -> some View {
        Text(text).font(.desktop(.labelStrong)).foregroundStyle(Color(nsColor: p.section))
    }

    var rule: some View { Color(nsColor: p.line).frame(height: DesktopStroke.separator).padding(.horizontal, gap) }

    func information(_ title: String, _ icon: String = "info.circle") -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 7) {
            Image(systemName: icon).foregroundStyle(secondary)
            detail(title)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    func detail(_ value: String) -> some View {
        Text(value).font(.desktop(.caption)).foregroundStyle(secondary)
            .lineSpacing(1.5).fixedSize(horizontal: false, vertical: true)
    }

    func name(_ title: String, _ hint: String = "") -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.desktop(.body)).fixedSize(horizontal: false, vertical: true)
            if !hint.isEmpty { detail(hint) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    func row<Control: View>(_ title: String, _ hint: String = "", @ViewBuilder control: () -> Control) -> some View {
        HStack(spacing: gap) {
            name(title, hint)
            control()
        }
        .padding(.horizontal, gap).padding(.vertical, 12).frame(minHeight: 54)
    }

    func reset(_ title: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            NianGaoSymbol(.replay, form.look, size: 16).frame(width: 24, height: 24)
                .foregroundStyle(enabled ? accent : secondary.opacity(0.5))
        }
        .buttonStyle(press).disabled(!enabled)
        .accessibilityLabel("还原" + title).help("还原" + title)
        .accessibilityIdentifier("settings.reset." + title)
    }

    func chip(_ value: String) -> some View {
        Text(value).font(.desktop(.captionStrong)).foregroundStyle(secondary)
            .padding(.vertical, 4).padding(.horizontal, 8)
            .background(Color(nsColor: p.picked), in: Capsule())
    }

    func jump(_ title: String, _ hint: String, _ icon: String, enabled: Bool = true,
              action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: gap) {
                Image(systemName: icon).settingsSymbol().foregroundStyle(secondary).accessibilityHidden(true)
                name(title, hint)
                NianGaoSymbol(.right, form.look, size: 16).foregroundStyle(secondary)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, gap).padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(press)
        .disabled(!enabled)
    }

    func jump(_ section: PreferenceSection, _ hint: String? = nil) -> some View {
        let item = section.heading
        return jump(item.title, hint ?? item.hint, item.icon,
                    enabled: section.route == nil || form.canOpen(section.route)) { form.navigate(section) }
    }

    func panel(_ title: String, _ hint: String, _ icon: String, _ route: SettingsRoute) -> some View {
        jump(title, hint, icon, enabled: form.canOpen(route)) { form.leave(route) }
    }

    @ViewBuilder private var general: some View {
        block("本机") {
            jump(.appearance)
            rule
            jump(.keys)
            rule
            panel("首次设置向导", "重新检查账号、模型与运行环境", "wand.and.stars", .setup)
        }
        block("当前工作区") {
            jump(.agent, "omp · " + modelTitle)
            rule
            jump(.accounts, form.providers?.account ?? "查看可用的供应商与身份")
            rule
            jump(.access)
        }
        block("配置") {
            jump("配置来源与允许范围", "项目配置、运行设置和本机偏好", "square.3.layers.3d") {
                form.navigate(.config)
            }
        }
    }

    @ViewBuilder private var agent: some View {
        block("当前智能体") {
            row("omp", modelTitle) { chip(form.project ? "项目" : "个人") }
            rule
            jump(.omp, "查看运行时设置、来源和可修改范围")
        }
        block("模型与服务") {
            jump(.models, modelTitle)
            rule
            panel("角色与模型预设", "指定不同任务使用的模型", "person.2.crop.square.stack", .roles)
            rule
            jump(.accounts)
            rule
            jump(.usage)
        }
        jump(.access)
    }

    @ViewBuilder private var configuration: some View {
        block("当前选择") {
            row(form.project ? "项目工作区" : "个人工作区", form.conversation == nil ? "尚未选择会话" : "当前会话") {
                chip(form.writable ? "可编辑" : "只读")
            }
            rule
            jump(.models, modelTitle + (form.model.map { " · " + $0.provider } ?? ""))
            rule
            jump(.accounts, form.providers?.account ?? "当前没有固定账号")
        }
        block("更改保存在哪里") {
            jump(.appearance, "本机偏好 · 仅在此设备应用")
            rule
            jump(.omp, "运行设置 · 按当前授权写入")
            rule
            jump("逐项查看来源", "默认值、全局、项目和运行时覆盖", "doc.text.magnifyingglass") {
                form.navigate(.access, access: .layers)
            }
            rule
            jump("命名密钥", "仅显示已授权的名称，不显示密钥内容", "key") {
                form.navigate(.access, access: .secrets)
            }
        }
    }

    @ViewBuilder private var search: some View {
        let sections = form.matchingSections
        if !sections.isEmpty {
            block("分类") {
                ForEach(sections) { section in
                    if section != sections.first { rule }
                    jump(section)
                }
            }
        }
        if let rows = form.results, !rows.isEmpty {
            heading("运行设置 · \(rows.count)")
            LazyVStack(spacing: 1) {
                ForEach(rows) { row in
                    jump(row.text?.title ?? row.id, (row.pageTitle ?? "内部标识") + " · " + row.id,
                         "slider.horizontal.3") { form.reveal(row) }
                }
            }
            .background(DesktopSurface(palette: p, role: .tile))
        } else if form.results == nil && form.loaded {
            ProgressView().controlSize(.small)
        } else if sections.isEmpty {
            information("找不到匹配的设置。请尝试分类名称或完整标识。", "magnifyingglass")
        }
    }
}
