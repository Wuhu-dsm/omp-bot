import Foundation

public struct ModelCenter: Decodable, Sendable, Equatable {
    public struct Owner: Codable, Sendable, Equatable {
        public enum Kind: String, Codable, Sendable { case role, provider, model }
        public let type: Kind
        public let id: String

        public init(_ type: Kind, _ id: String) {
            self.type = type
            self.id = id
        }
    }

    public struct Target: Codable, Sendable, Equatable {
        public let model: String
        public let effort: String?

        public init(_ model: String, effort: String? = nil) {
            self.model = model
            self.effort = effort
        }
    }

    public struct Chain: Decodable, Sendable, Equatable {
        public let owner: Owner
        public let targets: [Target]
    }

    public struct Role: Decodable, Sendable, Identifiable, Equatable {
        public enum Section: String, Decodable, Sendable { case chat, kind }
        public let id: String
        public let section: Section
        public let automatic: Bool
        public let custom: Bool?
        public let selector, effort: String?
        public let cycle: Int?
        public let quick: Target?
    }
    public struct Preset: Decodable, Sendable, Identifiable, Equatable {
        public let id: String
        public let available: Bool
        public let effort: String?
        public let roles: [Role]
    }

    public struct Point: Decodable, Sendable, Identifiable, Equatable {
        public let selector: String
        public let price, intelligence: Double
        public let routes: [String]
        public var id: String { selector }
    }
    public struct Cost: Decodable, Sendable, Equatable {
        public let input, output: Double
        public let cacheRead, cacheWrite: Double?
    }
    public struct Item: Decodable, Sendable, Identifiable, Equatable {
        public let id, title, provider, selector, kind: String
        public let providerTitle, providerPattern: String?
        public let accepted: [String]?
        public let vision, tools: Bool?
        public let levels: [String]
        public let clamped: [String: String]?
        public let defaultLevel, tier: String?
        public let fallbacks: [Target]?
        public let allowedFallbacks: [String]?
        public let context: Int
        public let maximum, compact: Int?
        public let input: [String]?
        public let speed, intelligence: Double?
        public let cost: Cost?
    }
    public let chains: [Chain]
    public let fallbackEnabled: Bool?
    public let revision: String
    public let writable: Bool
    public let recent: Int
    public let kinds, presets, deletable: [String]
    public let active, modified: String?
    public let detail: Preset?
    public let match: Target?
    public let currentRole: String?
    public let roles: [Role]
    public let points: [Point]
    public let items: [Item]
}

public enum ModelScope: String, Encodable, Sendable { case session, desktop }
public enum ModelDirection: String, Encodable, Sendable { case forward, backward }

public enum ModelChange: Encodable, Sendable, Equatable {
    case assign(String, model: String? = nil, effort: String? = nil)
    case order([String])
    case fallback(ModelCenter.Owner, targets: [ModelCenter.Target])
    case policy(Bool)
    case save(String, overwrite: Bool = false)
    case delete(String)
    case use(String?)

    private enum Key: CodingKey { case action, role, roles, model, effort, owner, targets, enabled, preset, overwrite }

    public func encode(to encoder: Encoder) throws {
        var fields = encoder.container(keyedBy: Key.self)
        switch self {
        case let .assign(role, model, effort):
            try fields.encode("assign", forKey: .action)
            try fields.encode(role, forKey: .role)
            try fields.encodeIfPresent(model, forKey: .model)
            try fields.encodeIfPresent(effort, forKey: .effort)
        case let .order(roles):
            try fields.encode("order", forKey: .action)
            try fields.encode(roles, forKey: .roles)
        case let .fallback(owner, targets):
            try fields.encode("fallback", forKey: .action)
            try fields.encode(owner, forKey: .owner)
            try fields.encode(targets, forKey: .targets)
        case let .policy(enabled):
            try fields.encode("policy", forKey: .action)
            try fields.encode(enabled, forKey: .enabled)
        case let .save(preset, overwrite):
            try fields.encode("save", forKey: .action)
            if overwrite { try fields.encode(true, forKey: .overwrite) }
            try fields.encode(preset, forKey: .preset)
        case let .delete(preset):
            try fields.encode("delete", forKey: .action)
            try fields.encode(preset, forKey: .preset)
        case let .use(preset):
            try fields.encode("use", forKey: .action)
            try fields.encodeIfPresent(preset, forKey: .preset)
        }
    }
}

// Decode inside Connection.call so a malformed public frame also closes the link.
private struct BrowserResult: Decodable {
    let page: ModelCenter

    init(from decoder: Decoder) throws {
        try only(decoder, ["revision", "writable", "chains", "fallbackEnabled", "roles", "currentRole", "recent", "kinds", "presets", "deletable", "active", "modified", "detail", "match", "points", "items"])
        let fields = try decoder.container(keyedBy: WireKey.self)
        func rows(_ key: String, _ allowed: Set<String>, _ nested: (Decoder) throws -> Void = { _ in }) throws {
            var array = try fields.nestedUnkeyedContainer(forKey: WireKey(stringValue: key)!)
            while !array.isAtEnd {
                let entry = try array.superDecoder()
                try only(entry, allowed)
                try nested(entry)
            }
        }
        func checkTargets(_ field: String, in object: KeyedDecodingContainer<WireKey>) throws {
            var values = try object.nestedUnkeyedContainer(forKey: WireKey(stringValue: field)!)
            while !values.isAtEnd {
                try only(values.superDecoder(), ["model", "effort"])
            }
        }
        try rows("chains", ["owner", "targets"]) { entry in
            let chain = try entry.container(keyedBy: WireKey.self)
            try only(chain.superDecoder(forKey: WireKey(stringValue: "owner")!), ["type", "id"])
            try checkTargets("targets", in: chain)
        }
        let roleKeys: Set<String> = ["id", "section", "automatic", "custom", "selector", "effort", "cycle"]
        try rows("roles", roleKeys.union(["quick"])) { entry in
            let role = try entry.container(keyedBy: WireKey.self)
            let quick = WireKey(stringValue: "quick")!
            if role.contains(quick) { try only(role.superDecoder(forKey: quick), ["model", "effort"]) }
        }
        let match = WireKey(stringValue: "match")!
        if fields.contains(match) { try only(fields.superDecoder(forKey: match), ["model", "effort"]) }
        let detail = WireKey(stringValue: "detail")!
        if fields.contains(detail) {
            let preset = try fields.superDecoder(forKey: detail)
            try only(preset, ["id", "available", "effort", "roles"])
            let values = try preset.container(keyedBy: WireKey.self)
            var roles = try values.nestedUnkeyedContainer(forKey: WireKey(stringValue: "roles")!)
            while !roles.isAtEnd { try only(roles.superDecoder(), roleKeys) }
        }
        try rows("points", ["selector", "price", "intelligence", "routes"])
        try rows("items", ["id", "title", "provider", "providerTitle", "providerPattern", "accepted", "selector", "kind", "input", "vision", "tools", "context",
                           "levels", "clamped", "defaultLevel", "tier", "maximum", "compact", "speed", "intelligence", "cost", "fallbacks", "allowedFallbacks"]) { entry in
            let item = try entry.container(keyedBy: WireKey.self)
            if item.contains(WireKey(stringValue: "fallbacks")!) {
                try checkTargets("fallbacks", in: item)
            }
            let cost = WireKey(stringValue: "cost")!
            if item.contains(cost) {
                try only(item.superDecoder(forKey: cost), ["input", "output", "cacheRead", "cacheWrite"])
            }
        }
        page = try ModelCenter(from: decoder)
        guard page.revision.wholeMatch(of: /[0-9a-f]{64}/) != nil, (0...page.items.count).contains(page.recent),
              page.chains.count <= 128, page.chains.allSatisfy({ !$0.owner.id.isEmpty && $0.targets.count <= 32 }),
              page.roles.count <= 256, page.points.count <= 64, page.items.count <= 64,
              page.kinds.count <= 32, page.presets.count <= 128,
              Set(page.deletable).isSubset(of: Set(page.presets)), page.deletable.count <= page.presets.count,
              Set(page.roles.map(\.id)).count == page.roles.count,
              Set(page.items.map(\.selector)).count == page.items.count,
              page.roles.allSatisfy({ ($0.cycle ?? 1) > 0 }),
              page.points.allSatisfy({ $0.price >= 0 && $0.intelligence >= 0 && $0.routes.count <= 64 }) else {
            throw ClientError.invalidFrame
        }
        if let preset = page.detail {
            guard preset.id.isEmpty || page.presets.contains(preset.id), preset.roles.count <= 256,
                  Set(preset.roles.map(\.id)).count == preset.roles.count,
                  preset.roles.allSatisfy({ ($0.cycle ?? 1) > 0 }) else { throw ClientError.invalidFrame }
        }
        for model in page.items {
            let amounts = [model.intelligence, model.speed, model.cost?.input, model.cost?.output,
                           model.cost?.cacheRead, model.cost?.cacheWrite]
            guard (model.fallbacks?.count ?? 0) <= 32, (model.allowedFallbacks?.count ?? 0) <= 16,
                  !model.id.isEmpty, !model.selector.isEmpty, model.context > 0, (model.maximum ?? 1) > 0,
                  (model.compact ?? 1) > 0, model.levels.count <= 32, (model.input?.count ?? 0) <= 16,
                  (1...128).contains(model.providerTitle?.count ?? 1),
                  (1...128).contains(model.providerPattern?.count ?? 1),
                  (model.accepted?.count ?? 0) <= 256,
                  model.accepted?.allSatisfy({ $0.wholeMatch(of: /[A-Za-z0-9_-]{1,96}/) != nil }) != false,
                  (model.clamped?.count ?? 0) <= 32,
                  model.clamped?.allSatisfy({ from, to in
                      from.wholeMatch(of: /[a-z][a-z_-]{0,31}/) != nil &&
                          !model.levels.contains(from) && model.levels.contains(to)
                  }) != false,
                  amounts.allSatisfy({ ($0 ?? 0) >= 0 }) else { throw ClientError.invalidFrame }
        }
    }
}

extension Connection {
    public func browseModels(_ conversation: String? = nil, provider: String? = nil, query: String? = nil,
                             role: String? = nil, kind: String? = nil, preset: String? = nil,
                             selector: String? = nil) async throws -> ModelCenter {
        guard supportsModelCenter else { throw ClientError.incompatible }
        struct Filter: Encodable { let conversation, provider, query, role, kind, preset, selector: String? }
        let filter = Filter(conversation: conversation, provider: provider, query: query, role: role, kind: kind, preset: preset, selector: selector)
        let result: BrowserResult = try await call("models.browse", filter)
        guard result.page.detail?.id == nil || result.page.detail?.id == preset else { throw ClientError.invalidFrame }
        if let target = result.page.match {
            guard selector != nil, let item = result.page.items.first(where: { $0.id == target.model }),
                  target.effort.map(item.levels.contains) != false else { throw ClientError.invalidFrame }
        }
        return result.page
    }

    public func configureModels(_ change: ModelChange, conversation: String, revision: String,
                                confirm: Bool, scope: ModelScope? = nil) async throws -> SettingsChange {
        guard supportsModelCenter else { throw ClientError.incompatible }
        struct Configuration: Encodable {
            let change: ModelChange
            let conversation, revision: String
            let confirm: Bool
            let scope: ModelScope?
        }
        let params = Configuration(change: change, conversation: conversation, revision: revision, confirm: confirm, scope: scope)
        let frame: CheckedSetting<SettingsChange> = try await call("models.configure", params)
        let result = frame.value
        guard result.applied == confirm, result.revision.wholeMatch(of: /[0-9a-f]{64}/) != nil,
              confirm || revision == result.revision else { throw ClientError.invalidFrame }
        return result
    }

    public func cycleModel(_ direction: ModelDirection, conversation: String) async throws -> ModelCatalog {
        guard supportsModelCenter else { throw ClientError.incompatible }
        return try await call("models.cycle", ["direction": direction.rawValue, "conversation": conversation])
    }
}
