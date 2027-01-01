import Foundation

public enum ClientError: Error, Equatable, Sendable {
    case unsafeProfile, disconnected, timeout, invalidFrame, incompatible, busy
    case staleSelection, readOnly, approvalGuard, expired, acknowledgementRequired
    case service(String)
}

public enum RunState: String, Codable, Sendable {
    case queued, preparing, running, waiting, cancelling, completed, failed, cancelled, uncertain, resolved

    public var inFlight: Bool {
        switch self {
        case .queued, .preparing, .running, .waiting, .cancelling: true
        case .completed, .failed, .cancelled, .uncertain, .resolved: false
        }
    }
    public var isTerminal: Bool { !inFlight && self != .uncertain }
}

struct RunSummary: Decodable, Equatable, Sendable {
    let id: String
    let state: RunState
}

public struct Run: Decodable, Equatable, Sendable {
    public let id: String
    public let conversation: String
    public let seq: Int
    public let state: RunState
    public internal(set) var summaryState: RunState?
    let sessionSummary: RunSummary?
    public let reason: String?
    public let duplicate: Bool?
    public let model, effort: String?
}

public enum BlockCategory: String, Codable, Sendable, CaseIterable {
    case markdownText = "MarkdownText"
    case thinking = "Thinking"
    case fileRead = "FileRead"
    case fileEdit = "FileEdit"
    case shellExec = "ShellExec"
    case webAndSearch = "WebAndSearch"
    case agentAndPlan = "AgentAndPlan"
    case memoryAndMeta = "MemoryAndMeta"
}

public struct Message: Decodable, Equatable, Sendable {
    public let id: String
    public let role: String
    public let text: String
    public let truncated: Bool?
    public let thinking: String?
    public let chips: [PromptChip]?
}

public struct PromptReference: Codable, Hashable, Sendable {
    public let kind, title: String
    public let generation: String?

    public init(kind: String, title: String, generation: String? = nil) {
        self.kind = kind
        self.title = title
        self.generation = generation
    }
}

public struct PromptChip: Codable, Equatable, Sendable {
    public let offset, length: Int
    public let label: String
    public let imageIndex: Int?
    public let imageKey: UUID?
    public let verbatim: Bool?
    public let reference: PromptReference?
    public var range: NSRange { NSRange(location: offset, length: length) }
    public var attachmentNumber: Int? {
        guard let hash = label.lastIndex(of: "#"), label.hasSuffix("〕") else { return nil }
        return Int(label[label.index(after: hash)..<label.index(before: label.endIndex)])
    }

    public init(range: NSRange, label: String, imageIndex: Int? = nil, imageKey: UUID? = nil,
                verbatim: Bool? = nil, reference: PromptReference? = nil) {
        offset = range.location
        length = range.length
        self.label = label
        self.imageIndex = imageIndex
        self.imageKey = imageKey
        self.verbatim = verbatim
        self.reference = reference
    }
}

public struct UsageReport: Decodable, Equatable, Sendable {
    public let account: String?
    public let model: String
    public let capacity, used: Int
    public let threshold: Int?
    public let categories: [Int]
    public struct Context: Decodable, Equatable, Sendable {
        public let tokens: [Int]
        public let free, reserve: Int
    }
    public let context: Context?
    public let input, output, cacheRead, cacheWrite, total, missing: Int
    public let cost: Double

    public var cacheRate: Double? {
        let prompt = Double(input) + Double(cacheRead) + Double(cacheWrite)
        return prompt > 0 ? Double(cacheRead) / prompt : nil
    }
}

public struct Snapshot: Decodable, Equatable, Sendable {
    public let usage: UsageReport?
    public let items: [Message]
    public let version: String?
    public let hasEarlier: Bool?
    public struct Side: Decodable, Equatable, Sendable {
        public let answer, mode: String
        public let branch: Bool
        public let text: String?
    }
    public let side: Side?
    public static let empty = Snapshot(usage: nil, items: [], version: nil, hasEarlier: nil, side: nil)
}

public struct ServiceInfo: Decodable, Sendable {
    public let configured: Bool
    public let running: Bool
    public let stopping: Bool
    public let active: Int
    public let model: String?
    public let vision: Bool?
    public let workspace: String?
    public let memoryMiB: Int?
}

public enum Access: String, Decodable, Sendable { case edit, observe, locked }

public struct ApprovalDecision: RawRepresentable, Codable, Equatable, Sendable {
    // Preserve the wire choice issued by the server when encoding an answer.
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }

    public static let once = Self(rawValue: "once")
    public static let deny = Self(rawValue: "deny")
    public static let session = Self(rawValue: "session")
}

public enum ReviewAction: String, Codable, Sendable { case confirm, abandon, retry }

public struct Approval: Sendable {
    public struct Grant: Decodable, Equatable, Sendable {
        public let label: String
        public let decision: ApprovalDecision
        public let alwaysLabel: String
        public let alwaysDecision: ApprovalDecision
    }

    public let token: String
    public let id: String
    public let conversation: String
    public let description: String
    public let expires: Int64
    public let toolCallId: String?
    public let session: Bool
    public let grants: [Grant]

    public var expired: Bool { Date().timeIntervalSince1970 * 1_000 >= Double(expires) }

    public func canApprove(visibleSince: ContinuousClock.Instant, now: ContinuousClock.Instant) -> Bool {
        !expired && Self.guardElapsed(visibleSince: visibleSince, now: now)
    }

    public static func guardElapsed(visibleSince: ContinuousClock.Instant, now: ContinuousClock.Instant) -> Bool {
        visibleSince.duration(to: now) >= .milliseconds(500)
    }
}

public struct Review: Decodable, Sendable {
    public let id: String
    public let conversation: String
    public let reason: String?
    public let kind: String
    public let input: String?
    public let target: String?
    public let recentIds: [String]
    public let priorDecisionCount: Int
    public let priorDecisions: [Decision]
    public let retryCount: Int
    public let hasCompletionEvidence: Bool
    public let canRetry: Bool
    public let replayMayRepeatEffects: Bool
    let token: String
    let validForMs: Int

    public struct Decision: Decodable, Sendable {
        public let decision: ApprovalDecision
        public let decided: Int64
        public let currentAttempt: Bool
    }
}

public enum ReplyRevision: Sendable { case summary, replace(bytes: Int) }

public enum ClientEvent: Sendable {
    case changed(Run)
    case delta(id: String, sequence: Int, text: String)
    case revision(id: String, sequence: Int, text: String, kind: ReplyRevision)
    case access(conversation: String, access: Access)
    case stopping(ServiceInfo)
    case tool(ToolProgress)
    case approval(Approval)
    case closed(id: String, token: String)
    case rejected(token: String)
    case disconnected(ClientError)
}

struct EditResult: Decodable {
    let conversation: String?
    let access: Access
}

enum Incoming: Decodable {
    case response(Int, ClientError?)
    case event(ClientEvent)

    enum Key: CodingKey { case jsonrpc, id, method, result, error, params }

    init(from decoder: Decoder) throws {
        let row = try decoder.container(keyedBy: Key.self)
        guard try row.decode(String.self, forKey: .jsonrpc) == "2.0" else { throw ClientError.invalidFrame }
        if !row.contains(.method) {
            guard row.contains(.result) != row.contains(.error) else { throw ClientError.invalidFrame }
            let id = try row.decode(Int.self, forKey: .id)
            if row.contains(.error) {
                struct Failure: Decodable { let code: Int; let message: String }
                let failure = try row.decode(Failure.self, forKey: .error)
                self = .response(id, .service(failure.message))
            } else {
                self = .response(id, nil)
            }
            return
        }
        let method = try row.decode(String.self, forKey: .method)
        guard !row.contains(.result), !row.contains(.error), row.contains(.id) == (method == "approval.request")
        else { throw ClientError.invalidFrame }
        switch method {
        case "run.changed":
            self = .event(.changed(try row.decode(Run.self, forKey: .params)))
        case "tool.changed":
            self = .event(.tool(try row.decode(ToolProgress.self, forKey: .params)))
        case "message.delta":
            struct Delta: Decodable { let id: String; let seq: Int; let text: String; let kind: String?; let replaceBytes: Int? }
            let p = try row.decode(Delta.self, forKey: .params)
            switch (p.kind, p.replaceBytes) {
            case (nil, nil):
                self = .event(.delta(id: p.id, sequence: p.seq, text: p.text))
            case ("summary", nil):
                self = .event(.revision(id: p.id, sequence: p.seq, text: p.text, kind: .summary))
            case ("replace", let bytes?) where bytes >= 0:
                self = .event(.revision(id: p.id, sequence: p.seq, text: p.text, kind: .replace(bytes: bytes)))
            default: throw ClientError.invalidFrame
            }
        case "service.stopping":
            let info = try row.decode(ServiceInfo.self, forKey: .params)
            guard info.stopping, info.active >= 0 else { throw ClientError.invalidFrame }
            self = .event(.stopping(info))
        case "sessions.access":
            let p = try row.decode(EditResult.self, forKey: .params)
            guard let name = p.conversation else { throw ClientError.invalidFrame }
            self = .event(.access(conversation: name, access: p.access))
        case "approval.request":
            struct Prompt: Decodable {
                let id, conversation, description: String
                let expires: Int64
                let toolCallId: String?
                let session: Bool?
                let grants: [Approval.Grant]?
            }
            let token = try row.decode(String.self, forKey: .id)
            guard UUID(uuidString: token) != nil else { throw ClientError.invalidFrame }
            let p = try row.decode(Prompt.self, forKey: .params)
            self = .event(.approval(Approval(token: token, id: p.id, conversation: p.conversation,
                                             description: p.description, expires: p.expires,
                                             toolCallId: p.toolCallId, session: p.session == true && p.toolCallId != nil,
                                             grants: p.grants ?? [])))
        case "approval.closed":
            struct Closed: Decodable { let id: String; let token: String }
            let p = try row.decode(Closed.self, forKey: .params)
            self = .event(.closed(id: p.id, token: p.token))
        case "approval.rejected":
            struct Rejection: Decodable { let token: String }
            self = .event(.rejected(token: try row.decode(Rejection.self, forKey: .params).token))
        default:
            throw ClientError.invalidFrame
        }
    }
}
