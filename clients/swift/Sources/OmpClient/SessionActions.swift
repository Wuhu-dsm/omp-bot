import Foundation

public enum SessionAction: String, Encodable, Sendable {
    case fresh, clear, reload, shake, compact, handoff
    case extendedContext = "extended-context"
}

extension Connection {
    public func checkout(conversation: String, target: String, version: String,
                         request: String, summarize: Bool = false) async throws -> Run {
        guard !summarize || supportsSessionActions else { throw ClientError.incompatible }
        struct Checkout: Encodable {
            let conversation, request, target, version: String
            let summarize: Bool?
        }
        return try await call("sessions.checkout", Checkout(conversation: conversation, request: request,
                              target: target, version: version, summarize: summarize ? true : nil))
    }

    func manage(_ action: SessionAction, argument: String, conversation: String,
                version: String, request: String) async throws -> Run {
        guard supportsSessionActions, argument.utf16.count <= 4096 else { throw ClientError.incompatible }
        struct Parameters: Encodable {
            let conversation, request, version, argument: String
            let operation: SessionAction
        }
        return try await call("sessions.manage", Parameters(conversation: conversation, request: request,
                              version: version, argument: argument, operation: action))
    }
}

extension DesktopSession {
    public var connected: Bool { connection?.connected == true }
    public var connectedEpoch: Int? { connection?.epoch }

    @discardableResult
    public func stopService() async throws -> Int {
        guard let connection else { throw ClientError.disconnected }
        struct Receipt: Decodable { let stopping: Bool; let active: Int }
        let reply: Receipt = try await connection.call("service.stop", [String: String]())
        guard reply.stopping else { throw ClientError.invalidFrame }
        return reply.active
    }

    @discardableResult
    public func submit(_ text: String, request: String = UUID().uuidString,
                       images: [SelectedImage] = [], model: String? = nil, effort: String? = nil,
                       taskModel: String? = nil, chips: [PromptChip] = [], working: Bool = false) async throws -> Run {
        guard !text.isEmpty || !images.isEmpty, text.utf16.count <= 32768 else { throw ClientError.invalidFrame }
        guard let connection else { throw ClientError.disconnected }
        if selection == nil {
            let fresh = UUID().uuidString
            try await select(fresh)
            guard selection == fresh else { throw ClientError.staleSelection }
        }
        guard let name = selection else { throw ClientError.readOnly }
        let version = snapshot.version
        return try await admit(name, request: request) {
            try await connection.submit(text, conversation: name, request: request, version: version,
                                        images: images, model: model, effort: effort, taskModel: taskModel,
                                        chips: chips, working: working)
        }
    }

    public func cancel(_ id: String) async throws {
        guard let connection, access == .edit, active?.id == id, active?.state.inFlight == true
        else { throw ClientError.staleSelection }
        _ = try await connection.cancel(id)
    }

    @discardableResult
    public func manage(_ operation: SessionAction, argument: String, request: String = UUID().uuidString) async throws -> Run {
        guard let name = selection, let version = snapshot.version, service?.workspace != nil,
              let connection else { throw ClientError.staleSelection }
        return try await admit(name, request: request) {
            try await connection.manage(operation, argument: argument, conversation: name,
                                         version: version, request: request)
        }
    }

    @discardableResult
    public func checkout(_ entry: Entry, summarize: Bool = false, request: String = UUID().uuidString) async throws -> Run {
        guard let connection, entry.canSelect, entry.version == snapshot.version, entry.conversation == selection,
              service?.workspace != nil else { throw ClientError.staleSelection }
        return try await admit(entry.conversation, request: request) {
            try await connection.checkout(conversation: entry.conversation, target: entry.id,
                                          version: entry.version, request: request, summarize: summarize)
        }
    }
}
