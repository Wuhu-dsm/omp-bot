import Foundation

private struct Request<Params: Encodable>: Encodable {
    let jsonrpc = "2.0"
    let id: Int
    let method: String
    let params: Params
}

private struct Response<Value: Decodable>: Decodable {
    let result: Value
}

@MainActor
public final class Connection {
    public private(set) var epoch = 0
    public private(set) var connected = true
    public var onEvent: ((ClientEvent) -> Void)?
    private let link: LocalSocket
    private let desktop: Bool
    private var capabilities = Set<String>()
    public var supportsUsageDetails: Bool { supportsDashboard && capabilities.contains("usageDetails") }
    public var supportsDashboard: Bool { capabilities.contains("usageDashboard") }
    public var supportsSessionActions: Bool { capabilities.contains("sessionActions") }
    public var supportsNamedSecrets: Bool { capabilities.contains("namedSecrets") }
    public var supportsPreferences: Bool { capabilities.contains("preferences") }
    public var supportsProviders: Bool { capabilities.contains("providers") }
    public var supportsProviderInput: Bool { supportsDeviceAuthorization && capabilities.contains("providerInput") }
    public var supportsDeviceAuthorization: Bool { supportsProviders && capabilities.contains("deviceAuthorization") }
    public var supportsModelCenter: Bool { supportsModels && capabilities.contains("modelCenter") }
    public var supportsModels: Bool { capabilities.contains("models") }
    public var supportsQueue: Bool { capabilities.contains("queue") }
    public var supportsTools: Bool { capabilities.contains("tools") }
    public var supportsEditor: Bool { capabilities.contains("editor") }
    private(set) var stopping: ServiceInfo?
    private var serial = 0
    private var pending: [Int: (Result<Data, ClientError>) -> Void] = [:]

    private init(_ link: LocalSocket, desktop: Bool) {
        self.link = link
        self.desktop = desktop
        link.read { [weak self] frame in self?.receive(frame) }
    }

    deinit { link.stop() }

    public static func open(root: URL, desktop: Bool = true) async throws -> Connection {
        struct Hello: Encodable {
            let version = 1
            let token: String
            let capabilities: [String]?
        }
        struct Welcome: Decodable { let version: Int; let epoch: Int; let capabilities: [String]? }
        let (link, token) = try await Task.detached { try LocalSocket.open(root: root) }.value
        let client = Connection(link, desktop: desktop)
        let params = Hello(token: token, capabilities: desktop ? [
            "desktop", "serviceStop", "editor", "queue", "usageDashboard", "usageDetails", "models", "richReply",
            "tools", "sessionActions", "preferences", "providers", "namedSecrets", "modelCenter", "deviceAuthorization", "providerInput"
        ] : nil)
        let hello: Welcome = try await client.call("hello", params)
        guard hello.version == 1, hello.epoch > 0, !desktop || hello.capabilities?.contains("desktop") == true
        else { throw ClientError.incompatible }
        client.epoch = hello.epoch
        if desktop { client.capabilities = Set(hello.capabilities ?? []) }
        if client.stopping != nil && !client.capabilities.contains("serviceStop") { throw ClientError.invalidFrame }
        return client
    }

    public func close() { fail(.disconnected) }

    private func fail(_ reason: ClientError) {
        guard connected else { return }
        connected = false
        link.stop()
        let waiting = pending.values
        pending.removeAll()
        for complete in waiting { complete(.failure(reason)) }
        onEvent?(.disconnected(reason))
        onEvent = nil
    }

    private func receive(_ frame: Result<Data, ClientError>) {
        guard connected else { return }
        do {
            let line = try frame.get()
            guard String(data: line, encoding: .utf8) != nil else { throw ClientError.invalidFrame }
            switch try JSONDecoder().decode(Incoming.self, from: line) {
            case .response(let id, let error):
                guard let complete = pending.removeValue(forKey: id) else { throw ClientError.invalidFrame }
                complete(error.map(Result.failure) ?? .success(line))
            case .event(let event):
                if case .revision = event, epoch != 0, !capabilities.contains("richReply") { throw ClientError.invalidFrame }
                if case .stopping(let info) = event {
                    guard epoch == 0 || capabilities.contains("serviceStop") else { throw ClientError.invalidFrame }
                    stopping = info
                }
                if case .tool = event, !supportsTools { throw ClientError.invalidFrame }
                onEvent?(event)
            }
        } catch {
            fail(error as? ClientError ?? .invalidFrame)
        }
    }

    private func encode(_ value: some Encodable) throws -> Data {
        var line = try JSONEncoder().encode(value)
        line.append(10)
        guard line.count <= LocalSocket.frameLimit else { throw ClientError.invalidFrame }
        return line
    }

    func call<Value: Decodable>(_ method: String, _ params: some Encodable) async throws -> Value {
        guard connected else { throw ClientError.disconnected }
        guard pending.count < 64 else { throw ClientError.busy }
        serial += 1
        let id = serial
        let line = try encode(Request(id: id, method: method, params: params))
        let deadline = Task { [weak self] in
            try await Task.sleep(for: .seconds(15))
            if self?.pending[id] != nil { self?.fail(.timeout) }
        }
        defer { deadline.cancel() }
        let bytes: Data = try await withCheckedThrowingContinuation { continuation in
            pending[id] = { continuation.resume(with: $0) }
            link.send(line) { [weak self] sent in
                if !sent { self?.fail(.disconnected) }
            }
        }
        do {
            return try JSONDecoder().decode(Response<Value>.self, from: bytes).result
        } catch {
            fail(.invalidFrame)
            throw ClientError.invalidFrame
        }
    }

    func answer(_ decision: ApprovalDecision, token: String) async throws {
        struct Reply: Encodable {
            let jsonrpc = "2.0"
            let id: String
            let result: [String: ApprovalDecision]
        }
        guard connected else { throw ClientError.disconnected }
        let line = try encode(Reply(id: token, result: ["decision": decision]))
        let sent = await withCheckedContinuation { continuation in
            link.send(line) { continuation.resume(returning: $0) }
        }
        if !sent {
            fail(.disconnected)
            throw ClientError.disconnected
        }
    }

    public func serviceInfo() async throws -> ServiceInfo {
        let info: ServiceInfo = try await call("service.info", [String: String]())
        if let stopping, !info.stopping { return stopping }
        return info
    }

    public func sessions() async throws -> [Run] {
        guard desktop else { return try await call("sessions.list", [String: String]()) }
        do { return try await sessionPages() }
        catch ClientError.service("stale_cursor") { return try await sessionPages() }
    }

    private func sessionPages() async throws -> [Run] {
        struct Page: Decodable { let items: [Run]; let revision: Int; let next: String? }
        var result = [Run]()
        var names = Set<String>()
        var seen = Set<String>()
        var params = [String: String]()
        var revision: Int?
        repeat {
            let page: Page = try await call("sessions.page", params)
            guard revision == nil || revision == page.revision else { throw ClientError.service("stale_cursor") }
            revision = page.revision
            for run in page.items {
                guard names.insert(run.conversation).inserted, run.seq <= page.revision,
                      run.seq < (result.last?.seq ?? Int.max) else { throw ClientError.invalidFrame }
                result.append(run)
            }
            guard let next = page.next else { return result }
            guard !page.items.isEmpty, seen.insert(next).inserted else { throw ClientError.invalidFrame }
            params["cursor"] = next
        } while !Task.isCancelled
        throw CancellationError()
    }

    public func snapshot(_ conversation: String) async throws -> Snapshot {
        try await call("sessions.snapshot", ["conversation": conversation])
    }

    public func run(_ id: String) async throws -> Run { try await call("runs.get", ["id": id]) }

    public func runs(_ conversation: String, before: Int? = nil) async throws -> [Run] {
        struct Params: Encodable { let conversation: String; let before: Int?; let limit = 100 }
        return try await call("runs.list", Params(conversation: conversation, before: before))
    }

    func currentRun(_ conversation: String) async throws -> Run? {
        var newest: Run?
        var before: Int?
        repeat {
            let page = try await runs(conversation, before: before)
            // Sequence is admission order. A removed follow-up or a resolved
            // steer can be newer than the next run which still needs review.
            guard page.count <= 100 else { throw ClientError.invalidFrame }
            for run in page {
                guard run.conversation == conversation, run.seq < (before ?? Int.max) else {
                    throw ClientError.invalidFrame
                }
                before = run.seq
                newest = newest ?? run
                if run.state != .queued && !run.state.isTerminal { return run }
            }
            if page.count < 100 { return newest }
        } while !Task.isCancelled
        throw CancellationError()
    }

    public func lookup(request: String) async throws -> Run? {
        try await call("runs.lookup", ["request": request])
    }

    public func submit(_ text: String, conversation: String, request: String,
                       version: String? = nil, images: [SelectedImage] = [], model: String? = nil,
                       effort: String? = nil, taskModel: String? = nil, chips: [PromptChip] = [], working: Bool = false) async throws -> Run {
        struct Params: Encodable {
            let conversation, request, text: String
            let version: String?
            let images: [String]?
            let model, effort, taskModel: String?
            let chips: [PromptChip]?
            let working: Bool?
        }
        guard taskModel == nil || supportsModelCenter else { throw ClientError.incompatible }
        let manifest = try await upload(images, conversation: conversation, request: request)
        try Task.checkCancellation()
        let params = Params(conversation: conversation, request: request, text: text, version: version,
                            images: manifest, model: model, effort: effort, taskModel: taskModel,
                            chips: chips.isEmpty ? nil : chips, working: working ? true : nil)
        return try await call("runs.submit", params)
    }

    public func cancel(_ id: String) async throws -> Run { try await call("runs.cancel", ["id": id]) }

    public func forget(_ id: String) async throws -> Bool {
        struct Receipt: Decodable { let cleared: Bool }
        let receipt: Receipt = try await call("runs.forget", ["id": id])
        return receipt.cleared
    }

    func edit(_ conversation: String?, takeover: Bool = false) async throws -> Access {
        let reply: EditResult
        if takeover, let conversation {
            struct Takeover: Encodable { let conversation: String; let takeover = true }
            reply = try await call("sessions.edit", Takeover(conversation: conversation))
        } else {
            reply = try await call("sessions.edit", ["conversation": conversation])
        }
        guard reply.conversation == conversation else { throw ClientError.invalidFrame }
        return reply.access
    }

    func focus(_ conversation: String?) async throws {
        struct Focus: Decodable { let conversation: String? }
        let reply: Focus = try await call("approvals.focus", ["conversation": conversation])
        guard reply.conversation == conversation else { throw ClientError.invalidFrame }
    }
}
