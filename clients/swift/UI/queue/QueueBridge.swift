import OmpClient

@MainActor
final class QueueBridge {
    private weak var session: DesktopSession?
    private weak var view: Outbox?
    private var query: Task<Void, Never>?
    private var uncertain = [String: String]()

    init(_ session: DesktopSession, _ view: Outbox) {
        self.session = session
        self.view = view
        view.commit = { [weak self] intent in
            guard let self else { throw ClientError.disconnected }
            return try await apply(intent)
        }
        view.reload = { [weak self] in self?.refresh() }
        session.onQueueChange = { [weak self] in self?.refresh() }
    }

    private func refresh() {
        query?.cancel()
        guard let session, let link = session.connection, link.supportsQueue, session.access == .edit,
              let name = session.selection, view?.busy == false else { return }
        query = Task { [weak self, weak session] in
            do {
                try await Task.sleep(for: .milliseconds(20))
                guard let self, let session, session.connection === link, session.selection == name else { return }
                if let request = uncertain[name] {
                    let result = try await link.lookup(request: request)
                    guard !Task.isCancelled, session.connection === link, uncertain[name] == request else { return }
                    uncertain[name] = nil
                    if result != nil { view?.body.error.present("已核对，消息先前已受理，请勿重复发送。") }
                }
                let page = try await link.queue(name)
                guard !Task.isCancelled, session.connection === link, session.selection == name,
                      session.access == .edit, view?.busy == false else { return }
                view?.show(page.items)
            } catch {
                guard !Task.isCancelled, session?.selection == name else { return }
                self?.view?.body.error.present("无法读取待发消息。请重新选择会话。")
            }
        }
    }

    private func apply(_ intent: QueueIntent) async throws -> [QueueItem] {
        let name = intent.conversation
        guard let session, let link = session.connection, link.supportsQueue,
              session.access == .edit, session.selection == name, uncertain[name] == nil else {
            throw ClientError.staleSelection
        }
        query?.cancel()
        if intent.kind == .add || intent.kind == .retry { uncertain[name] = intent.request }
        do {
            let page: QueuePage
            switch intent.kind {
            case .add:
                guard session.active?.state.inFlight == true else { throw ClientError.staleSelection }
                let version = session.snapshot.version == nil ? nil : try await link.snapshot(name).version
                guard session.connection === link, session.selection == name, session.access == .edit else {
                    throw ClientError.staleSelection
                }
                page = try await link.enqueue(intent.text, conversation: name, request: intent.request,
                                              images: intent.images, mode: intent.mode, model: intent.model, effort: intent.effort,
                                              taskModel: intent.taskModel, version: version, chips: intent.chips)
            case .advance, .remove:
                guard let id = intent.id else { throw ClientError.invalidFrame }
                page = try await link.changeQueued(id, conversation: name, advance: intent.kind == .advance)
            case .edit:
                guard let id = intent.id else { throw ClientError.invalidFrame }
                page = try await link.editQueued(id, conversation: name, request: intent.request,
                                                 text: intent.text, adding: intent.images, chips: intent.chips,
                                                 keepImages: intent.keepImages)
            case .retry:
                guard let id = intent.id, session.active?.id == id, session.active?.state == .failed else {
                    throw ClientError.staleSelection
                }
                let run = try await link.retry(id, conversation: name, request: intent.request, version: session.snapshot.version)
                guard run.conversation == name && run.id != id else { throw ClientError.invalidFrame }
                uncertain[name] = nil
                return view?.items ?? []
            }
            uncertain[name] = nil
            return page.items
        } catch {
            if link.connected && error as? ClientError != .timeout { uncertain[name] = nil }
            throw error
        }
    }
}
