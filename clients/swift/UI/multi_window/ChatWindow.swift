import AppKit
import OmpClient

extension DesktopDefaults: AppearancePreferences {}

final class AppWindow: NSWindow {
    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown, let body = contentView as? Workspace, body.handle(event) { return }
        super.sendEvent(event)
    }
}

@MainActor
final class ChatWindow: NSObject, NSWindowDelegate {
    private let root: URL
    private let defaults: DesktopDefaults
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
    private var titles = [String: String]()
    private var titleQueue = [String]()
    private var fetching = false
    private var opening = false
    private var reconnect: Task<Void, Never>?
    private var poll: Task<Void, Never>?
    private var closed = false
    private var stopped = false
    private var lastFailure: String?
    private static let recent = "desktop.lastSession"
    var onClose: (() -> Void)?
    var onStop: (() -> Void)?

    init(look: DesktopAppearance, root: URL, defaults: DesktopDefaults, workspace: URL,
         branch: String, prepare: @escaping () async throws -> Void) {
        self.root = root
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
        body.editor.bindAliases(session) { [weak body] in body?.error.present($0) }
        transcript.restoreTitles(defaults)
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
        body.onChoice = { [weak self] choice in self?.act { try await $0.decide(choice) } }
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

    private func act(_ action: @escaping (ChatWindow) async throws -> Void) {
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
        try await session.connect(root: root)
        if session.selection == nil, let recent = defaults.string(forKey: Self.recent),
           session.conversations.contains(where: { $0.conversation == recent }) {
            try await session.select(recent)
        }
        guard !closed, !stopped, let connection = session.connection else { return }
        for intent in drafts.pending.values {
            let run = try await connection.lookup(request: intent.request)
            settle(intent, run: run)
        }
        body.error.present(nil)
        render()
        poll?.cancel()
        poll = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                guard let self, !Task.isCancelled, session.connected else { return }
                if window.isVisible {
                    do { try await session.refreshService() }
                    catch { problem(error) }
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
        guard session.connected, !opening else { return }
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

    func remember() {
        if let id = session.selection {
            if defaults.string(forKey: Self.recent) != id { defaults.set(id, forKey: Self.recent) }
        } else { defaults.removeObject(forKey: Self.recent) }
    }

    func prepareLocalLabels(_ conversation: Conversation) { conversation.restoreTitles(defaults) }

    private func send(_ text: String) {
        if sideQuestions.route(text) { return }
        if body.outbox.route(text) { return }
        guard session.canSend, !opening, session.selection == displayed else { return }
        let shelf = body.editor.attachments
        guard !shelf.blocked else { return }
        let content = shelf.composition(text)
        guard content.text.utf16.count <= 32768 else { body.error.present("消息太长，请分段发送。"); return }
        drafts[displayed] = text
        let model = body.completions.once ?? body.completions.sessionModel
        guard let intent = drafts.begin(displayed, content: content.text, items: shelf.items, chips: content.chips) else { return }
        shelf.items = []
        transcript.show(intent, after: session.snapshot.items.last?.id)
        body.editor.replace("")
        body.error.present(nil)
        render(sending: intent)
        act { client in
            do {
                if client.session.selection == nil { try await client.session.select(intent.conversation) }
                guard client.session.selection == intent.conversation else { throw ClientError.staleSelection }
                let run = try await client.session.submit(intent.text, request: intent.request,
                                                          images: intent.images, model: model, chips: intent.chips)
                client.settle(intent, run: run)
            } catch {
                if client.session.connected { client.settle(intent, run: nil) }
                throw error
            }
        }
    }

    private func settle(_ intent: Drafts.Pending, run: Run?) {
        drafts.settle(intent, accepted: run != nil)
        if run == nil && !intent.items.isEmpty {
            if displayed == intent.conversation { body.editor.attachments.items.insert(contentsOf: intent.items, at: 0) }
            else { attachments[intent.conversation, default: []].insert(contentsOf: intent.items, at: 0) }
        }
        transcript.received(intent, run: run)
        if session.selection == intent.conversation {
            if run == nil { body.editor.replace(drafts[intent.conversation]) }
            else { remember() }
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
        guard !closed else { return }
        let name = session.selection ?? intent?.conversation
        let shelf = body.editor.attachments
        let vision = session.service?.vision == true
        if shelf.vision != vision { shelf.vision = vision }
        if name != displayed {
            if body.editor.recall.hasSideTag(body.editor.input) { sideDrafts.insert(displayed) }
            let saved = body.editor.recall.draftItems
            attachments[displayed] = saved.isEmpty ? nil : saved
            shelf.items = attachments.removeValue(forKey: name) ?? []
            body.editor.replace(drafts[name], sideCommand: sideDrafts.remove(name) != nil)
            displayed = name
            body.error.present(nil)
        }
        let request = session.approval.map { Card.approve(token: $0.token, description: $0.description) }
        let review = session.review.map { ticket in
            let prompt = ticket.input ?? ticket.target ?? "原请求已清理"
            let result = ticket.hasCompletionEvidence ? "发现完成记录" : "未找到完整的完成记录"
            let context = "\(result) · 已有 \(ticket.priorDecisionCount) 次审批决定\n\(prompt)"
            return Card.review(id: ticket.id, evidence: context, canRetry: ticket.canRetry && !ticket.hasCompletionEvidence)
        }
        let pending = name.flatMap { drafts.pending[$0] }
        if let name, titles[name] == nil {
            if let first = session.snapshot.items.first(where: { $0.role == "user" }) {
                titles[name] = title(first.text, chips: first.chips)
            } else if let pending { titles[name] = title(pending.text, chips: pending.chips) }
        }
        if let run = session.active, run.state == .failed, lastFailure != run.id {
            lastFailure = run.id
            body.error.present("任务执行失败。可在「会话与服务」清除本次失败原文。")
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
        let loading = session.loading || name != session.selection
        body.update(WorkspaceState(selected: name, connected: session.connected, loading: loading,
                                   service: session.service, active: session.active, rights: session.access,
                                   canSend: session.canSend, approval: request, review: review,
                                   focused: session.focused, canApprove: session.canApprove,
                                   waitingForReceipt: pending != nil))
        body.status.setUsage(session.snapshot.usage, for: name)
        updateProgress()
        if session.connected { sideQuestions.sync() } else { sideQuestions.disconnect() }
        listMain()
        transcript.render(session, in: body.transcript, sending: intent)
    }

    private func updateProgress() {
        let active = session.connected && session.approval == nil && session.active?.conversation == displayed
            ? session.active : nil
        body.connectionLine.update(active, bytes: session.streaming.utf8.count)
    }

    func listMain() { body.list(sideQuestions.visible(session.displayedRuns), titles: titles) }

    private func title(_ text: String, chips: [PromptChip]?) -> String {
        let visible = PromptComposition(text: text, chips: chips ?? []).visibleTitle
        return String(visible.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(64))
    }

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

    // Keep the last windowed light positions while AppKit moves the title bar between spaces.
    func windowWillEnterFullScreen(_ notification: Notification) { body.changingSpace = true }
    func windowDidFailToEnterFullScreen(_ window: NSWindow) { body.changingSpace = false }
    func windowDidEnterFullScreen(_ notification: Notification) {
        body.setFullScreen(true)
        body.changingSpace = false
    }

    func windowWillExitFullScreen(_ notification: Notification) {
        body.changingSpace = true
        body.setFullScreen(false)
    }

    func windowDidExitFullScreen(_ notification: Notification) { body.restoreWindowedTitle() }
    func windowDidFailToExitFullScreen(_ window: NSWindow) {
        body.setFullScreen(true)
        body.changingSpace = false
    }

    func windowDidBecomeKey(_ notification: Notification) { focusChanged() }
    func windowDidResignKey(_ notification: Notification) { focusChanged() }
    func windowDidChangeOcclusionState(_ notification: Notification) { focusChanged() }

    func windowWillClose(_ notification: Notification) {
        closed = true
        sideQuestions.disconnect(close: true)
        body.reading.close(focus: false)
        poll?.cancel()
        reconnect?.cancel()
        session.disconnect()
        onClose?()
    }
}
