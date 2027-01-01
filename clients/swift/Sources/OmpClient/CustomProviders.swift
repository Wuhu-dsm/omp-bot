import Foundation

public struct CustomProviderModel: Codable, Equatable, Sendable {
    public let id: String
    public let name: String?

    public init(id: String, name: String? = nil) {
        self.id = id
        self.name = name
    }

    private enum Key: String, CodingKey { case id, name }

    public init(from decoder: Decoder) throws {
        try only(decoder, ["id", "name"])
        let row = try decoder.container(keyedBy: Key.self)
        self.init(id: try row.decode(String.self, forKey: .id), name: try row.decodeIfPresent(String.self, forKey: .name))
        guard !id.isEmpty, id.utf16.count <= 128, name.map({ !$0.isEmpty && $0.utf16.count <= 128 }) != false
        else { throw ClientError.invalidFrame }
    }
}

public struct CustomProviderDirectory: Decodable, Equatable, Sendable {
    public struct Provider: Decodable, Equatable, Sendable, Identifiable {
        public let id: String
        public let baseUrl, api: String?
        public let hasKey, anonymous: Bool
        public let models: [CustomProviderModel]

        private enum Key: String, CodingKey, CaseIterable { case id, baseUrl, api, hasKey, anonymous, models }

        public init(from decoder: Decoder) throws {
            try only(decoder, Set(Key.allCases.map(\.rawValue)))
            let row = try decoder.container(keyedBy: Key.self)
            id = try providerHandle(row.decode(String.self, forKey: .id))
            baseUrl = try row.decodeIfPresent(String.self, forKey: .baseUrl)
            api = try row.decodeIfPresent(String.self, forKey: .api)
            hasKey = try row.decode(Bool.self, forKey: .hasKey)
            anonymous = try row.decode(Bool.self, forKey: .anonymous)
            models = try row.decode([CustomProviderModel].self, forKey: .models)
        }
    }

    public let revision: String
    public let writable: Bool
    public let apis: [String]
    public let items: [Provider]

    private enum Key: String, CodingKey, CaseIterable { case revision, writable, apis, items }

    public init(from decoder: Decoder) throws {
        try only(decoder, Set(Key.allCases.map(\.rawValue)))
        let row = try decoder.container(keyedBy: Key.self)
        revision = try row.decode(String.self, forKey: .revision)
        writable = try row.decode(Bool.self, forKey: .writable)
        apis = try row.decode([String].self, forKey: .apis)
        items = try row.decode([Provider].self, forKey: .items)
        guard revision.wholeMatch(of: /[0-9a-f]{64}/) != nil,
              Set(items.map(\.id)).count == items.count else { throw ClientError.invalidFrame }
    }
}

public enum CustomProviderChange: Encodable, Sendable {
    public enum Credential: Sendable {
        case keep, replace(String), anonymous
    }

    case save(id: String, adding: Bool, address: String, api: String?, credential: Credential, models: [CustomProviderModel])
    case delete(String)

    private enum Key: String, CodingKey { case action, id, baseUrl, api, apiKey, models }

    public func encode(to encoder: Encoder) throws {
        var row = encoder.container(keyedBy: Key.self)
        switch self {
        case .delete(let id):
            try row.encode("delete", forKey: .action)
            try row.encode(providerHandle(id), forKey: .id)
        case .save(let id, let adding, let address, let api, let credential, let models):
            try row.encode(adding ? "add" : "edit", forKey: .action)
            try row.encode(providerHandle(id), forKey: .id)
            try row.encode(address, forKey: .baseUrl)
            try row.encodeIfPresent(api, forKey: .api)
            try row.encode(models, forKey: .models)
            switch credential {
            case .keep: break
            case .replace(let value): try row.encode(value, forKey: .apiKey)
            case .anonymous: try row.encodeNil(forKey: .apiKey)
            }
        }
    }
}

extension Connection {
    public func customProviders() async throws -> CustomProviderDirectory {
        guard supportsDeviceAuthorization else { throw ClientError.incompatible }
        return try await call("providers.custom", [String: String]())
    }

    public func configureCustomProvider(_ change: CustomProviderChange, revision: String,
                                        conversation: String) async throws -> CustomProviderDirectory {
        guard supportsDeviceAuthorization else { throw ClientError.incompatible }
        try providerConversation(conversation)
        struct Request: Encodable {
            let conversation: String
            let revision: String
            let change: CustomProviderChange
        }
        return try await call("providers.configureCustom", Request(conversation: conversation, revision: revision, change: change))
    }
}
