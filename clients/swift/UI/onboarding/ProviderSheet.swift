import SwiftUI
import OmpClient

struct ProviderContent: View {
    @StateObject var flow: ProviderFlow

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
    private var selection: String {
        switch flow.page {
        case .intro: return flow.selected?.id ?? ""
        case .models: return flow.model?.id ?? ""
        default: return flow.focus
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            if flow.browsingLogin || flow.page == .authorize || flow.page == .connected {
                ProviderLogin(flow: flow)
            } else {
                management
            }
        }
        .font(.desktop(.body))
        .settingsAppearance(look, refresh: flow.objectWillChange)
        .onAppear { [weak flow] in flow?.context.settingsKeys? { [weak flow] in flow?.handle($0) ?? false } }
        .task { await flow.open() }
        .onDisappear { flow.cancel() }
    }

    private var management: some View {
        VStack(spacing: 0) {
            header
            if !wizard { Divider() }
            if flow.loaded && flow.page == .accounts {
                accounts
            } else if flow.loaded {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            switch flow.page {
                            case .intro, .models, .review: wizardBody
                            case .directory, .methods, .authorize, .connected, .accounts: EmptyView()
                            case .desktop, .pin, .logout: confirmation
                            case .customEdit:
                                CustomProviderForm(draft: $flow.customDraft, apis: flow.customDirectory?.apis ?? [],
                                                   look: look, enabled: flow.canEditCustom)
                                if let error = flow.customError { note(error, symbol: "exclamationmark.triangle") }
                            case .customDelete: customDeletion
                            }
                        }
                        .frame(maxWidth: wizard ? 720 : 850, alignment: .leading)
                        .padding(.horizontal, 24)
                        .padding(.vertical, 18)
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
    }

    @ViewBuilder private var header: some View {
        if wizard { steps }
        else {
            HStack(spacing: 12) {
                Image(systemName: "person.crop.circle").settingsSymbol()
                    .foregroundStyle(secondary).accessibilityHidden(true)
                switch flow.page {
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
                case .accounts:
                    if !flow.editable { Label("当前窗口只读", systemImage: "lock").foregroundStyle(secondary) }
                case .desktop: Text("本会话设置已生效").foregroundStyle(secondary)
                default: EmptyView()
                }
                Spacer()
                switch flow.page {
                case .directory, .methods, .authorize, .connected: EmptyView()
                case .intro, .models: next("下一步")
                case .review: next("完成设置")
                case .desktop: action("仅本次会话", flow.close); next("设为桌面默认")
                case .logout: action("取消", flow.back); next("仅在本地退出", destructive: true)
                case .pin: action("取消", flow.back); next(flow.restoring ? "恢复自动" : "固定此账号")
                case .customEdit: action("取消", flow.back).disabled(flow.busy); next("保存")
                case .customDelete: action("取消", flow.back).disabled(flow.busy); next("删除供应商", destructive: true)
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
                             mark: LoginDirectory.Mark? = nil, selected: Bool,
                             choose: @escaping () -> Void, @ViewBuilder badge: () -> Badge) -> some View {
        Button(action: choose) {
            HStack(spacing: 14) {
                ProviderMark(id: owner, size: 20, look: look, mark: mark)
                    .accessibilityHidden(true)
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
            guard !event.isARepeat else { return true }
            if browsingLogin && !query.isEmpty { filterLogin("") }
            else if page == .methods && route == .login { close() }
            else { back() }
        case 36, 76:
            guard !event.isARepeat else { return true }
            if page == .accounts || deviceAuthorization != nil || providerInput != nil { return false }
            if route == .login && browsingLogin { confirmLogin() }
            else { proceed() }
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
