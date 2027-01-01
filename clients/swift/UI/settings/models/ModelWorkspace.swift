import SwiftUI
import OmpClient

enum HubScope: Equatable {
    case roles, all, provider(String)
    var provider: String? { if case let .provider(id) = self { return id }; return nil }
}

enum HubTask: Equatable {
    case assign(String), backup(ModelCenter.Owner, Int?), protect
    var role: String? {
        switch self {
        case let .assign(name): name
        case let .backup(owner, _) where owner.type == .role: owner.id
        default: nil
        }
    }
}

enum HubAbility: String, CaseIterable {
    case all = "全部能力", vision = "可看图", reasoning = "可思考", tools = "可用工具", text = "仅文本"
    func accepts(_ item: ModelCenter.Item) -> Bool {
        switch self {
        case .all: true
        case .vision: item.vision == true
        case .tools: item.tools == true
        case .reasoning: !item.levels.isEmpty
        case .text: item.vision == false
        }
    }
}

enum HubConfirm {
    case discard, removeChain(ModelCenter.Owner), removeRole(String), replace(String), delete(String)
    case use(HubPreset), capacity
}

enum HubStrip {
    case name(save: Bool), groups, help, compact(ModelCenter.Item)
    case backupPlan(ModelCenter.Item, protect: Bool)
    case effort(ModelCenter.Item, HubTask, current: String?)
    case confirm(HubConfirm)
}

enum PresetAction: String { case list, choose = "switch", save, clear, delete }
enum HubField: Hashable { case search, name }

@MainActor
final class ModelWorkspace: ObservableObject {
    let context: SettingsContext
    let requestedName: String
    let managesRoles: Bool
    private weak var client: Connection?
    private let conversation: String?
    private let epoch: Int?
    private var readTask, filterTask, previewTask, commitTask: Task<Void, Never>?
    private var presented = false
    @Published private(set) var page: ModelCenter?
    @Published private(set) var results: ModelCenter?
    @Published private(set) var providers = [ProviderDirectory.Provider]()
    @Published private(set) var advisor: SettingRow?
    @Published private(set) var appliedModel = ""
    @Published private(set) var loading = false
    @Published private(set) var filtering = false
    @Published private(set) var saving = false
    @Published private(set) var stale = false
    @Published var message: String?
    @Published var draft = ModelDraft()
    @Published var scope: HubScope
    @Published var query = ""
    @Published var field: HubField?
    @Published var rail = false
    @Published var info = false
    @Published var moreAvailable = false
    var eligibleNew = [String: Set<String>]()
    @Published var kind: String?
    @Published var ability = HubAbility.all
    @Published var section: ModelCenter.Role.Section?
    @Published var target: HubTask?
    @Published var selected = "" {
        didSet {
            if selected != oldValue, case .backup = target, !stale, message != nil { message = nil }
        }
    }
    @Published var row = HubRow.role("default")
    @Published var strip: HubStrip?
    @Published var assignment: HubAssignment?
    @Published var cursor = 0
    @Published var name = ""
    @Published var presetMode: PresetAction?
    @Published var previewName = ""
    @Published var previews = [String: HubPreset]()
    @Published var previewBusy = false
    var returning: (scope: HubScope, row: HubRow, selected: String, query: String, kind: String?, ability: HubAbility)?
    var lastPreset: String?
    var narrow = false
    var pageStep = 1

    init(context: SettingsContext, roles: Bool = false, action: PresetAction? = nil, name: String = "") {
        self.context = context
        managesRoles = roles
        self.scope = roles ? .roles : .all
        client = context.connection
        conversation = context.conversation
        epoch = context.session.connectedEpoch
        requestedName = name
        presetMode = action
        self.name = name
    }

    var look: DesktopAppearance { context.look }
    var currentModel: String { conversation == nil ? context.welcomeModel ?? appliedModel : appliedModel }
    var valid: Bool {
        presented && client != nil && client === context.connection && epoch == context.session.connectedEpoch
            && context.conversation == conversation && context.session.connected
    }
    var editable: Bool {
        valid && !saving && !stale && context.editable && page?.writable == true &&
            context.session.active?.state.inFlight != true
    }

    func begin() {
        presented = true
        context.settingsKeys? { [weak self] event in self?.handle(event) ?? false }
        if page == nil { reload() }
    }

    func end() {
        presented = false
        readTask?.cancel()
        stopBrowsing()
        commitTask?.cancel()
    }

    func inspectAdvisor() async {
        advisor = nil
        guard let client, client.supportsPreferences, valid, !stale else { return }
        let key = "advisor.enabled"
        let settings = try? await client.settings(query: key)
        guard !Task.isCancelled, valid, !stale, row == .role("advisor") else { return }
        advisor = settings?.items.first { $0.id == key }
    }

    func stopBrowsing() {
        filterTask?.cancel()
        previewTask?.cancel()
        filtering = false
        previewBusy = false
    }

    func reload() {
        guard let client, valid, client.supportsModelCenter else {
            message = "此连接不支持模型中心"
            stale = true
            return
        }
        stopBrowsing()
        readTask?.cancel()
        loading = true
        message = nil
        strip = nil
        assignment = nil
        target = nil
        readTask = Task { [weak self, conversation] in
            do {
                let directory = try await client.browseModels(conversation)
                try Task.checkCancellation()
                let selection = try await client.models(conversation)
                let providers = client.supportsProviders ? try? await client.providers(conversation) : nil
                guard let self, !Task.isCancelled, self.valid else { return }
                self.draft = ModelDraft(directory)
                self.page = directory
                self.results = directory
                self.providers = providers?.providers ?? []
                self.appliedModel = selection.model
                self.selected = directory.items.first { $0.id == self.currentModel }?.selector ?? ""
                self.query = ""
                self.kind = nil
                self.ability = .all
                self.previews = [:]
                self.eligibleNew = [:]
                self.stale = false
                self.loading = false
                if self.presetMode != nil { self.preparePreset() }
                else {
                    self.keepVisibleSelection()
                    self.field = self.scope == .roles ? nil : .search
                }
            } catch {
                guard let self, !Task.isCancelled else { return }
                self.loading = false
                self.invalidate("无法读取模型目录，请刷新重试")
            }
        }
    }

    func invalidate(_ text: String = "设置或编辑权限已变化，请刷新后重试") {
        stopBrowsing()
        strip = nil
        assignment = nil
        stale = true
        advisor = nil
        message = text
    }

    func browse() {
        filterTask?.cancel()
        message = nil
        filtering = false
        guard let client, valid, let page, !stale else { return }
        if scope == .roles { keepVisibleSelection(); return }
        let provider = scope.provider, kind = kind
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        // New roles need a fresh SDK eligibility check, while existing ones
        // have already been projected by the same SDK browser.
        let role = target?.role.flatMap { id in page.roles.contains { $0.id == id } ? nil : id }
        guard provider != nil || kind != nil || !text.isEmpty || role != nil else {
            results = page
            keepVisibleSelection()
            return
        }
        filtering = true
        filterTask = Task { [weak self, conversation] in
            do {
                if !text.isEmpty { try await Task.sleep(for: .milliseconds(140)) }
                let next = try await client.browseModels(conversation, provider: provider,
                                                         query: text.isEmpty ? nil : text, role: role, kind: kind)
                guard let self, !Task.isCancelled, self.valid else { return }
                guard next.revision == page.revision else { self.invalidate(); return }
                if let role {
                    self.eligibleNew[role, default: []].formUnion(next.items.map(\.selector))
                }
                self.results = next
                self.filtering = false
                self.keepVisibleSelection()
            } catch {
                guard let self, !Task.isCancelled, self.valid else { return }
                self.filtering = false
                self.results = nil
                self.message = "无法筛选当前目录，请检查名称和权限"
            }
        }
    }

    func preview(_ id: String, then apply: Bool = false) {
        previewName = id
        readPreset(id, then: apply)
    }

    func readPreset(_ id: String, then apply: Bool = false) {
        previewTask?.cancel()
        previewBusy = false
        guard let client, valid, let page, !stale else { return }
        if let cached = previews[id] {
            if apply { requestSwitch(cached) }
            return
        }
        previewBusy = true
        previewTask = Task { [weak self, conversation] in
            do {
                let result = try await client.browseModels(conversation, preset: id)
                guard let self, !Task.isCancelled, self.valid else { return }
                self.previewBusy = false
                guard result.revision == page.revision, let detail = result.detail else {
                    self.invalidate()
                    return
                }
                let preset = HubPreset(detail)
                self.previews[id] = preset
                if apply { self.requestSwitch(preset) }
            } catch {
                guard let self, self.valid, !Task.isCancelled else { return }
                self.previewBusy = false
                self.message = "无法读取此预设，原选择已保留"
            }
        }
    }

    func apply(confirmed: Bool = false) {
        guard let page, editable, draft.dirty, strip == nil, assignment == nil, target == nil else { return }
        if !confirmed, let next = primary(.init(.role, "default")), next.id != appliedModel,
           let used = context.session.snapshot.usage?.used, used > next.context {
            strip = .confirm(.capacity)
            return
        }
        stopBrowsing()
        saving = true
        message = nil
        let edits = draft.edits
        commitTask = Task { [weak self] in
            guard let self else { return }
            var written = 0
            do {
                let (connection, id) = try await context.editing()
                let original = conversation
                @MainActor func authorized() -> Bool {
                    presented && !Task.isCancelled && connection === client && connection === context.connection &&
                        epoch == context.session.connectedEpoch && context.editable && context.conversation == id &&
                        (original == nil || original == id)
                }
                guard authorized() else { throw ClientError.staleSelection }
                var revision = page.revision
                for edit in edits {
                    guard authorized() else { throw ClientError.staleSelection }
                    let scope: ModelScope
                    switch edit {
                    case .assign, .use: scope = .session
                    default: scope = .desktop
                    }
                    let result = try await connection.configureModels(edit, conversation: id, revision: revision,
                                                                    confirm: true, scope: scope)
                    revision = result.revision
                    written += 1
                }
                guard authorized() else { throw ClientError.staleSelection }
                saving = false
                context.refresh()
                context.close()
            } catch {
                guard presented, !Task.isCancelled else { return }
                saving = false
                if written > 0 { context.refresh() }
                let lead = written > 0 ? "已应用 \(written) 项，" : ""
                invalidate(lead + "操作未全部完成，请刷新核对。不会自动重试。")
            }
        }
    }
}
