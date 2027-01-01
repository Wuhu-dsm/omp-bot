import Foundation
import OmpClient

@MainActor
func signInChecks(_ root: URL, _ action: String) async throws {
    let client = try await Connection.open(root: root)
    defer { client.close() }
    let setup = ProviderSetup(client)
    switch action {
    case "restrictions":
        try await setup.open()
        guard let group = setup.directory?.groups.first else { throw Failure.unexpected }
        try setup.choose(group: group.id)
        var reasons = [String: String]()
        for item in group.methods {
            try setup.choose(method: item.id)
            reasons[item.id] = setup.method?.loginRestriction
            if item.id == "additional" { continue }
            do {
                try await setup.confirm(.login, account: "alpha", conversation: "a")
                throw Failure.unexpected
            } catch ClientError.readOnly {}
        }
        if let data = String(data: try JSONEncoder().encode(reasons), encoding: .utf8) { print(data) }
    case "cancel-onboarding":
        try await setup.open()
        guard let group = setup.directory?.groups.first, let method = group.methods.first,
              let account = method.accounts.first else { throw Failure.unexpected }
        try setup.choose(group: group.id)
        try await setup.cancel()
        do { try await setup.confirm(.login, account: account.id, conversation: "a"); throw Failure.unexpected }
        catch ClientError.readOnly {}
        do {
            _ = try await client.chooseProvider(method.provider, account: account.id, model: "first", conversation: "a")
            throw Failure.unexpected
        } catch ClientError.incompatible {}
        do { _ = try await client.desktopShortcuts(); throw Failure.unexpected }
        catch ClientError.incompatible {}
        do { _ = try await client.dashboard(); throw Failure.unexpected }
        catch ClientError.incompatible {}
        print(client.connected && setup.method == nil && setup.directory == nil)
    case "disabled":
        do { try await setup.open(); throw Failure.unexpected }
        catch ClientError.incompatible {}
        print(client.connected && setup.directory == nil)
    case "malformed":
        do { try await setup.open(); throw Failure.unexpected }
        catch ClientError.invalidFrame {}
        print(!client.connected && setup.directory == nil)
    case "normal":
        try await setup.open()
        guard let group = setup.directory?.groups.first,
              group.title == "研究组", group.methods.count == 2,
              group.methods.map({ $0.mark.icon }) == ["provider:sandbox", "provider:sample-lab"],
              group.methods.map({ $0.mark.text }) == ["Sa", "SL"] else { throw Failure.unexpected }
        try setup.choose(group: group.id)
        try setup.choose(method: "subscription")
        do { try await setup.confirm(.login, account: "alpha", conversation: "A"); throw Failure.unexpected }
        catch ClientError.readOnly {}
        setup.back()
        guard setup.group != nil, setup.method == nil else { throw Failure.unexpected }
        try setup.choose(method: "device")
        do { try await setup.confirm(.login, account: "gamma", conversation: "A"); throw Failure.unexpected }
        catch ClientError.readOnly {}
        try await setup.confirm(.login, account: "alpha", conversation: "A")
        try await setup.confirm(.login, account: "beta", conversation: "A")
        guard setup.method?.accounts.filter({ $0.state == .signedIn }).count == 2 else { throw Failure.unexpected }
        do { try await setup.confirm(.revoke, account: "alpha", conversation: "A"); throw Failure.unexpected }
        catch ClientError.incompatible {}
        try await setup.confirm(.logout, account: "alpha", conversation: "A")
        guard setup.method?.accounts.first?.state == .signedOut else { throw Failure.unexpected }
        let waiting = Task { try await setup.confirm(.login, account: "alpha", conversation: "A") }
        while !setup.busy { await Task.yield() }
        try await setup.cancel()
        do { _ = try await waiting.value; throw Failure.unexpected }
        catch ClientError.staleSelection {}
        print(client.connected && !setup.busy && setup.directory == nil)
    default: throw Failure.unexpected
    }
}
