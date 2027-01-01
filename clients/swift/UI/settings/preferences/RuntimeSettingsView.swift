import SwiftUI
import OmpClient

@MainActor
struct RuntimeSettingsView: View {
    @StateObject private var form: RuntimeSettings
    @Namespace private var selection
    @FocusState private var searching: Bool
    @Environment(\.controlActiveState) private var windowState

    init(context: SettingsContext, access: Bool) {
        _form = StateObject(wrappedValue: RuntimeSettings(context: context, access: access))
    }

    init(form: RuntimeSettings) { _form = StateObject(wrappedValue: form) }

    private var p: Palette { form.look.palette }
    private var animates: Bool { form.look.animatesControls }
    private var showingResults: Bool { !form.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        GeometryReader { bounds in
            let width = bounds.size.width
            let collapsed = width <= 700
            let compact = collapsed || width - 224 < 520
            ZStack {
                HStack(spacing: 0) {
                    if !collapsed {
                        sidebar(scroll: bounds.size.height < 582).frame(width: 224)
                        Color(nsColor: p.line).frame(width: DesktopStroke.separator)
                    }
                    VStack(spacing: 0) {
                        title(compact: compact, collapsed: collapsed)
                        pages(compact)
                        footer(compact)
                    }
                }
                .disabled(form.decision != nil)
                .accessibilityHidden(form.decision != nil)
                if let decision = form.decision {
                    PreferenceDialog(form: form, decision: decision)
                        .transition(.opacity)
                }
            }
            .animation(animates ? DesktopMotion.hover : nil, value: form.decision != nil)
        }
        .font(.desktop(.label))
        .settingsAppearance(form.look, refresh: form.objectWillChange)
        .onAppear { form.start() }
        .onDisappear { form.dispose() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) { _ in
            form.peek(false)
        }
        .preferenceChange(of: windowState) { state in if state == .inactive { form.peek(false) } }
        .preferenceChange(of: form.focusSearch) { _ in searching = true }
        .preferenceChange(of: form.query) { _ in form.runSearch() }
        .preferenceChange(of: form.busy) { busy in if !busy && showingResults { form.runSearch() } }
        .preferenceChange(of: form.section) { _ in searching = false }
    }

    private var search: some View {
        HStack(spacing: 5) {
            NianGaoSymbol(.fieldSearch, form.look, size: 17)
            TextField("搜索设置", text: $form.query)
                .textFieldStyle(.plain).font(.desktop(.body)).focused($searching)
                .foregroundStyle(Color(nsColor: p.ink))
            if !form.query.isEmpty {
                Button { form.query = ""; searching = true } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.plain).accessibilityLabel("清除搜索").help("清除搜索")
            } else { Text("⌘F").font(.desktop(.caption)) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("settings.search")
        .foregroundStyle(Color(nsColor: p.secondary))
        .padding(.horizontal, 12).frame(height: 34)
        .background(DesktopSurface(palette: p, role: .tile, radius: 17))
        .overlay(Capsule()
            .strokeBorder(Color(nsColor: p.focus).opacity(searching ? 1 : 0), lineWidth: DesktopStroke.focus))
    }

    private var categories: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(["应用", "智能体", "工作区"], id: \.self) { group in
                Text(group).font(.desktop(.captionStrong))
                    .foregroundStyle(Color(nsColor: p.secondary))
                    .padding(.horizontal, 8).padding(.top, group == "应用" ? 0 : 8)
                ForEach(PreferenceSection.allCases.filter { $0.group == group && $0 != .config }) { entry in
                    category(entry).id(entry)
                }
            }
        }
        .animation(animates ? DesktopMotion.selection : nil, value: form.section)
    }

    private func sidebar(scroll: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("设置").font(.desktop(.title))
                .padding(.leading, 8).frame(height: 60)
            search.padding(.bottom, 14)
            if scroll {
                ScrollViewReader { reader in
                    ScrollView { categories }
                        .onAppear { reader.scrollTo(form.section) }
                        .preferenceChange(of: form.section) { section in
                            if section != .config { reader.scrollTo(section) }
                        }
                }
            } else {
                categories.frame(maxHeight: .infinity, alignment: .top)
            }
            Rectangle().fill(Color(nsColor: p.line)).frame(height: DesktopStroke.separator)
            category(.config).padding(.top, 8).padding(.bottom, 16)
        }
        .padding(.horizontal, 16)
    }

    private func category(_ section: PreferenceSection) -> some View {
        let active = section == form.section && !showingResults
        let item = section.heading
        let disabled = section.route != nil && !form.canOpen(section.route)
        return Button { form.navigate(section) } label: {
            HStack(spacing: 10) {
                Image(systemName: item.icon).settingsSymbol()
                    .accessibilityHidden(true)
                Text(section == .config ? "查看配置" : item.title)
                    .font(.desktop(active ? .bodyStrong : .body))
                    .lineLimit(1).allowsTightening(true)
                Spacer(minLength: 0)
                if section.route != nil {
                    Image(systemName: "arrow.up.right").font(.system(size: 10))
                }
            }
            .foregroundStyle(Color(nsColor: disabled ? p.muted : p.ink))
            .padding(.horizontal, 8).frame(height: 32)
            .background {
                if active {
                    DesktopSurface(palette: p, role: .tile, radius: 12).matchedGeometryEffect(id: "category", in: selection)
                }
            }
        }
        .buttonStyle(DesktopPress(motion: animates, palette: p))
        .disabled(disabled)
        .accessibilityLabel(section == .config ? "查看配置" : item.title)
        .accessibilityIdentifier("settings.category." + section.id)
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    private var collapsedCategories: some View {
        Menu {
            ForEach(["应用", "智能体", "工作区"], id: \.self) { group in
                Section(group) {
                    ForEach(PreferenceSection.allCases.filter { $0.group == group }) { section in
                        Button { form.navigate(section) } label: {
                            Label(section.heading.title, systemImage: form.section == section ? "checkmark" : section.heading.icon)
                        }
                        .disabled(section.route != nil && !form.canOpen(section.route))
                    }
                }
            }
        } label: {
            Label("设置分类", systemImage: "sidebar.left")
        }
        .menuStyle(.borderlessButton)
        .frame(width: 103)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(showingResults ? "搜索结果" : "当前分类，" + form.section.heading.title)
        .accessibilityIdentifier("settings.categories")
    }

    private func title(compact: Bool, collapsed: Bool) -> some View {
        let heading = form.section.heading
        return VStack(alignment: .leading, spacing: 10) {
            if collapsed {
                HStack(spacing: 12) {
                    if form.section != .general || showingResults {
                        Button {
                            if showingResults { form.query = "" } else { form.navigate(.general) }
                        } label: {
                            Image(systemName: "chevron.backward").frame(width: 23, height: 28)
                        }
                        .buttonStyle(DesktopPress(motion: animates, palette: p))
                        .accessibilityLabel("返回").accessibilityIdentifier("settings.back")
                    }
                    collapsedCategories
                    search
                    windowControls
                }
            }
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(showingResults ? "搜索结果" : heading.title)
                        .font(.desktop(.title))
                        .accessibilityIdentifier("settings.title")
                    Text(showingResults ? "在当前可见的设置和分类中查找" : heading.hint)
                        .font(.desktop(.caption))
                        .foregroundStyle(Color(nsColor: p.secondary))
                        .fixedSize(horizontal: false, vertical: true)
                }.frame(maxWidth: .infinity, alignment: .leading)
                if !collapsed { windowControls }
            }
        }
        .padding(.leading, compact ? 16 : 24).padding(.trailing, compact ? 14 : 17)
        .padding(.vertical, 10).frame(minHeight: 60)
    }

    private func pages(_ compact: Bool) -> some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Color.clear.frame(height: 1).id("settings.top")
                    SettingsContent(form: form, compact: compact, showingResults: showingResults)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, compact ? 16 : 24).padding(.bottom, 27)
            }
            .preferenceChange(of: "\(form.section.id)/\(form.access.id)/\(form.tab)/\(showingResults)") { _ in
                reader.scrollTo(form.expanded ?? "settings.top", anchor: .top)
            }
            .preferenceChange(of: form.expanded) { id in if let id { reader.scrollTo(id, anchor: .center) } }
        }
    }

    private var windowControls: some View {
        HStack(spacing: 4) {
            if form.context.peek != nil {
                Image(systemName: "eye").frame(width: 28, height: 28)
                    .contentShape(Rectangle())
                    .modifier(DesktopFeedback(motion: animates, radius: 14, palette: p))
                    .gesture(DragGesture(minimumDistance: 0)
                        .onChanged { _ in form.peek(true) }.onEnded { _ in form.peek(false) })
                    .onDisappear { form.peek(false) }
                    .accessibilityLabel("按住预览后方")
                    .help("按住预览后方")
            }
            Button { form.leave() } label: { NianGaoSymbol(.close, form.look, size: 14) }
                .buttonStyle(DesktopButtonStyle(palette: p, motion: animates, kind: .close))
                .accessibilityLabel("关闭设置").help("关闭设置").accessibilityIdentifier("settings.close")
        }
        .foregroundStyle(Color(nsColor: p.secondary))
    }

    private func footer(_ compact: Bool) -> some View {
        VStack(spacing: 0) {
            Color(nsColor: p.line).frame(height: DesktopStroke.separator)
            HStack(spacing: 8) {
                if form.busy { ProgressView().controlSize(.small) }
                Text(form.footer)
                    .font(.desktop(.caption))
                    .foregroundStyle(Color(nsColor: form.notice == nil ? p.secondary : p.warning))
                    .lineLimit(2).help(form.footer)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("settings.status")
                if form.needsReload {
                    Button("重新读取") { form.reload() }.disabled(form.busy)
                }
                if form.dirty {
                    Button("取消") { form.leave() }
                        .buttonStyle(DesktopButtonStyle(palette: p, motion: animates, kind: .secondary))
                        .disabled(form.busy).accessibilityIdentifier("settings.cancel")
                    Button("应用更改") { form.apply() }
                        .buttonStyle(DesktopButtonStyle(palette: p, motion: animates, kind: .primary))
                        .disabled(!form.canApply).accessibilityIdentifier("settings.apply")
                } else {
                    Button("完成") { form.leave() }
                        .buttonStyle(DesktopButtonStyle(palette: p, motion: animates, kind: .primary))
                        .disabled(form.busy).accessibilityIdentifier("settings.finish")
                }
            }
            .buttonStyle(.borderless)
            .padding(.horizontal, compact ? 16 : 24).frame(minHeight: 60)
        }
    }
}

@MainActor
private struct PreferenceDialog: View {
    @ObservedObject var form: RuntimeSettings
    let decision: PreferenceDecision

    private var message: (String, String, String) {
        switch decision {
        case .discard:
            ("放弃未应用的更改？", "外观会恢复到已保存的状态，未确认的设置不会写入。", "放弃更改")
        case .domains:
            ("分别应用两组更改", "本机偏好和运行设置分开保存。先确认其中一组，另一组会保留在当前窗口。", "保存本机偏好")
        case .policy:
            ("确认应用权限更改？", "会按当前授权重新核对工具限制。移除本层限制后，仍会遵循上层策略。", "确认应用")
        case .secret(.delegate):
            ("为当前会话创建保护引用？", "仅授予当前会话，插入和发送前仍需分别确认。", "创建引用")
        case .secret(.remove):
            ("移除命名密钥？", "将移除当前授权下保存的值。旧引用不能继续使用。", "确认移除")
        case .secret(.add):
            ("添加命名密钥？", "将已授权的值保存到当前密钥库。设置窗口不会读取或显示它。", "确认添加")
        }
    }

    var body: some View {
        let p = form.look.palette
        ZStack {
            Color(nsColor: p.scrim).contentShape(Rectangle())
            VStack(alignment: .leading, spacing: 15) {
                Text(message.0).font(.desktop(.panelTitle))
                Text(message.1).font(.desktop(.body)).foregroundStyle(Color(nsColor: p.secondary)).fixedSize(horizontal: false, vertical: true)
                if case .secret = decision, let title = form.secretTicket?.title {
                    Text(title).font(.desktop(.code)).lineLimit(2)
                }
                if decision == .policy {
                    ScrollView {
                        Text(form.policySummary).frame(maxWidth: .infinity, alignment: .leading)
                    }.frame(maxHeight: 102)
                }
                HStack(spacing: 12) {
                    Button(decision == .discard(nil) ? "继续编辑" : "取消") { form.dismissDecision() }
                    Spacer(minLength: 0)
                    if decision == .domains {
                        Button("应用运行设置") { form.applyRuntime() }.disabled(!form.canApply)
                    }
                    Button(message.2) {
                        switch decision {
                        case .discard(let route): form.exit(route)
                        case .domains: form.applyDevice()
                        case .policy: form.applyRuntime(confirmed: true)
                        case .secret: form.confirmSecret()
                        }
                    }
                    .buttonStyle(DesktopButtonStyle(palette: p, motion: form.look.animatesControls, kind: .primary))
                    .disabled(!isDiscard && !form.canApply)
                    .accessibilityIdentifier("settings.confirm")
                }
                .buttonStyle(DesktopButtonStyle(palette: p, motion: form.look.animatesControls, kind: .secondary))
            }
            .padding(24).frame(maxWidth: 428)
            .background(DesktopSurface(palette: p, role: .dialog))
            .shadow(color: Color(nsColor: p.shadow), radius: 14, y: 6)
        }
    }

    private var isDiscard: Bool {
        if case .discard = decision { true } else { false }
    }
}

extension View {
    @ViewBuilder func preferenceChange<Value: Equatable>(of value: Value, _ action: @escaping (Value) -> Void) -> some View {
        if #available(macOS 14.0, *) {
            onChange(of: value) { _, next in action(next) }
        } else {
            onChange(of: value, perform: action)
        }
    }
}
