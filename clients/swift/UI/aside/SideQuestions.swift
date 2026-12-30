import AppKit
import OmpClient

@MainActor
final class SideQuestions {
    private unowned let client: ChatWindow
    private let root: URL
    private var panel: AsidePanel { client.body.aside }
    private var main: DesktopSession { client.session }
    private var records = [AsideRecord]()
    private var automatic = false { didSet { client.body.editor.automatic = automatic } }
    private var routing: Task<Void, Never>?
    private var heldVersion: Int?
    private var pressed: ContinuousClock.Instant?
    private var direct = false
    private(set) var loaded: String?
    private var current: String?
    private var closed = false

    init(_ client: ChatWindow, root: URL) {
        self.client = client
        self.root = root
        panel.onOpen = { [weak self] topic in self?.attach(topic) }
        panel.new.perform = { [weak self] in self?.create("", attachments: []) }
    }

    static func prompt(_ input: String, automatic: Bool) -> String? {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("??") { return nil }
        if text.hasPrefix("?") { return text.dropFirst().trimmingCharacters(in: .whitespacesAndNewlines) }
        if text.split(whereSeparator: \.isWhitespace).first == "/btw" {
            return text.dropFirst(4).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        guard automatic, !text.isEmpty, !text.hasPrefix("/"), !text.hasPrefix("!") else { return nil }
        return text
    }

    func route(_ text: String) -> Bool {
        let editor = client.body.editor
        if let prompt = Self.prompt(text, automatic: false) {
            open(text, prompt)
            return true
        }
        guard let connection = main.connection, !closed, client.body.state.editable,
              !editor.attachments.blocked, !text.hasPrefix("??") else { return false }
        let header = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let slash = main.service?.project == true && header.hasPrefix("/")
        let working = main.active?.state == .running && main.approval == nil
        guard slash || working && (!header.isEmpty || !editor.attachments.images.isEmpty) else { return false }
        let version = editor.inputVersion
        let attachments = editor.attachments.items.map(\.id)
        let owner = main.selection, run = main.active?.id
        let now = ContinuousClock.now
        if heldVersion == version, let pressed, pressed.duration(to: now) < .milliseconds(400) {
            direct = true
            return true
        }
        routing?.cancel()
        heldVersion = version
        pressed = now
        direct = false
        routing = Task { [weak self] in
            guard let self else { return }
            defer {
                if !Task.isCancelled {
                    routing = nil
                    heldVersion = nil
                    pressed = nil
                }
            }
            @MainActor func current() -> Bool {
                !Task.isCancelled && !closed && main.connection === connection && main.selection == owner &&
                editor.inputVersion == version && editor.input.string == text && client.body.state.editable &&
                editor.attachments.items.map(\.id) == attachments && !editor.input.hasMarkedText() &&
                !client.body.outbox.busy
            }
            guard let state = try? await connection.asideRouting(), current() else {
                if current() { client.body.error.present("无法读取当前输入设置，草稿已保留。") }
                return
            }
            automatic = state.automatic
            if slash {
                let name = String(header.dropFirst().prefix { !$0.isWhitespace })
                if state.files.contains(name) {
                    guard attachments.isEmpty else {
                        client.body.error.present("侧问文件命令只接收文字，请先移除附件。")
                        return
                    }
                    open(text, text)
                } else { client.send(text, routed: true) }
                return
            }
            if !automatic || header.hasPrefix("/") || header.hasPrefix("!") {
                client.send(text, routed: true)
                return
            }
            while !direct && now.duration(to: .now) < .milliseconds(400) {
                try? await Task.sleep(for: .milliseconds(15))
                guard current() else { return }
            }
            guard current(), main.active?.id == run else { return }
            if main.active?.state != .running { client.send(text, routed: true); return }
            if direct { client.body.outbox.change(.add, mode: .steer) }
            else { open(text, text, run) }
        }
        return true
    }

    private func open(_ text: String, _ prompt: String, _ run: String? = nil) {
        let editor = client.body.editor
        guard client.body.state.editable, main.connected, !closed, !editor.attachments.blocked else { return }
        let resume = text.trimmingCharacters(in: .whitespacesAndNewlines) == "/btw"
        let attachments = editor.attachments.items
        let topic = run.flatMap { id in panel.topics.first { $0.automaticParent == id && !$0.promoted } }
        if let topic, topic.sending || !topic.session.canSend || !topic.editor.input.string.isEmpty {
            client.body.error.present("请先完成当前侧问，主会话草稿已保留。")
            return
        }
        if !resume { editor.attachments.items = [] }
        editor.replace("")
        editor.onEdit?("")
        if resume { panel.open() }
        else if let topic {
            panel.show(topic)
            topic.editor.attachments.items = attachments
            topic.editor.replace(prompt)
            send(topic, prompt)
        } else { create(prompt, attachments: attachments, run: run) }
    }

    private func create(_ prompt: String, attachments: [DraftAttachment], run: String? = nil) {
        guard client.body.state.editable, main.connected, !closed else { return }
        if main.selection == nil {
            Task { [weak self] in
                guard let self, !closed, main.selection == nil else { return }
                do {
                    try await client.claimDraft()
                    guard !closed else { return }
                    create(prompt, attachments: attachments)
                } catch { client.body.error.present("请连接主会话后重试侧问。") }
            }
            return
        }
        let topic = panel.create()
        topic.automaticParent = run
        topic.editor.attachments.items = attachments
        topic.editor.replace(prompt)
        topic.pending = prompt.isEmpty && attachments.isEmpty ? nil : prompt
    }

    func sync() {
        guard !closed, let connection = main.connection, connection.connected, connection.supportsEditor else { return }
        let name = main.selection ?? ""
        guard current != name else { return }
        routing?.cancel()
        heldVersion = nil
        current = name
        loaded = nil
        panel.select(name, history: records)
        Task { [weak self] in
            guard let self, !closed else { return }
            do {
                let page = try await connection.asides()
                guard !closed, name == current, connection === main.connection else { return }
                automatic = page.automatic
                records = page.records
                panel.merge(name, history: records)
                loaded = name
                client.listMain()
            } catch {
                guard !closed, name == current else { return }
                client.body.error.present("侧问历史读取失败，请重新打开会话。")
            }
        }
    }

    func visible(_ runs: [Run]) -> [Run] {
        let branches = Set(records.filter(\.branch).map(\.id))
        return runs.filter {
            let name = $0.conversation
            return !name.hasPrefix("side-") || UUID(uuidString: String(name.dropFirst(5))) == nil || branches.contains(name)
        }
    }

    func disconnect(close: Bool = false) {
        routing?.cancel()
        heldVersion = nil
        closed = close
        current = nil
        loaded = nil
        for topic in panel.topics { topic.session.disconnect() }
    }

    private func permitted(_ topic: AsideDetail) -> Bool {
        !closed && topic.parent == main.selection && main.access == .edit && main.connected &&
        main.approval == nil && main.review == nil && main.active?.state != .uncertain
    }

    private func act(_ topic: AsideDetail, _ work: @escaping @MainActor (SideQuestions, AsideDetail) async throws -> Void) {
        Task { [weak self, weak topic] in
            guard let self, let topic, !closed, topic.parent == main.selection else { return }
            do { try await work(self, topic) }
            catch {
                if !closed { topic.inform("操作未完成，请核对连接和当前编辑权。") }
            }
        }
    }

    private func attach(_ topic: AsideDetail) {
        topic.conversation.restoreTitles(client.defaults)
        let session = topic.session
        topic.save.perform = { [weak self, weak topic] in
            if let topic { self?.act(topic) { try await $0.persist($1, saveNote: true) } }
        }
        topic.confirm.perform = { [weak self, weak topic] in
            guard let topic, let transfer = topic.confirmation else { return }
            topic.cancelTransfer()
            self?.act(topic) { try await $0.inject($1, transfer) }
        }
        topic.branch.perform = { [weak self, weak topic] in
            if let topic { self?.act(topic) { try await $0.promote($1) } }
        }
        topic.retry.perform = { [weak self, weak topic] in
            guard let self, let topic, topic.retry.isEnabled else { return }
            send(topic, topic.submitted, retry: true)
        }
        topic.editor.attachments.project = main.service?.project == true
        topic.editor.protectPaste = client.body.editor.protectPaste
        topic.editor.onSubmit = { [weak self, weak topic] text in
            if let topic { self?.send(topic, text) }
        }
        topic.editor.onCancel = { [weak self, weak topic] in
            guard let topic, let id = topic.session.active?.id else { return }
            self?.act(topic) { owner, item in
                if owner.permitted(item) { try await item.session.cancel(id) }
            }
        }
        topic.transcript.onEarlier = { [weak self, weak topic] in
            if let topic {
                self?.act(topic) { _, item in
                    try await item.conversation.earlier(item.session)
                    item.render()
                }
            }
        }
        topic.transcript.onLink = { [weak self] url in self?.client.body.openReadingURL(url) }
        session.onChange = { [weak topic] in topic?.render() }
        session.onError = { [weak topic] _ in topic?.inform("侧问连接中断，请重新打开。") }
        guard !topic.opening, !session.connected else { return }
        topic.sending = false
        act(topic) { owner, topic in
            guard !topic.opening, !topic.session.connected, !topic.promoted else { return }
            topic.opening = true
            defer { topic.opening = false }
            // Never claim a tool approval from an unobserved side conversation.
            try await topic.session.focus(false)
            try await topic.session.connect(root: owner.root)
            guard !owner.closed, topic.parent == owner.main.selection else { topic.session.disconnect(); return }
            try await topic.session.select(topic.id)
            topic.editor.attachments.vision = topic.session.service?.vision == true
            if let request = topic.request {
                topic.injected = try await owner.main.connection?.lookup(request: request)?.id
            }
            let pending = topic.pending
            topic.pending = nil
            if let pending, topic.editor.input.string == pending, topic.session.canSend,
               !topic.isHiddenOrHasHiddenAncestor {
                owner.send(topic, pending)
            }
            topic.render()
        }
    }

    private func persist(_ topic: AsideDetail, saveNote: Bool = false, branch: Bool = false) async throws {
        guard permitted(topic), let connection = main.connection else { throw ClientError.readOnly }
        let note = saveNote ? topic.note.stringValue : topic.savedNote
        guard note.utf16.count <= 1800 else { topic.inform("便笺过长，请缩短至 1800 字以内。"); return }
        let record = AsideRecord(id: topic.id, conversation: topic.parent, title: topic.title,
                                 note: note, branch: branch || topic.promoted)
        try await connection.saveAside(record)
        records.removeAll { $0.id == topic.id }
        records.insert(record, at: 0)
        topic.restore(record)
        if saveNote { topic.inform("便笺已保存，仅在本机可见") }
    }

    private func send(_ topic: AsideDetail, _ text: String, retry: Bool = false) {
        guard permitted(topic), !topic.promoted, topic.session.canSend, !topic.sending else { return }
        let shelf = topic.editor.attachments
        let content = retry ? PromptComposition(text: text, chips: topic.submittedChips) : shelf.composition(text)
        let items = retry ? topic.submittedItems : shelf.items
        let intent = Drafts.Pending(conversation: topic.id, text: content.text, original: text, items: items, chips: content.chips)
        guard !intent.images.isEmpty || !intent.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        guard topic.editor.attachments.vision || intent.images.isEmpty, intent.text.utf16.count <= 32768 else {
            topic.inform("请检查附件或缩短消息后再发送。")
            return
        }
        topic.sending = true
        topic.injected = nil
        topic.inform("正在发送侧问…")
        if topic.title.isEmpty { topic.title = String(content.visibleTitle.prefix(24)) }
        act(topic) { owner, item in
            defer { item.sending = false; item.render() }
            try await owner.persist(item)
            guard owner.permitted(item), item.session.selection == item.id else { throw ClientError.staleSelection }
            item.conversation.show(intent, after: item.session.snapshot.items.last?.id)
            do {
                let run = try await item.session.submit(intent.text, request: intent.request, images: intent.images,
                                                        chips: intent.chips, working: item.automaticParent == owner.main.active?.id && owner.main.active?.state == .running)
                item.conversation.received(intent, run: run)
            } catch {
                item.conversation.received(intent, run: nil)
                throw error
            }
            item.submitted = intent.text
            item.submittedItems = items.filter { $0.image != nil }
            item.submittedChips = intent.chips
            if !retry && item.editor.input.string == text {
                item.editor.replace("")
                item.editor.attachments.items = []
            }
            item.inform("")
        }
    }

    private func inject(_ topic: AsideDetail, _ transfer: (text: String, request: String)) async throws {
        guard permitted(topic), topic.request == transfer.request, topic.session.active?.state == .completed,
              topic.injected == nil, let connection = main.connection else { return }
        let version = main.snapshot.version
        if let prior = try await connection.lookup(request: transfer.request) {
            topic.injected = prior.id
            return
        }
        guard permitted(topic), version == main.snapshot.version, topic.request == transfer.request else { return }
        let literal = PromptChip(range: NSRange(location: 0, length: transfer.text.utf16.count),
                                 label: "〔粘贴 #1〕", verbatim: true)
        if main.active?.state.inFlight == true {
            _ = try await connection.enqueue(transfer.text, conversation: topic.parent, request: transfer.request,
                                              images: [], mode: .steer, model: nil, version: version, chips: [literal])
            topic.injected = try await connection.lookup(request: transfer.request)?.id
        } else {
            let run = try await connection.submit(transfer.text, conversation: topic.parent,
                                                   request: transfer.request, version: version, chips: [literal])
            topic.injected = run.id
        }
        topic.inform("已发送至主会话")
    }

    private func promote(_ topic: AsideDetail) async throws {
        guard permitted(topic), topic.session.active?.state.inFlight != true else { return }
        if !topic.promoted { try await persist(topic, branch: true) }
        guard permitted(topic) else { return }
        topic.session.disconnect()
        panel.close()
        try await main.select(topic.id)
        client.remember()
    }
}
