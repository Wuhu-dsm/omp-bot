import Foundation

@MainActor
public final class DesktopSession {
    public var onChange: (() -> Void)?
    /// Contiguous text on a ready page. Falls back to onChange.
    public var onStream: (() -> Void)?
    public var onQueueChange: (() -> Void)?
    public var onActivityChange: (() -> Void)?
    public var onError: ((Error) -> Void)?
    public private(set) var connection: Connection?
    public private(set) var service: ServiceInfo?
    public private(set) var conversations = [Run]()
    public var displayedRuns: [Run] {
        conversations.map { latest in
            let run = displayed(latest)
            return latest.summaryState != nil && run.state.isTerminal ? latest : run
        }
    }
    private var followUps = [String: (admission: String, run: Run)]()

    private func displayed(_ latest: Run) -> Run {
        guard let item = followUps[latest.conversation], item.admission == latest.id,
              latest.state.isTerminal || (latest.state == .queued && !item.run.state.isTerminal) else { return latest }
        return item.run
    }

    public private(set) var selection: String?
    public private(set) var snapshot = Snapshot.empty {
        didSet { replies.reconcile(snapshot, for: active) }
    }
    private var liveTools = LiveTools()
    public var tools: [ToolProgress] { liveTools.items }
    public private(set) var active: Run? {
        didSet {
            if oldValue?.id != active?.id || active?.state.inFlight != true { liveTools = LiveTools() }
        }
    }
    public var streaming: String { replies[active] }
    public var streamingSummary: String? { replies.summary(active) }
    public var streamingPosition: Int { replies.position(active) }
    public private(set) var access = Access.observe
    private enum Content { case selecting, loading, ready, stale }
    private var content = Content.stale
    public var loading: Bool { content == .selecting || content == .loading }
    public var historyReady: Bool { connected && selection != nil && content == .ready }
    public private(set) var focused = true
    public private(set) var approval: Approval?
    public private(set) var review: Review?
    public var canApprove: Bool {
        guard let approval, let visibleSince, focused, access == .edit else { return false }
        return approval.canApprove(visibleSince: visibleSince, now: .now)
    }
    public var canSend: Bool {
        guard connected, content == .ready, service?.configured == true, service?.stopping == false else { return false }
        guard let name = selection else { return true }
        return access == .edit && pending[name] == nil && (active?.state.isTerminal ?? true)
    }

    private var visit = 0
    private var read = 0
    private var changes = 0
    private var selectedChanges = 0
    private var rightsChanges = 0
    private var replies = LiveReplies()
    private var pending = [String: String]()
    private var visibleSince: ContinuousClock.Instant?
    private var visibilityTimer: Task<Void, Never>?
    private var expiryTimer: Task<Void, Never>?
    private var answered: String?
    private var reviewExpiry: ContinuousClock.Instant?
    private var reviewTimer: Task<Void, Never>?
    private var unconfirmed = [String: Resolution]()

    public init() {}

    public func connect(root: URL) async throws {
        disconnect()
        let generation = visit
        let client = try await Connection.open(root: root)
        guard visit == generation else { client.close(); throw ClientError.staleSelection }
        connection = client
        client.onEvent = { [weak self, weak client] event in
            guard let self, let client, self.connection === client else { return }
            self.receive(event)
        }
        if let info = client.stopping { receive(.stopping(info)) }
        do {
            try await refreshList(client)
            for (name, request) in pending {
                let found = try await client.lookup(request: request)
                guard connection === client else { throw ClientError.disconnected }
                if pending[name] == request {
                    pending[name] = nil
                    if let found { record(found) }
                }
            }
            if let active {
                let original = try await client.run(active.id)
                if visit == generation { record(original) }
            }
            if visit == generation { try await select(selection) }
        } catch {
            if connection === client, visit == generation { disconnect() }
            throw error
        }
    }

    public func disconnect() {
        let old = connection
        connection = nil
        visit += 1
        access = .observe
        content = .stale
        followUps.removeAll()
        service = nil
        clearAuthority()
        replies = LiveReplies()
        liveTools = LiveTools()
        old?.close()
        onChange?()
    }

    private func refreshList(_ client: Connection) async throws {
        let at = changes
        let list = try await client.sessions()
        let info = try await client.serviceInfo()
        guard connection === client else { throw ClientError.disconnected }
        if changes == at { conversations = list }
        else {
            let existing = Set(conversations.map(\.conversation))
            conversations += list.filter { !existing.contains($0.conversation) }
        }
        service = info
        onChange?()
    }

    public func refreshService() async throws {
        guard let connection else { throw ClientError.disconnected }
        let info = try await connection.serviceInfo()
        guard self.connection === connection else { throw ClientError.disconnected }
        service = info
        onChange?()
    }

    public func refresh() async throws {
        guard let connection else { throw ClientError.disconnected }
        try await refreshList(connection)
        try await reload()
    }

    public func select(_ conversation: String?) async throws {
        guard let connection else { throw ClientError.disconnected }
        if selection == conversation, access == .edit,
           approval != nil || (content != .stale && active?.state.inFlight == true) { return }
        visit += 1
        let here = visit
        clearAuthority()
        if selection != conversation { snapshot = .empty }
        selection = conversation
        access = .observe
        active = conversations.first { $0.conversation == conversation }.map(displayed)
        if let active { replies.observe(active) }
        content = .selecting
        onChange?()
        do {
            let version = rightsChanges
            let rights = try await connection.edit(conversation)
            guard here == visit else { return }
            if version == rightsChanges { access = rights }
            if conversation != nil { return try await reload(syncFocus: true) }
            try await connection.focus(nil)
            guard here == visit else { return }
            content = .ready
            onChange?()
        } catch {
            guard here == visit else { return }
            content = .stale
            onChange?()
            throw error
        }
    }

    public func focus(_ focused: Bool) async throws {
        self.focused = focused
        if !focused { clearAuthority() }
        onChange?()
        guard let connection else { return }
        try await connection.focus(focused && access == .edit ? selection : nil)
    }

    public func takeover() async throws {
        guard let connection, let selection, historyReady, access == .observe, service?.stopping == false,
              active?.state != .uncertain, pending[selection] == nil, review == nil else { throw ClientError.readOnly }
        let here = visit, version = rightsChanges
        let rights = try await connection.edit(selection, takeover: true)
        guard visit == here else { return }
        if version == rightsChanges { access = rights }
        try await focus(focused)
        try await reload()
    }

    func readSelection<Value>(_ read: @MainActor (Connection, String, String?) async throws -> Value) async throws -> Value {
        guard let connection else { throw ClientError.disconnected }
        guard let selection, content == .ready else { throw ClientError.staleSelection }
        let here = visit, version = snapshot.version
        let result: Result<Value, Error>
        do { result = .success(try await read(connection, selection, version)) }
        catch { result = .failure(error) }
        guard here == visit, content == .ready, version == snapshot.version else { throw ClientError.staleSelection }
        return try result.get()
    }

    func reconcileToolReplies(_ history: HistoryPage) {
        guard historyReady, snapshot.version == history.version, active?.state.inFlight == true else { return }
        replies.reconcile(snapshot, for: active, history: history.items)
    }

    /// A queued turn may append between the snapshot and its background history read.
    public func refreshAppendedHistory() async throws {
        let latest = try await readSelection { client, name, version in
            let page = try await client.snapshot(name)
            // The bounded page can lose older rows, but its overlap must be the previous tail.
            guard page.version != nil, page.version != version, let last = snapshot.items.last,
                  let end = page.items.firstIndex(of: last),
                  page.items[...end].elementsEqual(snapshot.items.suffix(end + 1))
            else { throw ClientError.service("stale_version") }
            return page
        }
        try Task.checkCancellation()
        snapshot = latest
        onChange?()
    }

    private func reload(syncFocus: Bool = false) async throws {
        guard let connection, let selection else { return }
        read += 1
        guard syncFocus || content != .selecting else { return }
        let here = visit, at = read, before = selectedChanges
        async let pendingRun = connection.currentRun(selection)
        if syncFocus {
            try await connection.focus(focused && access == .edit ? selection : nil)
            guard visit == here else { return }
            content = .loading
            // Coalesce refreshes that arrived while focus was pending, then read the final state.
            if read != at { return try await reload() }
        }
        do {
            let current = try await pendingRun
            guard visit == here, read == at else { return }
            if selectedChanges == before {
                if let current, !current.state.isTerminal, current.state != .queued,
                   let latest = conversations.first(where: { $0.conversation == selection }), latest.seq > current.seq {
                    followUps[selection] = (latest.id, current)
                } else if followUps[selection]?.run.state == .uncertain {
                    followUps[selection] = nil
                }
                let next = current.map(displayed)
                if let next { replies.observe(next) }
                active = next
            }
            if connection.supportsTools, let run = active, run.state.inFlight {
                let toolList = try await connection.tools(selection)
                guard visit == here, read == at else { return }
                if active?.id == run.id, active?.state.inFlight == true { liveTools.reconcile(toolList, run: run) }
            }
            let latest = try await connection.snapshot(selection)
            guard visit == here, read == at else { return }
            snapshot = latest
            content = .ready
            onChange?()
        } catch {
            guard visit == here, read == at else { return }
            content = .stale
            onChange?()
            throw error
        }
    }

    private func reloadAfterEvent() {
        read += 1
        guard content != .selecting else { return }
        let here = visit, scheduled = read
        content = .loading
        Task { [weak self] in
            guard let self, self.visit == here, self.read == scheduled else { return }
            do { try await self.reload() }
            catch { if self.visit == here { self.onError?(error) } }
        }
    }

    func admit(_ name: String, request: String, perform: () async throws -> Run) async throws -> Run {
        guard let connection, selection == name, access == .edit else { throw ClientError.readOnly }
        guard canSend else { throw ClientError.busy }
        pending[name] = request
        onChange?()
        do {
            let accepted = try await perform()
            pending[name] = nil
            if self.connection === connection, !conversations.contains(where: { $0.id == accepted.id }) {
                record(accepted)
            }
            onChange?()
            return accepted
        } catch {
            if connection.connected { pending[name] = nil }
            onChange?()
            throw error
        }
    }

    private func record(_ run: Run) {
        let starting = historyReady && active?.state == .preparing && active?.id == run.id
        replies.observe(run, selected: run.conversation == selection, before: starting ? snapshot : nil)
        changes += 1
        let name = run.conversation
        let latest = conversations.first { $0.conversation == name }
        if let latest, latest.seq > run.seq {
            // Keep admission order, while tracking the follow-up dispatched after a newer steer.
            guard connection?.supportsQueue == true, run.state != .queued else {
                if active?.id == run.id { reloadAfterEvent() }
                return
            }
            if !run.state.isTerminal || followUps[name]?.run.id == run.id {
                if run.state == .uncertain, displayed(latest).state == .uncertain,
                   displayed(latest).seq > run.seq { return }
                followUps[name] = !run.state.isTerminal || latest.state.isTerminal ? (latest.id, run) : nil
            } else if active?.id != run.id { return }
        } else {
            if latest?.id != run.id || (run.state.inFlight && run.state != .queued) { followUps[name] = nil }
            conversations.removeAll { $0.conversation == run.conversation }
            let position = conversations.firstIndex { $0.seq < run.seq } ?? conversations.endIndex
            conversations.insert(run, at: position)
        }
        guard run.conversation == selection else { return }
        if let active, !active.state.isTerminal, active.id != run.id {
            if run.state == .queued { return }
            if active.state != .queued && run.state.isTerminal {
                reloadAfterEvent()
                return
            }
        }
        selectedChanges += 1
        active = run
        if !run.state.inFlight {
            clearAuthority()
            reloadAfterEvent()
        }
    }

    private func receive(_ event: ClientEvent) {
        switch event {
        case .changed(var run):
            if let summary = run.sessionSummary {
                if summary.id == run.id { run.summaryState = summary.state }
                else if let index = conversations.firstIndex(where: { $0.id == summary.id }) {
                    conversations[index].summaryState = summary.state
                }
            }
            record(run)
            if run.conversation == selection && connection?.supportsQueue == true { onQueueChange?() }
            if run.state == .preparing || !run.state.inFlight { onActivityChange?() }
        case .tool(let event):
            guard event.conversation == selection, liveTools.merge(event, run: active) else { return }
        case .revision(let id, let number, let text, _), .delta(let id, let number, let text):
            let revision: ReplyRevision? = if case .revision(_, _, _, let kind) = event { kind } else { nil }
            let update = replies.append(text, to: id, number: number, revision: revision)
            guard active?.id == id, update != .ignored else { return }
            if update == .appended, historyReady, let onStream {
                onStream()
                return
            }
            if update == .interrupted { reloadAfterEvent() }
        case .stopping(let info):
            service = info
        case .access(let name, let rights):
            guard name == selection else { return }
            rightsChanges += 1
            access = rights
            if rights != .edit { clearAuthority() }
        case .approval(let prompt):
            guard focused, access == .edit, selection == prompt.conversation, !prompt.expired else { return }
            setApproval(prompt)
        case .closed(_, let token):
            if approval?.token == token { setApproval(nil) }
            if answered == token { answered = nil }
        case .rejected(let token):
            guard token == approval?.token || token == answered else { return }
            setApproval(nil)
            answered = nil
            onError?(ClientError.service("approval_rejected"))
        case .disconnected(let error):
            disconnect()
            onError?(error)
            return
        }
        onChange?()
    }

    private func clearAuthority() {
        setApproval(nil)
        answered = nil
        clearReview()
    }

    private func clearReview() {
        reviewTimer?.cancel()
        reviewTimer = nil
        review = nil
        reviewExpiry = nil
    }

    private func setApproval(_ prompt: Approval?) {
        approvalVisible(nil)
        expiryTimer?.cancel()
        approval = prompt
        guard let prompt else { return }
        let remaining = max(0, prompt.expires - Int64(Date().timeIntervalSince1970 * 1000))
        expiryTimer = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(remaining))
            guard !Task.isCancelled, self?.approval?.token == prompt.token else { return }
            self?.setApproval(nil)
            self?.onChange?()
        }
    }

    public func approvalVisible(_ token: String?) {
        guard let token, token == approval?.token, focused, access == .edit else {
            visibleSince = nil
            visibilityTimer?.cancel()
            return
        }
        guard visibleSince == nil else { return }
        let start = ContinuousClock.now
        visibleSince = start
        visibilityTimer = Task { [weak self] in
            try? await Task.sleep(until: start.advanced(by: .milliseconds(500)), clock: .continuous)
            guard !Task.isCancelled, self?.approval?.token == token else { return }
            self?.onChange?()
        }
    }

    public func answer(_ decision: ApprovalDecision, token: String) async throws {
        guard let connection, let approval, approval.token == token, !approval.expired,
              approval.conversation == selection, focused, access == .edit else { throw ClientError.expired }
        guard decision != .session || approval.session else { throw ClientError.approvalGuard }
        guard decision == .deny || canApprove else { throw ClientError.approvalGuard }
        answered = token
        setApproval(nil)
        onChange?()
        try await connection.answer(decision, token: token)
    }

    public func inspect(_ id: String) async throws {
        guard let connection, focused, access == .edit, active?.id == id, active?.state == .uncertain
        else { throw ClientError.staleSelection }
        let here = visit
        let start = ContinuousClock.now
        clearReview()
        let ticket: Review = try await connection.call("runs.review", ["id": id])
        guard visit == here, focused, access == .edit, ticket.conversation == selection,
              ticket.id == id, active?.state == .uncertain else { throw ClientError.staleSelection }
        let expiry = start.advanced(by: .milliseconds(ticket.validForMs))
        guard expiry > .now else { throw ClientError.expired }
        reviewTimer?.cancel()
        review = ticket
        reviewExpiry = expiry
        reviewTimer = Task { [weak self, token = ticket.token] in
            try? await Task.sleep(until: expiry, clock: .continuous)
            guard !Task.isCancelled, let self, review?.token == token else { return }
            clearReview()
            onChange?()
        }
        onChange?()
    }

    private struct Resolution: Encodable {
        let id: String
        let token: String
        let request: String
        let action: ReviewAction
        let acceptReplayRisk: Bool
    }

    public func resolve(_ action: ReviewAction, acceptReplayRisk: Bool = false) async throws {
        guard let review, let expiry = reviewExpiry, .now < expiry,
              review.id == active?.id, review.conversation == selection else { throw ClientError.expired }
        if action == .retry, !acceptReplayRisk || !review.canRetry || review.hasCompletionEvidence {
            throw ClientError.acknowledgementRequired
        }
        unconfirmed[review.conversation] = Resolution(id: review.id, token: review.token,
            request: UUID().uuidString, action: action, acceptReplayRisk: action == .retry && acceptReplayRisk)
        clearReview()
        onChange?()
        try await repeatResolution()
    }

    public func repeatResolution() async throws {
        struct Receipt: Decodable { let id: String; let request: String; let action: ReviewAction; let duplicate: Bool }
        guard let connection, focused, access == .edit, let selection, let command = unconfirmed[selection]
        else { throw ClientError.staleSelection }
        let here = visit
        let receipt: Receipt = try await connection.call("runs.resolve", command)
        guard receipt.id == command.id, receipt.request == command.request, receipt.action == command.action
        else { throw ClientError.invalidFrame }
        if unconfirmed[selection]?.request == receipt.request { unconfirmed[selection] = nil }
        if visit == here { try await reload() }
    }
}
