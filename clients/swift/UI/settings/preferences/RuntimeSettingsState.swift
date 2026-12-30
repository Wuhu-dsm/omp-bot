import SwiftUI
import OmpClient

enum PreferenceSection: String, CaseIterable, Identifiable {
    case general, appearance, keys, agent, accounts, models, usage, access, omp, config
    var id: String { rawValue }

    var heading: (title: String, icon: String, hint: String) {
        switch self {
        case .general: ("常规", "gearshape", "首次配置与当前工作区")
        case .appearance: ("外观", "paintpalette", "窗口风景、字体和状态栏")
        case .keys: ("键盘", "keyboard", "发送按键和自定义快捷键")
        case .agent: ("智能体", "sparkles", "当前智能体与运行设置")
        case .accounts: ("供应商与账号", "person.2", "连接服务、切换或固定身份")
        case .models: ("模型", "cpu", "默认角色、本轮选择与回退")
        case .usage: ("用量与额度", "chart.bar", "查看余额、预算和请求明细")
        case .access: ("权限与信任", "checkmark.shield", "查看项目授权、收紧工具权限和管理命名密钥")
        case .omp: ("omp 设置", "slider.horizontal.3", "检查运行设置及其生效范围")
        case .config: ("配置来源", "doc.text", "核对本机偏好、会话选择与项目配置")
        }
    }

    var group: String {
        switch self {
        case .general, .appearance, .keys: "应用"
        case .agent, .accounts, .models, .usage: "智能体"
        default: "工作区"
        }
    }

    var route: SettingsRoute? {
        switch self {
        case .accounts: .accounts
        case .models: .models
        case .usage: .usage
        default: nil
        }
    }

    var keywords: String {
        switch self {
        case .appearance: "字号 透明度 动效 字体 壁纸 背景 深色 浅色 主题 跟随系统 风景 内存 上下文 状态栏"
        case .keys: "快捷键 发送键 回车 冲突 录制 还原 轮换"
        case .accounts: "登录 服务商 身份"
        case .agent: "助手"
        case .models: "备用 回退 顾问 思考 轮换 预设 速度 采样"
        case .access: "信任 范围 审批 规则 读取 写入 搜索 工具 拒绝"
        case .usage: "预算 余额 限额 热力图"
        case .general: "首次启动 向导"
        default: ""
        }
    }
}

enum TrustSection: String, CaseIterable, Identifiable {
    case tools = "工具权限", layers = "配置来源", paths = "内部标识", secrets = "命名密钥"
    var id: String { rawValue }
}

enum PreferenceDecision: Equatable {
    case discard(SettingsRoute?), domains, policy, secret(SecretAction)
}

@MainActor
final class RuntimeSettings: ObservableObject {
    let context: SettingsContext
    let owner = UUID()
    let client: Connection?
    let conversation: String?
    let browser: SettingsBrowser?
    let draft: DesktopDefaults.Draft?
    var look: DesktopAppearance { context.look }
    var options: DesktopOptions { draft?.preview ?? look.savedOptions }
    var project: Bool { context.session.service?.project == true }
    var active: Bool {
        !disposed && client === context.connection && context.conversation == conversation && client?.connected == true
    }
    var writable: Bool { loaded && active && context.editable && browser?.current?.writable == true }
    var canEditLocal: Bool { writable && draft != nil && !busy && secretTicket == nil }
    var listing: SettingsListing? { active ? browser?.listing : nil }
    var changedLocal: Bool { draft?.current != draft?.preview }
    var changedSDK: Bool { browser?.preview != nil }
    var changedPolicy: Bool { browser?.edits.contains { $0.tool != nil } == true }
    var dirty: Bool { changedLocal || changedSDK || secretTicket != nil }
    var canApply: Bool {
        writable && dirty && !busy && !expired && recorder?.recording == nil && recorder?.validating != true &&
            recorder?.preview.canApply != false && (secretTicket == nil || context.session.focused) &&
            (!changedSDK || browser?.canApply == true)
    }
    var model: ModelOption? { catalog?.items.first { $0.id == catalog?.model } }

    @Published var section: PreferenceSection
    @Published var tab = "appearance"
    @Published var access = TrustSection.tools
    @Published var onlyEditable = false
    @Published var modifiedKeys = false {
        didSet { if oldValue != modifiedKeys { cancelRecording() } }
    }
    @Published var pathFilter: SettingRow.Access?
    @Published var pathQuery = ""
    @Published var expanded: String?
    @Published var query = ""
    @Published var focusSearch = 0
    @Published var results: [SettingRow]?
    @Published var decision: PreferenceDecision?
    @Published var notice: String?
    @Published var busy = false
    @Published var recorder: ShortcutRecorder?
    @Published var keyWarning: String?
    var keyGeneration = 0
    @Published var catalog: ModelCatalog?
    @Published var providers: ProviderDirectory?
    @Published var aliases: SecretList?
    @Published var secretTicket: SecretTicket?
    @Published var reference: ProtectedEntry?
    @Published var secretNotice: String?
    @Published var loaded = false
    @Published var expired = false
    private var started = false
    private var peeking = false
    private(set) var disposed = false
    private var requests: Task<Void, Never>?
    private var search: Task<Void, Never>?
    private var expiry: Task<Void, Never>?

    init(context: SettingsContext, access: Bool) {
        self.context = context
        section = access ? .access : .general
        client = context.connection
        conversation = context.conversation
        browser = context.connection.map(SettingsBrowser.init)
        draft = try? context.defaults.editPreferences()
    }

    func peek(_ enabled: Bool) {
        guard enabled != peeking, !enabled || !disposed else { return }
        peeking = enabled
        context.peek?(enabled)
    }

    func start() {
        guard !started else { return }
        started = true
        context.settingsKeys? { [weak self] event in self?.handle(event) ?? false }
        reload()
    }

    func reload() {
        guard !busy, !disposed else { return }
        guard let client, let browser, active, client.supportsPreferences else {
            notice = "当前连接不支持设置。"
            return
        }
        loaded = false
        scheduleExpiry(nil)
        perform {
            try await browser.open()
            try self.check()
            self.loaded = true
            self.expired = false
            if self.draft == nil { self.notice = "无法读取本机偏好，已保留原文件。" }
            if self.recorder == nil {
                let overrides = self.options.controls.shortcuts?.overrides ?? [:]
                if let keys = try? await client.desktopShortcuts(overrides) {
                    self.recorder = ShortcutRecorder(client, current: keys)
                }
            }
            self.catalog = client.supportsModels ? try? await client.models(self.conversation) : nil
            self.providers = client.supportsProviders ? try? await client.providers(self.conversation) : nil
            try self.check()
            if self.section == .access && self.access == .secrets { await self.readSecrets() }
        }
    }

    func check() throws {
        try Task.checkCancellation()
        guard active else { throw ClientError.staleSelection }
    }

    func perform(_ operation: @escaping @MainActor () async throws -> Void) {
        guard !busy, !disposed else { return }
        busy = true
        notice = nil
        requests = Task { [weak self] in
            guard let self else { return }
            defer { self.busy = false }
            do { try await operation() }
            catch {
                guard !self.disposed else { return }
                self.aliases = nil
                self.reference = nil
                self.secretTicket = nil
                self.decision = nil
                self.notice = Self.explain(error)
                if !self.active || self.browser?.current == nil || error as? ClientError == .service("stale_version") ||
                    error as? ClientError == .service("read_only") {
                    self.loaded = false
                    self.scheduleExpiry(nil)
                }
            }
        }
    }

    static func explain(_ error: Error) -> String {
        switch error {
        case ClientError.service("stale_version"), ClientError.staleSelection:
            "设置或会话已变化。请重新读取后再修改。"
        case ClientError.service("read_only"), ClientError.readOnly:
            "当前没有修改权限。请检查工作区授权与编辑权。"
        case ClientError.service("not_configured"), ClientError.incompatible:
            "当前环境未开放这项功能。"
        case ClientError.service("attachment_unavailable"):
            "该引用已存在或已失效，请重新查看当前会话中的可用名称。"
        case ClientError.service("invalid_query"), ClientError.invalidFrame:
            "这项选择不可用，请重新读取设置。"
        default:
            "暂时无法核对结果，请重新读取。不会自动重试。"
        }
    }

    func navigate(_ destination: PreferenceSection, access target: TrustSection = .tools) {
        guard decision == nil else { return }
        if let route = destination.route {
            if canOpen(route) { leave(route) }
            return
        }
        cancelRecording()
        query = ""
        results = nil
        expanded = nil
        onlyEditable = false
        pathQuery = ""
        pathFilter = nil
        section = destination
        access = target
        if destination == .access && target == .secrets && !busy {
            perform { await self.readSecrets() }
        }
    }

    func reveal(_ row: SettingRow) {
        guard row.visible, listing?.items.contains(row) == true else { return }
        if row.tab == "internal" {
            navigate(.access, access: .paths)
            pathQuery = row.id
        } else {
            navigate(.omp)
            tab = row.tab
            expanded = row.id
        }
    }

    func runSearch() {
        search?.cancel()
        results = nil
        let phrase = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !phrase.isEmpty, loaded, let browser, !busy else { return }
        search = Task { [weak self] in
            do {
                try await Task.sleep(for: .milliseconds(165))
                try await browser.search(phrase)
                try Task.checkCancellation()
                guard let self, self.active else { return }
                self.results = browser.matches ?? []
            } catch {
                if !Task.isCancelled {
                    self?.results = []
                    self?.notice = Self.explain(error)
                }
            }
        }
    }

    func change(_ update: (inout DesktopOptions) -> Void) {
        guard canEditLocal, let draft else { return }
        update(&draft.preview)
        objectWillChange.send()
        look.previewOptions(draft.preview, owner: owner)
    }

    func scene(_ scene: Landscape) {
        change { look.choose(scene, in: &$0.theme) }
    }

    func leave(_ route: SettingsRoute? = nil) {
        guard decision == nil, !busy else { return }
        peek(false)
        cancelRecording()
        if dirty { decision = .discard(route) }
        else { exit(route) }
    }

    func exit(_ route: SettingsRoute? = nil) {
        dispose()
        if let route { context.show(route) }
        else { context.close() }
    }

    func dispose() {
        guard !disposed else { return }
        disposed = true
        search?.cancel()
        requests?.cancel()
        expiry?.cancel()
        peek(false)
        recorder?.cancel()
        draft?.cancel()
        look.endPreview(owner: owner)
        let ticket = secretTicket, client = client, browser = browser
        aliases = nil
        reference = nil
        secretTicket = nil
        Task {
            if let ticket { _ = try? await client?.finishNamedSecret(ticket, confirm: false) }
            try? await browser?.cancel()
        }
    }

    func scheduleExpiry(_ expires: Int?) {
        expiry?.cancel()
        expired = false
        guard let expires else { return }
        // Ticket lifetime is checked again by the service at confirmation.
        expiry = Task { [weak self] in
            let deadline = Double(expires) / 1_000 - Date().timeIntervalSince1970
            try? await Task.sleep(for: .seconds(max(0, deadline)))
            guard !Task.isCancelled, let self else { return }
            self.expired = true
            self.decision = nil
            self.notice = "预览已过期。请取消或重新读取设置。"
        }
    }
}
