import Foundation

// Public handles are aliases, never a credential ID, token, URL or file path.
func providerHandle(_ text: String) throws -> String {
    guard text.wholeMatch(of: /[a-z0-9][a-z0-9._-]{0,63}/) != nil else { throw ClientError.invalidFrame }
    return text
}

func providerConversation(_ id: String) throws {
    guard id.wholeMatch(of: /[A-Za-z0-9_-]{1,96}/) != nil else { throw ClientError.invalidFrame }
}

// The server decides which origin is authorized. The client only accepts its
// public HTTPS origin form, without user info, endpoint paths or query values.
private func checkOrigin(_ text: String) throws {
    guard text.utf16.count <= 256, let parsed = URLComponents(string: text),
          let scheme = parsed.scheme, let host = parsed.host, !host.isEmpty,
          scheme == "https" || scheme == "http" && ["127.0.0.1", "localhost", "[::1]"].contains(host),
          !host.contains("%"), host == host.lowercased() else { throw ClientError.invalidFrame }
    let port = parsed.port
    guard text == scheme + "://" + host + (port.map { ":\($0)" } ?? ""),
          port != (scheme == "https" ? 443 : 80), (port ?? 0) <= 65535 else { throw ClientError.invalidFrame }
}

public struct ProviderDirectory: Decodable, Equatable, Sendable {
    public struct Account: Decodable, Equatable, Sendable, Identifiable {
        public enum State: String, Decodable, Sendable { case available, expired, unavailable }
        public let id: String
        public let state: State
        public let expiresAt: Int?
        public let pinnable: Bool

        private enum Key: String, CodingKey, CaseIterable { case id, state, expiresAt, pinnable }

        public init(from decoder: Decoder) throws {
            try only(decoder, Set(Key.allCases.map(\.rawValue)))
            let row = try decoder.container(keyedBy: Key.self)
            id = try providerHandle(row.decode(String.self, forKey: .id))
            state = try row.decode(State.self, forKey: .state)
            pinnable = try row.decodeIfPresent(Bool.self, forKey: .pinnable) ?? true
            expiresAt = row.contains(.expiresAt) ? try row.decode(Int.self, forKey: .expiresAt) : nil
            if let expiresAt, !(1...9_007_199_254_740_991).contains(expiresAt) { throw ClientError.invalidFrame }
        }
    }

    public struct Provider: Decodable, Equatable, Sendable, Identifiable {
        public enum Method: String, Decodable, Sendable { case key, isolated, accounts }
        public let id, origin: String
        public let method: Method
        public let accounts: [Account]

        private enum Key: String, CodingKey, CaseIterable { case id, origin, method, accounts }

        public init(from decoder: Decoder) throws {
            try only(decoder, Set(Key.allCases.map(\.rawValue)))
            let row = try decoder.container(keyedBy: Key.self)
            id = try providerHandle(row.decode(String.self, forKey: .id))
            origin = try row.decode(String.self, forKey: .origin)
            try checkOrigin(origin)
            method = try row.decode(Method.self, forKey: .method)
            accounts = try row.decode([Account].self, forKey: .accounts)
        }
    }

    public let providers: [Provider]
    public let provider, account: String?

    private enum Key: String, CodingKey, CaseIterable { case providers, provider, account }

    public init(from decoder: Decoder) throws {
        try only(decoder, Set(Key.allCases.map(\.rawValue)))
        let row = try decoder.container(keyedBy: Key.self)
        providers = try row.decode([Provider].self, forKey: .providers)
        provider = row.contains(.provider) ? try providerHandle(row.decode(String.self, forKey: .provider)) : nil
        account = row.contains(.account) ? try providerHandle(row.decode(String.self, forKey: .account)) : nil
    }
}

extension Connection {
    public func providers(_ conversation: String? = nil) async throws -> ProviderDirectory {
        guard supportsProviders else { throw ClientError.incompatible }
        if let conversation { try providerConversation(conversation) }
        struct List: Encodable { let conversation: String? }
        return try await call("providers.list", List(conversation: conversation))
    }

    public func chooseProvider(_ provider: String, account: String? = nil, model: String? = nil,
                               conversation: String) async throws -> ProviderDirectory {
        guard supportsProviders, model == nil || supportsModels else { throw ClientError.incompatible }
        try providerConversation(conversation)
        if let model, !(1...128).contains(model.utf16.count) { throw ClientError.invalidFrame }
        struct Choice: Encodable {
            let conversation, provider: String
            let account, model: String?
        }
        let params = try Choice(conversation: conversation, provider: providerHandle(provider),
                                account: account.map(providerHandle), model: model)
        return try await call("providers.choose", params)
    }
}
