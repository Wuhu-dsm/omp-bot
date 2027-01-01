import AppKit
import OmpClient

extension DesktopDefaults: AppearancePreferences {}

@MainActor
final class ChatWindow: NSObject, NSWindowDelegate {
    private let root: URL
    private let workspace: URL
    private let expectedProject: Bool?
    let defaults: DesktopDefaults
    private let prepare: () async throws -> Void
    let window: NSWindow
    let body: Workspace
    let session = DesktopSession()
    let transcript = Conversation()
    private var queueBridge: QueueBridge?
    lazy var sideQuestions = SideQuestions(self, root: root)
    private var drafts = Drafts()
    private var attachments = [String?: [DraftAttachment]]()
    private var sideDrafts = Set<String?>()
    private var displayed: String?
    // Claiming edit rights for settings, a private reference or an aside
    // does not send the first question on the main conversation.
    var draftOwner: String?
    private var titles = [String: String]()
    private var titleQueue = [String]()
    private var fetching = false
    private var opening = false
    private var firstConnection = true
    private var reconnect: Task<Void, Never>?
    private var poll: Task<Void, Never>?
    private var closed = false
    private var stopped = false
    private var lastRunNotice: String?
    var onClose: (() -> Void)?
    var onStop: (() -> Void)?

    init(look: DesktopAppearance, root: URL, defaults: DesktopDefaults, workspace: URL,
         branch: String, project: Bool? = nil, prepare: @escaping () async throws -> Void) {
        self.root = root
        self.workspace = workspace
        expectedProject = project
        self.defaults = defaults
        self.prepare = prepare
        body = Workspace(look, workspace: workspace, branch: branch)
        window = AppWindow(contentRect: NSRect(x: 0, y: 0, width: 1160, height: 760),
                           styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView],
                           backing: .buffered, defer: true)
        super.init()
        window.isReleasedWhenClosed = false
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.titlebarSeparatorStyle = .none
        window.minSize = NSSize(width: 640, height: 480)
        window.contentView = body
        window.contentView?.wantsLayer = true
        window.delegate = self
        window.initialFirstResponder = body.editor.input
        window.center()
        bind()
    }

    private func bind() {
        queueBridge = QueueBridge(session, body.outbox)
        body.completions.bind(session)
        body.completions.handleWorkflow = { [weak self] in self?.workflow($0, argument: $1) ?? false }
        bindProtection()
        bindSettings()
        body.editor.bindAliases(session) { [weak body] in body?.error.present($0) }
        transcript.restoreTitles(defaults)
        body.outbox.imageTitles = transcript.titles
        session.onChange = { [weak self] in self?.render() }
        session.onStream = { [weak self] in
            guard let self, !closed else { return }
            updateProgress()
            transcript.render(session, in: body.transcript)
        }
        session.onActivityChange = { [weak self] in
            self?.act { try await $0.session.refreshService() }
        }
        session.onError = { [weak self] error in self?.problem(error) }
        body.onHome = { [weak self] in self?.choose(nil) }
        body.sidebar.onSelect = { [weak self] name in self?.choose(name) }
        body.sidebar.onTitle = { [weak self] name in self?.loadTitle(name) }
        body.onChoice = { [weak self] choice in
            let selection = self?.session.selection
            self?.act { window in
                guard window.session.selection == selection else { return }
                try await window.decide(choice)
            }
        }
        body.editor.onRevokeTools = { [weak self] generation in
            self?.act { window in
                guard window.body.editor.revokeGeneration == generation else { return }
                do { try await window.session.revokeToolGrants() }
                catch where window.body.editor.revokeGeneration != generation { return }
                guard window.body.editor.revokeGeneration == generation else { return }
                window.body.error.present("已撤销本会话的命令许可与保护引用。")
            }
        }
        body.card.visible = { [weak session] token in session?.approvalVisible(token) }
        body.transcript.onImage = { [weak body] images, index in
            guard let body else { return }
            body.editor.showImages(images, index: index, names: body.transcript.selectedImageNames,
                                   numbers: body.transcript.selectedImageNumbers)
        }
        body.editor.onEdit = { [weak self] text in
            guard let self else { return }
            drafts[displayed] = text
        }
        body.editor.recall.prompts = { [weak session] in
            session?.snapshot.items.reversed().compactMap {
                $0.role == "user" && $0.truncated != true ? .init(text: $0.text, chips: $0.chips ?? []) : nil
            } ?? []
        }
        body.editor.onSubmit = { [weak self] text in self?.send(text) }
        body.editor.onCancel = { [weak self] in
            guard let id = self?.session.active?.id else { return }
            self?.act { try await $0.session.cancel(id) }
        }
        body.onStop = { [weak self] in self?.onStop?() }
        body.onRetry = { [weak self] in self?.begin() }
        body.onForget = { [weak self] in
            guard let self, let active = session.active, active.state == .failed, session.access == .edit else { return }
            act { client in
                guard let connection = client.session.connection else { throw ClientError.disconnected }
                let removed = try await connection.forget(active.id)
                if client.session.active?.id == active.id {
                    client.body.error.present(removed ? "已清除失败请求的原文" : "已无可清除的原文")
                }
            }
        }
        body.status.usage.fetch = { [weak session] refresh in
            guard let connection = session?.connection else { throw ClientError.disconnected }
            return try await connection.dashboard(refresh: refresh)
        }
        body.status.usage.onRefresh = { [weak self] in self?.act { try await $0.session.refresh() } }
        body.reading.loadHistory = { [weak self] in
            guard let self else { return }
            let selection = session.selection
            guard !closed, !session.loading else { return }
            try await transcript.earlier(session, all: true)
            try Task.checkCancellation()
            if !closed && session.selection == selection { render() }
        }
        body.transcript.onEarlier = { [weak self] in
            self?.act { client in
                try await client.transcript.earlier(client.session)
                client.render()
            }
        }
    }

    func act(_ action: @escaping (ChatWindow) async throws -> Void) {
        Task { [weak self] in
            guard let self, !closed else { return }
            do { try await action(self) }
            catch { problem(error) }
        }
    }

    func begin() {
        guard !closed, !opening, !session.connected else { return }
        stopped = false
        reconnect?.cancel()
        reconnect = nil
        act { try await $0.open() }
    }

    func open() async throws {
        guard !closed, !opening, !stopped else { return }
        opening = true
        defer { opening = false }
        try await session.focus(inFront)
        try await prepare()
        guard !closed, !stopped else { return }
        // Selecting the restored session can publish a new run notice during connect.
        body.error.present(nil)
        body.shortcutsDefault = nil
        try await session.connect(root: root)
        let project = session.service?.project == true
        guard expectedProject != true || project,
              !project || session.connection?.supportsModels == true,
              session.service?.workspace == nil || session.service?.workspace == workspace.path else {
            session.disconnect()
            throw ClientError.unsafeProfile
        }
        if session.selection == nil, let recent = defaults.string(forKey: Self.lastSessionKey),
           session.conversations.contains(where: { $0.conversation == recent }) {
            try await session.select(recent)
        }
        guard !closed, !stopped, let connection = session.connection else { return }
        if connection.supportsPreferences {
            let defaults = try? await connection.desktopShortcuts()
            guard !closed, !stopped, session.connection === connection else { return }
            body.shortcutsDefault = defaults
        }
        for intent in drafts.pending.values {
            let run = try await connection.lookup(request: intent.request)
            settle(intent, run: run)
        }
        await body.completions.modelsMenu.restore()
        guard !closed, !stopped, session.connection === connection else { return }
        opening = false
        render()
        if firstConnection && session.service?.configured == false && session.conversations.isEmpty &&
            body.editor.input.string.isEmpty && body.settingsPanel == nil { present(.setup) }
        firstConnection = false
        poll?.cancel()
        poll = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                guard let self, !Task.isCancelled, session.connected else { return }
                if window.isVisible {
                    do {
                        try await session.refreshService()
                        body.completions.modelsMenu.sync(force: true)
                    } catch { problem(error) }
                }
            }
        }
    }

    func stopAccepted() {
        guard !closed, !stopped else { return }
        stopped = true
        reconnect?.cancel()
        if session.connected, session.service?.stopping != true {
            act { try await $0.session.refreshService() }
        }
        if !session.connected { render() }
    }

    private func problem(_ error: Error) {
        guard !closed, !stopped || session.connected else { return }
        switch error {
        case ClientError.staleSelection: return
        case ClientError.readOnly: body.error.present("编辑权已变更，草稿已保留。")
        case ClientError.approvalGuard: body.error.present("请核对新的审批请求。")
        case ClientError.expired, ClientError.service("approval_rejected"):
            body.error.present("本次授权已失效，请重新核对。")
        case ClientError.service("history_unavailable"), ClientError.service("stale_version"):
            body.error.present("记录不可用或已变化，请重新打开会话。")
        case ClientError.busy: body.error.present("当前任务还在处理，请稍后再试。")
        case ClientError.service("quota_exceeded"):
            body.error.present("当前模型额度已用完。请检查额度或手动选择其他模型。", forModel: true)
        case ClientError.service("not_configured"):
            body.error.present("所选模型当前不可用，请重新选择。", forModel: true)
        case ClientError.service("unsupported_effort"):
            body.error.present("当前模型不支持所选思考档位，请重新选择。", forModel: true)
        case ClientError.service("attachment_unavailable"):
            body.error.present("无法提交附件，请检查图片和当前模型的图文能力。")
        case ClientError.incompatible: body.error.present("服务版本不兼容，请停止旧服务后再连接。")
        case ClientError.unsafeProfile: body.error.present("本地配置目录不可用，请检查路径与访问权限。")
        case ClientError.disconnected, ClientError.timeout:
            guard !stopped else { return }
            body.error.present("服务连接中断，正在核对原任务…")
            recover()
        default:
            body.error.present(session.connected ? "操作未完成，请核对会话状态。" : "暂时无法启动服务，请从「会话与服务」重新连接。")
        }
    }

    private func recover() {
        guard reconnect == nil else { return }
        reconnect = Task { [weak self] in
            defer { self?.reconnect = nil }
            for milliseconds in [280, 650, 1400, 2700] {
                try? await Task.sleep(for: .milliseconds(milliseconds))
                guard let self, !Task.isCancelled, !closed, !stopped else { return }
                if opening { continue }
                do { try await open(); return }
                catch { continue }
            }
            self?.body.error.present("未能恢复连接，草稿已保留。可在「会话与服务」中重试。")
        }
    }

    private func choose(_ name: String?) {
        guard session.connected, !opening, !body.backdrop.coveredByPanel else { return }
        body.dismissOverlay()
        body.error.present(nil)
        body.editor.input.endComposition()
        act { client in
            try await client.session.select(name)
            guard client.session.selection == name else { return }
            client.remember()
            client.body.focusSelectedEditor()
        }
    }

    func send(_ text: String, routed: Bool = false) {
        if body.editor.interpreterBlocked {
            body.error.present("此项目未授权直接执行命令，已保留草稿。")
            return
        }
        if !routed && !body.editor.literalDraft && sideQuestions.route(text) { return }
        if body.outbox.route(text) { return }
        guard session.canSend, !opening, session.selection == displayed else { return }
        let shelf = body.editor.attachments
        guard !shelf.blocked else { return }
        let content = shelf.composition(text)
        guard content.text.utf16.count <= 32768 else { body.error.present("消息太长，请分段发送。"); return }
        drafts[displayed] = text
        let menu = body.completions.modelsMenu, initial = menu.initial, selection = menu.once
        let taskModel = menu.taskModel
        guard body.editor.modelReady,
              let intent = drafts.begin(displayed, content: content.text, items: shelf.items,
                                        chips: content.chips, oneTurn: menu.once) else { return }
        shelf.items = []
        transcript.show(intent, after: session.snapshot.items.last?.id)
        body.editor.replace("")
        body.error.present(nil)
        render(sending: intent)
        act { client in
            do {
                if client.session.selection == nil {
                    try await client.session.select(intent.conversation)
                    menu.moveTaskChoice(taskModel, to: intent.conversation)
                }
                guard client.session.selection == intent.conversation else { throw ClientError.staleSelection }
                if let initial { try await menu.applyInitial(initial, to: intent.conversation) }
                let run = try await client.session.submit(intent.text, request: intent.request,
                                                          images: intent.images, model: selection?.model,
                                                          effort: selection?.effort, taskModel: taskModel, chips: intent.chips)
                client.settle(intent, run: run)
            } catch {
                if client.session.connected { client.settle(intent, run: nil) }
                throw error
            }
        }
    }

    private func settle(_ intent: Drafts.Pending, run: Run?) {
        guard drafts.settle(intent, accepted: run != nil) else { return }
        if run == nil {
            if displayed == intent.conversation {
                let shelf = body.editor.attachments
                shelf.items = intent.restoring(shelf.items)
            } else {
                let later = attachments[intent.conversation] ?? []
                attachments[intent.conversation] = intent.restoring(later)
            }
        }
        transcript.received(intent, run: run)
        if session.selection == intent.conversation {
            if run == nil {
                body.editor.replace(drafts[intent.conversation])
                body.completions.modelsMenu.setOnce(intent.oneTurn)
            } else { remember() }
        }
        render()
    }

    private func decide(_ choice: Choice) async throws {
        switch choice {
        case .setup: break
        case .takeover: try await session.takeover()
        case .refreshLock: try await session.select(session.selection)
        case .inspect(let id): try await session.inspect(id)
        case .respond(let decision, let token):
            guard inFront else { return }
            try await session.answer(decision, token: token)
        case .resolve(let action, let id, let risk):
            guard inFront, session.review?.id == id else { return }
            try await session.resolve(action, acceptReplayRisk: risk)
        }
    }

    private func render(sending intent: Drafts.Pending? = nil) {
        settingsAvailability()
        guard !closed else { return }
        let name = session.selection ?? intent?.conversation
        let shelf = body.editor.attachments
        let vision = session.service?.vision == true
        if session.service?.project != true && shelf.vision != vision { shelf.vision = vision }
        if name != displayed {
            if body.editor.recall.hasSideTag(body.editor.input) { sideDrafts.insert(displayed) }
            let saved = body.editor.recall.draftItems
            attachments[displayed] = saved.isEmpty ? nil : saved
            shelf.items = attachments.removeValue(forKey: name) ?? []
            body.editor.replace(drafts[name], sideCommand: sideDrafts.remove(name) != nil)
            displayed = name
            body.error.present(nil)
        }
        body.editor.revokeOwner = session.service?.project == true && session.connection?.supportsTools == true &&
            session.access == .edit ? session.selection : nil
        let request = session.approval.map { Card.approve(token: $0.token, description: $0.description, session: $0.session) }
        let review = session.review.map { ticket in
            let prompt = ticket.input ?? ticket.target ?? "原请求已清理"
            let result = ticket.hasCompletionEvidence ? "发现完成记录" : "未找到完整的完成记录"
            let context = "\(result) · 已有 \(ticket.priorDecisionCount) 次审批决定\n\(prompt)"
            return Card.review(id: ticket.id, evidence: context, canRetry: ticket.canRetry && !ticket.hasCompletionEvidence)
        }
        let pending = name.flatMap { drafts.pending[$0] }
        if draftOwner != name || session.active != nil || !session.snapshot.items.isEmpty { draftOwner = nil }
        if let name, titles[name] == nil {
            if let first = session.snapshot.items.first(where: { $0.role == "user" }) {
                titles[name] = title(first.text, chips: first.chips)
            } else if let pending { titles[name] = title(pending.text, chips: pending.chips) }
        }
        if let run = session.active, lastRunNotice != run.id {
            if run.state == .failed {
                lastRunNotice = run.id
                body.error.present(run.reason == "provider_rejected" ?
                    "模型服务已限流。稍后可以手动重试。" : "任务执行失败。可在「会话与服务」清除本次失败原文。")
            } else if run.state == .completed, run.reason == "model_fallback",
                      session.historyReady, let model = session.snapshot.usage?.model, model != run.model {
                lastRunNotice = run.id
                body.error.present("本轮由备用模型 \(model) 完成，后续仍使用原选择。")
            }
        }
        if session.service?.stopping == true { stopAccepted() }
        if stopped && !session.connected {
            body.error.present("后台服务连接已关闭。可在「会话与服务」重新连接。")
        }
        if session.snapshot.hasEarlier == true || session.snapshot.items.contains(where: { $0.truncated == true }) {
            body.editor.recall.older = { [weak session] in
                guard let session else { throw ClientError.disconnected }
                return try await session.previousQuestions()
            }
        } else { body.editor.recall.older = nil }
        let loading = opening || session.loading || name != session.selection
        body.update(WorkspaceState(selected: name, connected: session.connected, loading: loading,
                                   service: session.service, active: session.active, rights: session.access,
                                   canSend: session.canSend && !opening, approval: request, review: review,
                                   focused: session.focused, canApprove: session.canApprove,
                                   waitingForReceipt: pending != nil, unsent: draftOwner != nil && pending == nil))
        body.status.setUsage(session.snapshot.usage, for: name)
        updateProgress()
        if session.connected { sideQuestions.sync() } else { sideQuestions.disconnect() }
        listMain()
        transcript.render(session, in: body.transcript, sending: intent)
    }

    private func updateProgress() {
        let active = session.connected && session.approval == nil && session.active?.conversation == displayed
            ? session.active : nil
        body.connectionLine.update(active, bytes: session.streaming.utf8.count, sequence: session.streamingPosition)
    }

    func listMain() { body.list(sideQuestions.visible(session.displayedRuns), titles: titles) }

    private func loadTitle(_ name: String) {
        guard !closed, !titleQueue.contains(name), session.connected else { return }
        titleQueue.append(name)
        guard !fetching else { return }
        fetching = true
        Task { [weak self] in
            guard let self else { return }
            defer { fetching = false; titleQueue.removeAll() }
            while !closed, let connection = session.connection, !titleQueue.isEmpty {
                let key = titleQueue[0]
                let page = try? await connection.snapshot(key)
                if let first = page?.items.first(where: { $0.role == "user" }), titles[key] == nil {
                    titles[key] = title(first.text, chips: first.chips)
                }
                titleQueue.removeFirst()
            }
            if !closed { listMain() }
        }
    }

    private var inFront: Bool {
        window.isKeyWindow && window.occlusionState.contains(.visible) && !window.isMiniaturized
    }

    private func focusChanged() {
        guard !closed else { return }
        let focused = inFront
        if focused { body.look.refreshPreferences() }
        if !focused {
            session.approvalVisible(nil)
            body.card.update(body.card.state)
        }
        act { client in
            if client.session.focused != focused { try await client.session.focus(focused) }
            if focused && client.inFront && client.session.connected && !client.opening {
                client.remember()
                client.body.card.reportVisibility()
            }
        }
    }

    func windowDidBecomeKey(_ notification: Notification) { focusChanged() }
    func windowDidResignKey(_ notification: Notification) { focusChanged() }
    func windowDidChangeOcclusionState(_ notification: Notification) { focusChanged() }

    func windowWillClose(_ notification: Notification) {
        closed = true
        body.settingsPanel?.close(focus: false)
        sideQuestions.disconnect(close: true)
        body.reading.close(focus: false)
        poll?.cancel()
        reconnect?.cancel()
        session.disconnect()
        onClose?()
    }
}
