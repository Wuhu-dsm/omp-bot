import AppKit
import SwiftUI
import OmpClient

struct ProviderIdentity: Identifiable {
    let owner: ProviderDirectory.Provider
    let account: ProviderDirectory.Account?
    let login: LoginDirectory.Method?
    var id: String { owner.id + ":" + (account?.id ?? "") }
    var available: Bool { account.map { $0.state == .available } ?? (owner.method != .accounts) }
    var logoutAccount: String? {
        login?.accounts.first { $0.state == .signedIn && (login?.browser == true || $0.id == account?.id) }?.id
    }
    var canLogout: Bool { logoutAccount != nil }
    var caption: String {
        if let login { return login.name }
        switch owner.method {
        case .key: return "个人授权"
        case .isolated: return "隔离服务"
        case .accounts: return "项目预置"
        }
    }
    var status: String {
        switch account?.state {
        case .expired: return "已过期"
        case .unavailable: return "暂不可用"
        default: return "可用"
        }
    }
}

/// One sheet owns one SDK directory revision. Changing sessions must never
/// redirect a pending confirmation to the newly selected conversation.
@MainActor
final class ProviderFlow: ObservableObject {
    enum Page {
        case intro, models, review, desktop, directory, methods, authorize, connected, accounts, pin, logout
    }
    let context: SettingsContext
    let route: SettingsRoute
    @Published private(set) var page: Page
    @Published private(set) var busy = false
    @Published private(set) var loaded = false
    @Published private(set) var error: String?
    @Published private(set) var directory: ProviderDirectory?
    @Published private(set) var catalog: ModelCatalog?
    @Published private(set) var deviceAuthorization: DeviceAuthorization?
    @Published var query = "" { didSet { focusGroup() } }
    @Published var focus = ""
    @Published var alias = ""
    @Published var wizardAccount = ""
    @Published var alsoDefault = false
    @Published private var accountKey = ""
    @Published private var modelID = ""
    private let link: Connection?
    private let setup: ProviderSetup?
    private let openBrowser: (URL) -> Bool
    private var conversation: String?
    private var desktopRevision: String?
    private var closed = false
    private var restore = false

    init(context: SettingsContext, route: SettingsRoute, openBrowser: @escaping (URL) -> Bool = { NSWorkspace.shared.open($0) }) {
        self.context = context
        self.route = route
        self.openBrowser = openBrowser
        link = context.connection
        conversation = context.conversation
        setup = context.connection.map { ProviderSetup($0) }
        page = route == .accounts ? .accounts : route == .setup ? .intro : .directory
    }

    var authorizing: Bool { page == .authorize && setup?.busy == true }
    var current: Bool {
        !closed && context.connection === link && conversation == context.conversation
    }
    var editable: Bool { current && context.editable }
    var supportsDefaults: Bool { link?.supportsModelCenter == true && context.session.service?.project == true }
    var group: LoginDirectory.Group? { setup?.group }
    var method: LoginDirectory.Method? { setup?.method }
    var allGroups: [LoginDirectory.Group] { setup?.directory?.groups ?? [] }
    var groups: [LoginDirectory.Group] {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return allGroups }
        return allGroups.filter { g in
            g.title.localizedCaseInsensitiveContains(text) || g.label.localizedCaseInsensitiveContains(text)
                || g.methods.contains { $0.matches(text) }
        }
    }
    var allowed: [LoginDirectory.Account] { method?.accounts.filter { $0.state == .signedOut } ?? [] }
    var restriction: String? {
        if let reason = method?.loginRestriction { return reason }
        return editable ? nil : "当前窗口只读，不能添加账号。"
    }
    var accounts: [ProviderIdentity] {
        let methods = allGroups.flatMap(\.methods)
        return (directory?.providers ?? []).flatMap { owner -> [ProviderIdentity] in
            if owner.method != .accounts {
                let login = methods.first { $0.browser && $0.provider == owner.id && $0.accounts.contains { $0.state == .signedIn } }
                return [.init(owner: owner, account: nil, login: login)]
            }
            return owner.accounts.map { account in
                let login = methods.first { method in
                    method.provider == owner.id && method.accounts.contains {
                        $0.id == account.id && $0.state != .signedOut
                    }
                }
                return .init(owner: owner, account: account, login: login)
            }
        }
    }
    var selected: ProviderIdentity? { accounts.first { $0.id == accountKey } }
    var currentProvider: String? {
        if conversation == nil, let model = context.welcomeModel {
            return catalog?.items.first { $0.id == model }?.provider
        }
        return directory?.provider
    }
    var fixed: String? { directory?.account }
    var blocked: Bool {
        guard let fixed else { return false }
        return !accounts.contains { $0.owner.id == currentProvider && $0.account?.id == fixed && $0.available }
    }
    private var canRestore: Bool {
        accounts.contains { $0.owner.id == currentProvider && $0.account != nil && $0.available }
    }
    var recoveryTitle: String { canRestore ? "恢复自动" : options.isEmpty ? "重新连接" : "选择模型" }
    var options: [ModelOption] {
        let ids = Set(accounts.filter(\.available).map(\.owner.id))
        return catalog?.items.filter { $0.context > 0 && ids.contains($0.provider) } ?? []
    }
    var model: ModelOption? { options.first { $0.id == modelID } }
    var provider: ProviderDirectory.Provider? { directory?.providers.first { $0.id == model?.provider } }
    var restoring: Bool { restore }
    var canContinue: Bool {
        guard !busy && loaded && current else { return false }
        switch page {
        case .directory: return groups.contains { $0.id == focus }
        case .methods: return group?.methods.contains { $0.id == focus } == true
        case .authorize: return restriction == nil && allowed.contains { $0.id == alias }
        case .connected, .accounts: return true
        case .intro, .models, .review:
            guard editable, model != nil, let provider else { return false }
            return wizardAccount.isEmpty || provider.accounts.contains { $0.id == wizardAccount && $0.state == .available }
        case .desktop, .pin, .logout: return editable
        }
    }

    func open() async {
        guard !busy, !closed else { return }
        busy = true
        loaded = false
        desktopRevision = nil
        alsoDefault = false
        error = nil
        defer { busy = false }
        do {
            guard let setup else { throw ClientError.disconnected }
            try await setup.open()
            try await refresh()
            focusGroup()
            loaded = true
        } catch { if !closed { self.error = "暂时无法读取供应商，请检查连接后重试。" } }
    }

    private func refresh() async throws {
        guard let link, current else { throw ClientError.staleSelection }
        let owners = try await link.providers(conversation)
        let models = link.supportsModels ? try await link.models(conversation) : nil
        guard current else { throw ClientError.staleSelection }
        directory = owners
        catalog = models
        let active = accounts.first { $0.owner.id == currentProvider && $0.account?.id == owners.account }
        let initial = active ?? accounts.first { $0.available && $0.owner.id == currentProvider }
            ?? accounts.first(where: \.available) ?? accounts.first
        accountKey = initial?.id ?? ""
        let target = conversation == nil ? context.welcomeModel ?? models?.model : models?.model
        modelID = options.first { $0.id == target }?.id ?? options.first?.id ?? ""
        wizardAccount = currentProvider == model?.provider ? owners.account ?? "" : ""
    }

    private func focusGroup() {
        let visible = groups
        focus = (visible.first { g in g.methods.contains { $0.loginRestriction == nil } } ?? visible.first)?.id ?? ""
    }

    func select(_ row: ProviderIdentity) {
        guard !busy, page == .accounts || page == .intro && row.available && editable else { return }
        accountKey = row.id
        if page == .intro {
            if model?.provider != row.owner.id { modelID = options.first { $0.provider == row.owner.id }?.id ?? "" }
            wizardAccount = row.account?.id ?? ""
        }
    }

    func selectModel(_ value: ModelOption) {
        guard editable, !busy, page == .models else { return }
        if value.provider != model?.provider {
            wizardAccount = value.provider == currentProvider ? fixed ?? "" : ""
        }
        modelID = value.id
    }

    func connect() {
        guard !busy else { return }
        query = ""
        page = .directory
    }

    func askToPin() {
        guard !busy, editable, let selected, selected.account != nil, selected.available,
              selected.owner.id == currentProvider else { return }
        restore = selected.account?.id == fixed
        page = .pin
    }

    func askToRestore() {
        guard !busy, editable, fixed != nil else { return }
        guard canRestore else {
            if options.isEmpty { connect() } else { context.show(.models) }
            return
        }
        restore = true
        page = .pin
    }

    func askToLogout() {
        guard !busy, editable, selected?.canLogout == true else { return }
        page = .logout
    }

    func openAuthorizationPage() {
        guard current, page == .authorize, authorizing, let deviceAuthorization else { return }
        error = openBrowser(deviceAuthorization.url) ? nil : "无法打开默认浏览器，可重新打开授权页。"
    }

    func pickLoginRow(_ id: String, on displayedPage: Page) {
        guard page == displayedPage, loaded, current, !busy else { return }
        if focus == id { proceed() }
        else { focus = id }
    }

    func proceed() {
        guard canContinue else { return }
        switch page {
        case .intro: page = .models
        case .models: page = .review
        case .directory:
            guard let setup, (try? setup.choose(group: focus)) != nil, let group else { return }
            let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
            let matches = group.methods.filter { $0.matches(term) }
            let initial = matches.isEmpty ? group.methods : matches
            focus = (initial.first { $0.loginRestriction == nil } ?? initial.first)?.id ?? ""
            page = .methods
        case .methods:
            guard let setup, (try? setup.choose(method: focus)) != nil else { return }
            alias = allowed.first?.id ?? ""
            page = .authorize
            if method?.browser == true && canContinue { startCommit() }
        case .connected: leaveLogin()
        case .accounts: close()
        default: startCommit()
        }
    }

    private func startCommit() {
        busy = true
        error = nil
        Task { await commit() }
    }

    private func leaveLogin() {
        let personalSetupDone = route == .setup && page == .connected && method?.browser == true &&
            options.count == 1 && model?.id == catalog?.model
        if route == .login || personalSetupDone { close() }
        else { page = route == .setup ? .intro : .accounts }
    }

    private func commit() async {
        defer { busy = false; deviceAuthorization = nil }
        let requested = page
        var appliedSession = false
        do {
            guard editable, let link, let setup else { throw ClientError.readOnly }
            let owner = currentProvider
            let (client, id) = try await context.editing()
            guard !closed, link === client, context.connection === link, context.conversation == id,
                  conversation == nil || conversation == id, context.editable else { throw ClientError.staleSelection }
            conversation = id
            switch requested {
            case .review:
                guard let provider, let model else { throw ClientError.staleSelection }
                if provider.method == .accounts {
                    let account = wizardAccount.isEmpty ? nil : wizardAccount
                    _ = try await link.chooseProvider(provider.id, account: account, model: model.id, conversation: id)
                } else {
                    _ = try await link.chooseModel(model.id, effort: nil, conversation: id)
                }
                guard current else { return }
                context.refresh()
                appliedSession = true
                if alsoDefault && supportsDefaults {
                    let center = try await link.browseModels(id, role: "default")
                    guard editable, center.writable, center.items.contains(where: { $0.id == model.id })
                    else { throw ClientError.readOnly }
                    desktopRevision = center.revision
                    page = .desktop
                } else { close() }
            case .desktop:
                guard let revision = desktopRevision, let model else { throw ClientError.staleSelection }
                _ = try await link.configureModels(.assign("default", model: model.id), conversation: id,
                                                   revision: revision, confirm: true, scope: .desktop)
                guard current else { return }
                context.refresh()
                close()
            case .pin:
                guard let owner else { throw ClientError.staleSelection }
                let result = try await link.chooseProvider(owner, account: restore ? nil : selected?.account?.id,
                                                           conversation: id)
                guard current else { return }
                directory = result
                page = .accounts
                context.refresh()
            case .authorize, .logout:
                let account: String
                if requested == .logout {
                    guard let selected, let method = selected.login, let name = selected.logoutAccount,
                          let group = allGroups.first(where: { $0.methods.contains(method) })
                    else { throw ClientError.readOnly }
                    try setup.choose(group: group.id)
                    try setup.choose(method: method.id)
                    account = name
                } else { account = alias }
                try await setup.confirm(requested == .authorize ? .login : .logout, account: account, conversation: id,
                                        onBrowser: { [weak self] authorization in
                    guard let self, current, page == .authorize else { return }
                    let firstChallenge = deviceAuthorization == nil
                    deviceAuthorization = authorization
                    if firstChallenge { openAuthorizationPage() }
                })
                guard current else { return }
                error = nil
                context.refresh()
                try await refresh()
                if requested == .authorize {
                    if let row = accounts.first(where: { $0.logoutAccount == account && $0.login?.id == method?.id }) {
                        accountKey = row.id
                        if route == .setup {
                            modelID = options.first { $0.provider == row.owner.id }?.id ?? ""
                            wizardAccount = row.account?.id ?? ""
                        }
                    }
                    page = .connected
                } else { page = .accounts }
            default: break
            }
        } catch {
            guard !closed else { return }
            loaded = false
            page = route == .accounts ? .accounts : route == .setup ? .intro : .directory
            self.error = requested == .desktop || appliedSession
                ? "当前会话已设置，桌面默认未确认。请重新读取配置。"
                : "未能确认操作结果，请重新读取供应商与账号。"
        }
    }

    func back() {
        if busy { if page == .authorize || !loaded { close() }; return }
        switch page {
        case .intro, .accounts, .desktop: close()
        case .directory, .connected: leaveLogin()
        case .methods:
            focus = group?.id ?? ""
            setup?.back()
            page = .directory
        case .authorize:
            focus = method?.id ?? ""
            page = .methods
        case .models: page = .intro
        case .review: page = .models
        case .logout, .pin: page = .accounts
        }
    }

    func close() {
        guard !closed else { return }
        cancel()
        context.close()
    }

    func cancel() {
        guard !closed else { return }
        closed = true
        deviceAuthorization = nil
        if let setup { Task { try? await setup.cancel() } }
    }
}
