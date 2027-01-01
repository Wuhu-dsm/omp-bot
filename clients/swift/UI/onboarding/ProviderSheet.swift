import SwiftUI
import OmpClient

struct ProviderContent: View {
    @StateObject var flow: ProviderFlow
    @FocusState private var searching: Bool

    // A new view identity must not reuse a login cancelled on disappearance.
    init(flow: @autoclosure @escaping () -> ProviderFlow) {
        _flow = StateObject(wrappedValue: flow())
    }

    @Environment(\.accessibilityReduceMotion) private var reduced
    var look: DesktopAppearance { flow.context.look }
    var palette: Palette { look.palette }
    var secondary: Color { Color(nsColor: palette.secondary) }
    var accent: Color { Color(nsColor: palette.accent) }
    var wizard: Bool { [.intro, .models, .review].contains(flow.page) }
    private var browsing: Bool { flow.page == .directory || flow.page == .methods }
    private var login: Bool { browsing || [.authorize, .connected].contains(flow.page) }
    private var selection: String {
        switch flow.page {
        case .intro: return flow.selected?.id ?? ""
        case .models: return flow.model?.id ?? ""
        default: return flow.focus
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            if !wizard { Divider() }
            if flow.loaded && flow.page == .accounts {
                accounts
            } else if flow.loaded {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: browsing ? 3 : 16) {
                            switch flow.page {
                            case .directory, .methods: loginList
                            case .authorize, .connected: authorization
                            case .intro, .models, .review: wizardBody
                            case .accounts: EmptyView()
                            case .desktop, .pin, .logout: confirmation
                            case .customEdit:
                                CustomProviderForm(draft: $flow.customDraft, apis: flow.customDirectory?.apis ?? [],
                                                   look: look, enabled: flow.canEditCustom)
                                if let error = flow.customError { note(error, symbol: "exclamationmark.triangle") }
                            case .customDelete: customDeletion
                            }
                        }
                        .frame(maxWidth: login ? 680 : wizard ? 720 : 850, alignment: .leading)
                        .padding(.horizontal, browsing ? 12 : 24)
                        .padding(.vertical, browsing ? 5 : 18)
                        .frame(maxWidth: .infinity)
                    }
                    .id(flow.page)
                    .task(id: selection) {
                        withAnimation(look.animatesControls && !reduced ? DesktopMotion.selection : nil) { proxy.scrollTo(selection) }
                    }
                }
            } else {
                VStack(spacing: 14) {
                    if let error = flow.error {
                        Label(error, systemImage: "exclamationmark.triangle")
                        Button("重新读取") { Task { await flow.open() } }
                            .buttonStyle(DesktopButtonStyle(palette: palette, motion: look.animatesControls, kind: .secondary))
                    } else { ProgressView("正在读取供应商…").controlSize(.small) }
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Divider()
            footer
        }
        .font(.desktop(.body))
        .settingsAppearance(look, refresh: flow.objectWillChange)
        .onAppear { [weak flow] in flow?.context.settingsKeys? { [weak flow] in flow?.handle($0) ?? false } }
        .task { await flow.open() }
        .task(id: flow.page) { searching = flow.page == .directory }
        .onDisappear { flow.cancel() }
    }

    @ViewBuilder private var header: some View {
        if wizard { steps }
        else {
            HStack(spacing: 12) {
                let mark = flow.page == .methods ? flow.group?.methods.first : flow.method
                if login, flow.page != .directory, let method = mark {
                    ProviderMark(id: method.provider, size: 20, look: look, mark: method.mark)
                        .accessibilityHidden(true)
                } else {
                    Image(systemName: login ? "key" : "person.crop.circle").settingsSymbol()
                        .foregroundStyle(secondary).accessibilityHidden(true)
                }
                switch flow.page {
                case .directory:
                    Text("登录").font(.desktop(.panelTitle))
                    HStack(spacing: 8) {
                        NianGaoSymbol(.fieldSearch, look, size: 16).foregroundStyle(secondary)
                        TextField("搜索供应商或登录方式…", text: $flow.query)
                            .textFieldStyle(.plain).font(.desktop(.body)).focused($searching)
                            .accessibilityLabel("搜索供应商或登录方式")
                        if !flow.query.isEmpty {
                            Button { flow.query = ""; searching = true } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(secondary)
                            }.buttonStyle(.plain).accessibilityLabel("清空搜索").help("清空搜索")
                        }
                        Text("\(flow.groups.count)").font(.desktop(.caption)).foregroundStyle(secondary).monospacedDigit()
                    }
                    .padding(.horizontal, 12).frame(height: 34)
                    .background(DesktopSurface(palette: palette, role: .tile, radius: 17))
                    .overlay(Capsule().strokeBorder(Color(nsColor: palette.focus).opacity(searching ? 1 : 0),
                                                    lineWidth: DesktopStroke.focus))
                case .methods:
                    providerCopy(flow.group?.title ?? "登录", "选择登录方式", role: .panelTitle)
                    Spacer()
                    Text("\(flow.group?.methods.count ?? 0)").foregroundStyle(secondary)
                case .authorize, .connected:
                    Text(flow.method?.name ?? "登录").font(.desktop(.panelTitle))
                        .lineLimit(2).truncationMode(.middle)
                    Spacer()
                    Text(flow.method?.kindTitle ?? "").font(.desktop(.caption)).foregroundStyle(secondary)
                case .customEdit, .customDelete:
                    Text(flow.page == .customDelete ? "删除自定义供应商" :
                        flow.customDraft.adding ? "新增自定义供应商" : "编辑自定义供应商")
                        .font(.desktop(.panelTitle))
                    Spacer()
                default:
                    Text(flow.page == .desktop ? "桌面默认模型" : "供应商与账号").font(.desktop(.panelTitle))
                    Spacer()
                    Button { flow.close() } label: {
                        NianGaoSymbol(.close, look, size: 14)
                    }.buttonStyle(DesktopButtonStyle(palette: palette, motion: look.animatesControls, kind: .close)).accessibilityLabel("关闭").help("关闭")
                }
            }.padding(.horizontal, 20).padding(.vertical, 12).frame(minHeight: 60)
        }
    }

    private var footer: some View {
        HStack(spacing: 10) {
            if flow.busy { ProgressView().controlSize(.small) }
            if !flow.loaded { Spacer(); action("关闭", flow.close) }
            else {
                switch flow.page {
                case .intro: action("稍后设置", flow.close)
                case .models, .review: action("上一步", flow.back)
                case .authorize: action("返回", flow.back).disabled(flow.busy)
                case .connected: Text("已保存本地连接").foregroundStyle(secondary)
                case .accounts:
                    if !flow.editable { Label("当前窗口只读", systemImage: "lock").foregroundStyle(secondary) }
                case .desktop: Text("本会话设置已生效").foregroundStyle(secondary)
                default: EmptyView()
                }
                Spacer()
                switch flow.page {
                case .directory:
                    action(flow.route == .login ? "关闭" : "返回", flow.back)
                    next("查看登录方式")
                case .methods:
                    action("返回", flow.back)
                    let selection = flow.group?.methods.first { $0.id == flow.focus }
                    next(selection?.loginRestriction != nil ? "查看详情" : selection?.usesSDKLogin == true ? "登录" : "继续")
                case .authorize:
                    action(flow.restriction == nil ? "取消" : "关闭", flow.close)
                    if flow.deviceAuthorization != nil { action("重新打开授权页", flow.openAuthorizationPage) }
                    else if flow.method?.usesSDKLogin != true && flow.restriction == nil { next("连接示例账号") }
                case .intro, .models: next("下一步")
                case .review: next("完成设置")
                case .desktop: action("仅本次会话", flow.close); next("设为桌面默认")
                case .logout: action("取消", flow.back); next("仅在本地退出", destructive: true)
                case .pin: action("取消", flow.back); next(flow.restoring ? "恢复自动" : "固定此账号")
                case .customEdit: action("取消", flow.back).disabled(flow.busy); next("保存")
                case .customDelete: action("取消", flow.back).disabled(flow.busy); next("删除供应商", destructive: true)
                case .connected: next("完成")
                case .accounts: action("关闭", flow.close)
                }
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 14).frame(minHeight: 60)
    }

    func action(_ title: String, _ perform: @escaping () -> Void, destructive: Bool = false) -> some View {
        Button(action: perform) {
            if destructive { Text(title).foregroundStyle(Color(nsColor: palette.error)) }
            else { Text(title) }
        }
        .buttonStyle(DesktopButtonStyle(palette: palette, motion: look.animatesControls, kind: .secondary))
        .fixedSize()
    }

    private func next(_ title: String, destructive: Bool = false) -> some View {
        Button(action: flow.proceed) {
            if destructive { Text(title).foregroundStyle(Color(nsColor: palette.error)) }
            else { Text(title) }
        }
        .buttonStyle(DesktopButtonStyle(palette: palette, motion: look.animatesControls,
                                        kind: destructive ? .secondary : .primary))
        .fixedSize().disabled(!flow.canContinue)
    }

    func providerCopy(_ title: String, _ detail: String, role: DesktopTextRole = .body) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.desktop(role)).lineLimit(2).truncationMode(.middle).help(title)
            if !detail.isEmpty {
                Text(detail).font(.desktop(.caption)).foregroundStyle(secondary).fixedSize(horizontal: false, vertical: true)
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    func choice<Badge: View>(_ title: String, _ detail: String, owner: String,
                             mark: LoginDirectory.Mark? = nil, selected: Bool, connected: Bool? = nil,
                             choose: @escaping () -> Void, @ViewBuilder badge: () -> Badge) -> some View {
        Button(action: choose) {
            HStack(spacing: 14) {
                ProviderMark(id: owner, size: 20, look: look, mark: mark)
                    .accessibilityHidden(true).overlay(alignment: .bottomTrailing) {
                    if let connected {
                        Circle().fill(connected ? Color(nsColor: palette.success) : .clear)
                            .overlay(Circle().stroke(connected ? Color(nsColor: palette.success) : secondary, lineWidth: DesktopStroke.hairline))
                            .frame(width: 5, height: 5).offset(x: 3, y: 3)
                    }
                }
                providerCopy(title, detail)
                badge()
            }
            .padding(.horizontal, 12).padding(.vertical, 9).frame(minHeight: 52)
            .background { if selected { DesktopSelection(palette: palette) } }
            .animation(look.animatesControls && !reduced ? DesktopMotion.selection : nil, value: selected)
        }.buttonStyle(DesktopPress(motion: look.animatesControls, palette: palette)).accessibilityAddTraits(selected ? .isSelected : [])
    }

    func note(_ text: String, symbol: String = "lock") -> some View {
        Label(text, systemImage: symbol).font(.desktop(.caption)).foregroundStyle(secondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

extension ProviderFlow {
    func handle(_ event: NSEvent) -> Bool {
        guard event.modifierFlags.intersection([.command, .option, .control, .shift]).isEmpty,
              (event.window?.firstResponder as? NSTextView)?.hasMarkedText() != true else { return false }
        switch event.keyCode {
        case 53:
            if !event.isARepeat { back() }
        case 36, 76:
            guard !event.isARepeat else { return true }
            if page == .accounts || deviceAuthorization != nil || providerInput != nil { return false }
            proceed()
        case 125, 126:
            let delta = event.keyCode == 125 ? 1 : -1
            func move<T: Identifiable>(_ items: [T], _ id: String?) -> T? where T.ID == String {
                guard !items.isEmpty else { return nil }
                let i = (items.firstIndex { $0.id == id } ?? 0) + delta
                return items[max(0, min(i, items.count - 1))]
            }
            switch page {
            case .directory: if let group = move(groups, focus) { focus = group.id }
            case .methods: if let method = move(group?.methods ?? [], focus) { focus = method.id }
            case .intro, .accounts:
                let rows = page == .intro ? accounts.filter(\.available) : connectedIdentities
                if let row = move(rows, selected?.id) { select(row) }
            case .models: if let item = move(options, model?.id) { selectModel(item) }
            default: return false
            }
        default: return false
        }
        return true
    }
}
