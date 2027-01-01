import SwiftUI
import OmpClient

/// Only presentation and a user's pending choice live here. The service supplies the
/// registry, selector order, model defaults and the authoritative session choice.
struct ModelSelection: Equatable {
    let model: String
    let effort: String?
    var role: String? = nil
    var fromEffort: String? = nil

    func apply(to conversation: String, on link: Connection) async throws -> ModelCatalog {
        try await link.chooseModel(model, effort: effort, conversation: conversation, role: role, fromEffort: fromEffort)
    }

    static func label(_ value: String?) -> String {
        switch value {
        case nil, "default": "默认"
        case "auto": "自动"
        case "off": "关闭"
        case "minimal": "最低"
        case "low": "低"
        case "medium": "中"
        case "high": "高"
        case "xhigh": "极高"
        case "max": "最高"
        default: value ?? ""
        }
    }
}

extension ModelOption {
    var capability: String {
        switch vision {
        case true: "支持图片"
        case false: "仅文本"
        case nil: "图片能力未知"
        }
    }

    func nextLevel(after value: String?, forward: Bool) -> String? {
        guard !levels.isEmpty else { return nil }
        guard let index = levels.firstIndex(of: value ?? defaultLevel ?? "") else {
            return forward ? levels.first : levels.last
        }
        return levels[min(levels.count - 1, max(0, index + (forward ? 1 : -1)))]
    }
}

@MainActor
final class ModelMenu {
    unowned let body: Workspace
    weak var session: DesktopSession?
    private weak var owner: Connection?
    private var conversation: String?
    private var rights: Access?
    private var catalog: ModelCatalog?
    private var welcome: ModelSelection?
    private(set) var once: ModelSelection?
    private var update: Task<Void, Never>?
    private(set) var directory: ModelCenter?
    private var taskChoices = [String?: String]()
    var taskModel: String? { taskChoices[conversation] }
    var canPickTask: Bool { requiresCatalog && owner?.supportsModelCenter == true }
    private var browsing: Task<Void, Never>?
    var loadingDirectory: Bool { browsing != nil }
    private var saving = false
    private var revision = 0

    init(_ body: Workspace) { self.body = body }

    private var requiresCatalog: Bool { body.state.service?.workspace != nil }
    var selected: ModelSelection? {
        if let initial { return initial }
        guard let catalog, option(catalog.model) != nil else { return nil }
        return ModelSelection(model: catalog.model, effort: catalog.effort)
    }

    var options: [ModelOption] { catalog?.items ?? [] }
    var sessionModel: String? { selected?.model }
    var initial: ModelSelection? { body.state.selected == nil ? welcome : nil }

    var canReset: Bool {
        !saving && (body.state.selected == nil ? welcome != nil : catalog?.source == "session")
    }

    var source: String {
        if initial != nil { return "本次选择" }
        switch catalog?.source {
        case "session": return "会话"
        case "env": return "环境"
        case "runtime": return "运行配置"
        case "overlay": return "临时配置"
        case "project": return "项目"
        case "global": return "全局"
        case "default": return "默认"
        default: return ""
        }
    }

    func option(_ id: String?) -> ModelOption? { catalog?.items.first { $0.id == id } }

    func matches(_ query: String) -> [String] {
        guard body.state.connected, body.state.service?.configured == true else { return [] }
        return options.filter {
            query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) ||
                ($0.selector ?? $0.id).localizedCaseInsensitiveContains(query)
        }.map(\.id)
    }

    func preview(_ option: ModelOption) -> String? {
        if selected?.model == option.id, let level = selected?.effort { return level }
        return option.defaultLevel
    }

    func caption(_ choice: ModelSelection) -> String {
        guard let option = option(choice.model) else { return choice.model }
        guard !option.levels.isEmpty else { return option.title }
        return option.title + " · " + ModelSelection.label(choice.effort ?? option.defaultLevel)
    }

    func sync(force: Bool = false) {
        let state = body.state
        let connection = session?.connection
        let catalogLink = connection?.supportsModels == true && state.service?.configured == true ? connection : nil
        if owner !== catalogLink || conversation != state.selected || rights != state.rights {
            if conversation != state.selected || owner !== catalogLink {
                body.error.clearModelNotice()
                once = nil
                if owner !== connection { taskChoices.removeAll() }
                else { taskChoices[nil] = nil }
            }
            body.quickPicker?.close(focusInput: false)
            directory = nil
            owner = catalogLink
            conversation = state.selected
            rights = state.rights
            invalidate()
            catalog = nil
        }
        if state.connected, !state.loading, let owner, !saving, update == nil, force || catalog == nil {
            fetch(owner)
        }
        display()
    }

    /// While the workspace is opening, sync binds the connection but holds
    /// automatic refresh until selection, shortcuts and pending intents settle.
    func restore() async {
        guard let owner, catalog == nil else { return }
        if update == nil { fetch(owner) }
        await update?.value
    }

    private func invalidate() {
        revision &+= 1
        browsing?.cancel()
        browsing = nil
        update?.cancel()
        update = nil
        saving = false
    }

    func cycle(_ direction: ModelDirection) {
        guard !saving, body.state.canSend, body.state.editable, let link = owner, link.supportsModelCenter,
              conversation != nil, conversation == body.state.selected else { return }
        fetch(link, direction: direction)
        display()
    }

    private func fetch(_ link: Connection, choice: ModelSelection? = nil, reset: Bool = false,
                       direction: ModelDirection? = nil) {
        invalidate()
        saving = choice != nil || reset || direction != nil
        let generation = revision, name = conversation
        update = Task { [weak self] in
            do {
                let result: ModelCatalog
                if let direction, let name {
                    result = try await link.cycleModel(direction, conversation: name)
                } else if reset, let name {
                    result = try await link.resetModel(name)
                } else if let choice, let name {
                    result = try await choice.apply(to: name, on: link)
                } else {
                    result = try await link.models(name)
                }
                guard let self, generation == revision, owner === link, session?.selection == name,
                      !Task.isCancelled else { return }
                if catalog != result {
                    if body.completions.choosingModel { body.completions.dismiss() }
                    body.quickPicker?.close()
                    directory = nil
                }
                if saving || result.model != catalog?.model || result.effort != catalog?.effort {
                    body.error.clearModelNotice()
                }
                catalog = result
                if saving { once = nil }
                if let choice {
                    if result.model != choice.model || (choice.effort != nil && choice.effort != result.effort) {
                        body.error.present("已按模型能力调整为 " + caption(.init(model: result.model, effort: result.effort)))
                    }
                }
            } catch {
                guard let self, generation == revision, owner === link, !Task.isCancelled else { return }
                if !saving { catalog = nil; directory = nil }
                body.error.present(!saving ? "暂时无法读取模型，已保留草稿。" : "无法更改会话模型，已保留原选择。", forModel: true)
            }
            guard let self, revision == generation else { return }
            update = nil
            saving = false
            display()
            if catalog != nil && (requiresCatalog || body.quickPicker != nil) { loadDirectory(refresh: true) }
        }
    }

    /// Choosing alone never creates a session. Apply the confirmed choice
    /// when the first action acquires editing rights for this draft.
    func applyInitial(_ choice: ModelSelection, to name: String) async throws {
        guard let session, session.selection == name, let link = session.connection,
              session.access == .edit else { throw ClientError.staleSelection }
        invalidate()
        let generation = revision
        saving = true
        display()
        defer { if generation == revision { saving = false; display() } }
        let result = try await choice.apply(to: name, on: link)
        guard generation == revision, session.selection == name, session.connection === link,
              session.access == .edit else { throw ClientError.staleSelection }
        catalog = result
        if welcome == choice { welcome = nil }
        if requiresCatalog { loadDirectory(refresh: true) }
    }

    func loadDirectory(refresh: Bool = false) {
        guard let link = owner, link.supportsModelCenter, catalog != nil, browsing == nil,
              refresh || directory == nil else { return }
        let generation = revision, name = conversation
        browsing = Task { [weak self] in
            let page = try? await link.browseModels(name, kind: "chat")
            guard let self, !Task.isCancelled, revision == generation, owner === link, session?.selection == name else { return }
            browsing = nil
            directory = page
            display()
            body.quickPicker?.received(page)
        }
    }

    func request(_ choice: ModelSelection, scope: QuickPicker.Scope = .session) {
        if scope == .task { pickTask(choice.model); return }
        let apply: () -> Void = { [weak self] in
            guard let self else { return }
            if scope == .turn { setOnce(choice) } else { confirm(choice) }
        }
        let used = session?.snapshot.usage?.used ?? 0
        if let context = option(choice.model)?.context, used > context {
            _ = SessionSheet(body, title: "当前内容超过新模型的窗口",
                detail: "已用 \(used.formatted()) 个 token，目标窗口为 \(context.formatted())。下次发送前需要压缩上下文。",
                label: "继续切换") { _ in apply() }
        } else { apply() }
    }

    private func pickTask(_ id: String) {
        guard canPickTask, body.state.canSend, body.state.editable, option(id) != nil, !saving else { return }
        taskChoices[conversation] = id
    }

    func moveTaskChoice(_ choice: String?, to id: String) {
        guard session?.selection == id, owner === session?.connection else { return }
        taskChoices[id] = choice
    }

    func confirm(_ choice: ModelSelection) {
        let state = body.state
        guard state.canSend, state.editable, body.editor.input.isEditable,
              matches("").contains(choice.model), !saving else { return }
        if let link = owner, state.selected != nil {
            fetch(link, choice: choice)
        } else {
            welcome = choice
            body.error.clearModelNotice()
            once = nil
        }
        display()
    }

    func reset() {
        let state = body.state
        guard canReset, state.canSend, state.editable, body.editor.input.isEditable else { return }
        if state.selected == nil {
            body.error.clearModelNotice()
            welcome = nil
            once = nil
        } else if let owner, state.selected == conversation, conversation != nil {
            fetch(owner, reset: true)
        }
        display()
    }

    func setOnce(_ choice: ModelSelection?) {
        if let choice, choice != once { body.error.clearModelNotice() }
        once = choice
        display()
    }

    func vision(_ id: String?) -> Bool? {
        if let id { return option(id)?.vision }
        return body.state.service?.vision
    }

    func permitsSteer(_ run: Run?, withImages: Bool) -> Bool {
        guard let run, !requiresCatalog || run.model != nil else { return false }
        if let once, once.model != run.model || (once.effort != nil && once.effort != run.effort) { return false }
        return !withImages || vision(run.model) == true
    }

    private func display() {
        let state = body.state, editor = body.editor
        let choice = once ?? selected
        let current = choice.flatMap { option($0.model) }
        let hub = state.service?.workspace != nil && owner?.supportsModelCenter == true
        editor.badge = ModelBadge(provider: current?.provider,
            preset: hub ? directory?.modified ?? directory?.active ?? "预设" : nil,
            modified: directory?.modified != nil, selectable: !saving && !options.isEmpty)
        editor.modelReady = !saving && (!requiresCatalog || current != nil)
        editor.attachments.visionUnknown = requiresCatalog && current?.vision == nil
        if requiresCatalog { editor.attachments.vision = current?.vision == true }

        // Until the catalog is negotiated, the composer owns the service
        // caption. Only a registry entry can enable a model or image input.
        if requiresCatalog, owner != nil {
            if let choice, current != nil {
                editor.showModel(caption(choice) + (once == nil ? "" : " · 本轮"))
            } else {
                editor.showModel(!options.isEmpty ? "选择模型" : update == nil ? "模型不可用" : "读取模型中…")
            }
        } else {
            editor.showModel(once.map { caption($0) + " · 本轮" })
        }
        if !state.connected || state.selected == session?.selection && !state.loading &&
            (!requiresCatalog || catalog != nil || update == nil) {
            editor.finishSessionTools()
        }
        if requiresCatalog, let live = state.active, live.state.inFlight, let model = live.model {
            body.status.modelName(caption(.init(model: model, effort: live.effort)))
        } else if requiresCatalog, let selected {
            body.status.modelName(caption(selected))
        }
    }
}
