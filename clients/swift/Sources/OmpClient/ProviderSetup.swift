import Foundation

private func loginText(_ text: String) throws -> String {
    guard (1...240).contains(text.utf16.count), !text.unicodeScalars.contains(where: { $0.value < 32 })
    else { throw ClientError.invalidFrame }
    return text
}

public struct LoginDirectory: Decodable, Equatable, Sendable {
    public struct Account: Decodable, Equatable, Sendable, Identifiable {
        public enum State: String, Decodable, Sendable { case signedIn, signedOut, expired }
        public let id: String
        public let state: State
        private enum Key: String, CodingKey { case id, state }

        public init(from decoder: Decoder) throws {
            try only(decoder, ["id", "state"])
            let row = try decoder.container(keyedBy: Key.self)
            id = try providerHandle(row.decode(String.self, forKey: .id))
            state = try row.decode(State.self, forKey: .state)
        }
    }

    public struct Mark: Decodable, Equatable, Sendable {
        public let icon, text: String
        private enum Key: String, CodingKey { case icon, text }

        public init(from decoder: Decoder) throws {
            try only(decoder, ["icon", "text"])
            let row = try decoder.container(keyedBy: Key.self)
            icon = try row.decode(String.self, forKey: .icon)
            text = try row.decode(String.self, forKey: .text)
            guard icon.wholeMatch(of: /provider:[a-z0-9][a-z0-9-]{0,63}/) != nil,
                  text.wholeMatch(of: /[a-zA-Z0-9]{1,2}/) != nil else { throw ClientError.invalidFrame }
        }
    }

    public struct Method: Decodable, Equatable, Sendable, Identifiable {
        public enum Kind: String, Decodable, Sendable {
            case deviceCode = "device-code", oauthCode = "oauth-code", apiKey = "api-key", custom
        }
        public let id, name, provider: String
        public let kind: Kind
        public let mark: Mark
        public let available: Bool
        public let browser, interactive: Bool
        public var usesSDKLogin: Bool { browser || interactive }
        public let accounts: [Account]

        // A listed SDK method alone grants no transport. Only the service can
        // supply an eligible alias. Local sign-out stays independent of login.
        public var loginRestriction: String? {
            guard available else { return "此登录方式当前不可用。" }
            if accounts.contains(where: { $0.state == .signedOut }) { return nil }
            if accounts.contains(where: { $0.state == .signedIn }) { return "已登录，当前没有可追加的账号。" }
            if !accounts.isEmpty { return "账号授权均已过期。" }
            switch kind {
            case .deviceCode: return "当前未授权设备登录。"
            case .oauthCode: return "当前未授权浏览器登录。"
            case .apiKey: return "当前未开放密钥录入。"
            case .custom: return "当前未授权此供应商的专用登录流程。"
            }
        }

        public var removableAccounts: [Account] {
            accounts.filter { $0.state == .signedIn || usesSDKLogin && $0.state == .expired }
        }

        private enum Key: String, CodingKey { case id, name, provider, kind, mark, available, accounts, browser, interactive }

        public init(from decoder: Decoder) throws {
            try only(decoder, ["id", "name", "provider", "kind", "mark", "available", "accounts", "browser", "interactive"])
            let row = try decoder.container(keyedBy: Key.self)
            id = try providerHandle(row.decode(String.self, forKey: .id))
            name = try loginText(row.decode(String.self, forKey: .name))
            provider = try providerHandle(row.decode(String.self, forKey: .provider))
            kind = try row.decode(Kind.self, forKey: .kind)
            mark = try row.decode(Mark.self, forKey: .mark)
            available = try row.decode(Bool.self, forKey: .available)
            let value = try row.decodeIfPresent(Bool.self, forKey: .browser)
            guard value == nil || value == true && (kind == .deviceCode || kind == .oauthCode) else { throw ClientError.invalidFrame }
            browser = value == true
            let prompt = try row.decodeIfPresent(Bool.self, forKey: .interactive)
            guard prompt == nil || prompt == true && (kind == .apiKey || kind == .custom) else { throw ClientError.invalidFrame }
            interactive = prompt == true
            accounts = try row.decode([Account].self, forKey: .accounts)
            guard Set(accounts.map(\.id)).count == accounts.count
            else { throw ClientError.invalidFrame }
        }
    }

    public struct Group: Decodable, Equatable, Sendable, Identifiable {
        public let title, label: String
        public let methods: [Method]
        public var id: String { methods[0].id }
        private enum Key: String, CodingKey { case title, label, methods }

        public init(from decoder: Decoder) throws {
            try only(decoder, ["title", "label", "methods"])
            let row = try decoder.container(keyedBy: Key.self)
            title = try loginText(row.decode(String.self, forKey: .title))
            label = try loginText(row.decode(String.self, forKey: .label))
            methods = try row.decode([Method].self, forKey: .methods)
            guard (1...64).contains(methods.count) else { throw ClientError.invalidFrame }
        }
    }

    public let revision: String
    public let groups: [Group]
    private enum Key: String, CodingKey { case revision, groups }

    public init(from decoder: Decoder) throws {
        try only(decoder, ["revision", "groups"])
        let row = try decoder.container(keyedBy: Key.self)
        revision = try row.decode(String.self, forKey: .revision)
        groups = try row.decode([Group].self, forKey: .groups)
        let ids = groups.flatMap(\.methods).map(\.id)
        guard revision.wholeMatch(of: /[a-f0-9]{64}/) != nil,
              groups.count <= 256, Set(ids).count == ids.count else { throw ClientError.invalidFrame }
    }
}

private struct LoginReceipt: Decodable {
    enum State: String, Decodable { case signedIn, signedOut, authorizing }
    let account: String
    let state: State
    let attempt: String?
    private enum Key: String, CodingKey { case account, state, remote, attempt }

    init(from decoder: Decoder) throws {
        let row = try decoder.container(keyedBy: Key.self)
        account = try providerHandle(row.decode(String.self, forKey: .account))
        state = try row.decode(State.self, forKey: .state)
        attempt = try row.decodeIfPresent(String.self, forKey: .attempt)
        switch state {
        case .signedIn: try only(decoder, ["account", "state"])
        case .signedOut:
            try only(decoder, ["account", "state", "remote"])
            guard try row.decode(String.self, forKey: .remote) == "notRequested"
            else { throw ClientError.invalidFrame }
        case .authorizing:
            try only(decoder, ["account", "state", "attempt"])
            guard let attempt, UUID(uuidString: attempt) != nil else { throw ClientError.invalidFrame }
        }
    }
}

public struct DeviceAuthorization: Equatable, Sendable {
    public let url: URL
    public let instructions: String?
}

public struct ProviderInput: Equatable, Sendable, Identifiable {
    public let id, message: String
    public let placeholder: String?
    public let secret, allowEmpty: Bool
}

private enum DeviceStatus: Decodable {
    case waiting, cancelled, failed, signedIn(String), browser(DeviceAuthorization), input(ProviderInput)
    private enum Stage: String, Decodable { case waiting, cancelled, failed, signedIn, browser, input }
    private enum Key: String, CodingKey { case state, account, url, instructions, id, message, placeholder, secret, allowEmpty }

    init(from decoder: Decoder) throws {
        let row = try decoder.container(keyedBy: Key.self)
        switch try row.decode(Stage.self, forKey: .state) {
        case .waiting: try only(decoder, ["state"]); self = .waiting
        case .cancelled: try only(decoder, ["state"]); self = .cancelled
        case .failed: try only(decoder, ["state"]); self = .failed
        case .signedIn:
            try only(decoder, ["state", "account"])
            self = .signedIn(try providerHandle(row.decode(String.self, forKey: .account)))
        case .input:
            try only(decoder, ["state", "id", "message", "placeholder", "secret", "allowEmpty"])
            let id = try row.decode(String.self, forKey: .id)
            let message = try row.decode(String.self, forKey: .message)
            guard UUID(uuidString: id) != nil, (1...8192).contains(message.utf16.count) else { throw ClientError.invalidFrame }
            self = .input(.init(id: id, message: message, placeholder: try row.decodeIfPresent(String.self, forKey: .placeholder),
                                secret: try row.decode(Bool.self, forKey: .secret),
                                allowEmpty: try row.decodeIfPresent(Bool.self, forKey: .allowEmpty) == true))
        case .browser:
            try only(decoder, ["state", "url", "instructions"])
            let value = try row.decode(String.self, forKey: .url)
            guard value.utf8.count <= 2048, !value.unicodeScalars.contains(where: { $0.value <= 32 || $0.value == 127 }),
                  let url = URLComponents(string: value), url.scheme == "https", url.host != nil,
                  url.user == nil, url.password == nil, url.port == nil, let address = url.url
            else { throw ClientError.invalidFrame }
            let instructions = try row.decodeIfPresent(String.self, forKey: .instructions).map(loginText)
            self = .browser(.init(url: address, instructions: instructions))
        }
    }
}

// Selection and cancellation belong to the native controller. SDK order,
// grouping, account grants and accepted identities all come from the service.
@MainActor public final class ProviderSetup {
    public enum Action: Sendable { case login, logout, revoke }
    public private(set) var directory: LoginDirectory?
    public private(set) var group: LoginDirectory.Group?
    public private(set) var method: LoginDirectory.Method?
    public private(set) var busy = false
    private let connection: Connection
    private var generation = 0
    private struct Pending: Codable {
        let conversation, account: String
        var attempt: String? = nil
    }
    private var pending: Pending?

    public init(_ connection: Connection) { self.connection = connection }

    private func read(_ key: Int) async throws {
        struct List: Encodable {}
        let reply: LoginDirectory = try await connection.call("providers.methods", List())
        guard key == generation else { throw ClientError.staleSelection }
        guard connection.supportsDeviceAuthorization || !reply.groups.flatMap(\.methods).contains(where: \.browser)
        else { throw ClientError.invalidFrame }
        guard connection.supportsProviderInput || !reply.groups.flatMap(\.methods).contains(where: \.interactive)
        else { throw ClientError.invalidFrame }
        directory = reply
    }

    public func open() async throws {
        guard connection.supportsProviders else { throw ClientError.incompatible }
        guard !busy else { throw ClientError.busy }
        clear()
        let key = generation
        busy = true
        defer { if key == generation { busy = false } }
        try await read(key)
    }

    public func choose(group id: String) throws {
        guard !busy, let item = directory?.groups.first(where: { $0.id == id })
        else { throw ClientError.staleSelection }
        group = item
        method = item.methods.count == 1 ? item.methods.first : nil
    }

    public func choose(method id: String) throws {
        guard !busy, let item = group?.methods.first(where: { $0.id == id })
        else { throw ClientError.staleSelection }
        method = item
    }

    public func back() {
        guard !busy else { return }
        if method == nil || group?.methods.count == 1 { group = nil }
        method = nil
    }

    private func clear() {
        generation += 1
        method = nil
        group = nil
        directory = nil
        busy = false
        pending = nil
    }

    public func cancel() async throws {
        struct Reply: Decodable {
            private enum Key: String, CodingKey { case cancelled }
            init(from decoder: Decoder) throws {
                try only(decoder, ["cancelled"])
                let value = try decoder.container(keyedBy: Key.self)
                _ = try value.decode(Bool.self, forKey: .cancelled)
            }
        }
        let current = pending
        clear()
        if let current {
            let _: Reply = try await connection.call("providers.cancel", current)
        }
    }

    @discardableResult
    public func confirm(_ action: Action, account: String, conversation: String,
                        onBrowser: ((DeviceAuthorization) -> Void)? = nil,
                        onInput: ((ProviderInput) -> Void)? = nil) async throws -> String {
        guard action != .revoke else { throw ClientError.incompatible }
        guard !busy else { throw ClientError.busy }
        try providerConversation(conversation)
        guard let revision = directory?.revision, let selected = method, selected.available || action == .logout
        else { throw ClientError.readOnly }
        let candidates = action == .login ? selected.accounts.filter { $0.state == .signedOut } : selected.removableAccounts
        guard candidates.contains(where: { $0.id == account }) else { throw ClientError.readOnly }
        if action == .login && selected.usesSDKLogin && onBrowser == nil { throw ClientError.incompatible }
        struct Change: Encodable {
            let conversation, method, account, revision: String
            let confirm = true
            let scope: String?
        }
        let key = generation
        let request = Change(conversation: conversation, method: selected.id, account: account,
                             revision: revision, scope: action == .logout ? "local" : nil)
        busy = true
        if action == .login { pending = Pending(conversation: conversation, account: account) }
        defer { if key == generation { busy = false; pending = nil } }
        do {
            let receipt: LoginReceipt = try await connection.call(
                action == .login ? "providers.login" : "providers.logout", request)
            guard key == generation else { throw ClientError.staleSelection }
            guard receipt.account == account else { throw ClientError.invalidFrame }
            let confirmed: String
            if receipt.state == .authorizing {
                guard action == .login, selected.usesSDKLogin, let attempt = receipt.attempt, let onBrowser
                else { throw ClientError.invalidFrame }
                pending?.attempt = attempt
                confirmed = try await waitForAuthorization(attempt, generation: key, onBrowser: onBrowser, onInput: onInput)
            } else {
                guard receipt.state == (action == .login ? .signedIn : .signedOut), action != .login || !selected.usesSDKLogin
                else { throw ClientError.invalidFrame }
                confirmed = receipt.account
            }
            pending = nil
            try await read(key)
            group = directory?.groups.first { group in group.methods.contains { $0.id == selected.id } }
            method = group?.methods.first { $0.id == selected.id }
            if receipt.state == .authorizing,
               method?.accounts.contains(where: { $0.id == confirmed && $0.state == .signedIn }) != true {
                throw ClientError.staleSelection
            }
            return confirmed
        } catch {
            guard key == generation else { throw ClientError.staleSelection }
            clear()
            throw error
        }
    }

    public func answer(_ prompt: ProviderInput, value: String) async throws {
        guard connection.supportsProviderInput, let attempt = pending?.attempt else { throw ClientError.staleSelection }
        struct Answer: Encodable { let attempt, prompt, value: String }
        struct Receipt: Decodable { let accepted: Bool }
        let result: Receipt = try await connection.call("providers.answer", Answer(attempt: attempt, prompt: prompt.id, value: value))
        guard result.accepted else { throw ClientError.invalidFrame }
    }

    private func waitForAuthorization(_ attempt: String, generation key: Int,
                                      onBrowser: (DeviceAuthorization) -> Void, onInput: ((ProviderInput) -> Void)?) async throws -> String {
        struct Query: Encodable { let attempt: String }
        var displayed: DeviceAuthorization?
        var shownInput: ProviderInput?
        while key == generation {
            let status: DeviceStatus = try await connection.call("providers.deviceStatus", Query(attempt: attempt))
            guard key == generation else { break }
            switch status {
            case .waiting: break
            case .browser(let challenge):
                if displayed != challenge { onBrowser(challenge); displayed = challenge }
            case .input(let prompt):
                guard connection.supportsProviderInput, let onInput else { throw ClientError.incompatible }
                if shownInput != prompt { onInput(prompt); shownInput = prompt }
            case .signedIn(let identity): return identity
            case .cancelled: throw ClientError.staleSelection
            case .failed: throw ClientError.service("not_configured")
            }
            try await Task.sleep(for: .milliseconds(400))
        }
        throw ClientError.staleSelection
    }
}
