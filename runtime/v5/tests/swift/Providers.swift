import Foundation
import OmpClient

@MainActor
func providerChecks(_ root: URL, _ action: String, count: Int) async throws {
    if action == "malformed" {
        var rejected = 0
        for _ in 0..<count {
            let client = try await Connection.open(root: root)
            do { _ = try await client.providers() }
            catch ClientError.invalidFrame where !client.connected { rejected += 1 }
            client.close()
        }
        print(rejected)
        return
    }
    let client = try await Connection.open(root: root)
    defer { client.close() }
    switch action {
    case "inactive":
        do { _ = try await client.providers(); throw Failure.unexpected }
        catch ClientError.incompatible {}
        do { _ = try await client.chooseProvider("kimi-code", conversation: "A"); throw Failure.unexpected }
        catch ClientError.incompatible {}
        print(client.connected && !client.supportsProviders)
    case "providerOnly":
        do {
            _ = try await client.chooseProvider("kimi-code", model: "k3.2-flash", conversation: "A")
            throw Failure.unexpected
        } catch ClientError.incompatible {}
        let result = try await client.chooseProvider("kimi-code", account: "team.2", conversation: "A")
        print(result.account == "team.2" && !client.supportsModels)
    case "local":
        let huge = String(repeating: "a", count: 129)
        for invalid in ["", "a/b", "Upper", "-leading", "long" + huge, "a\n", "合成"] {
            do { _ = try await client.chooseProvider(invalid, conversation: "A"); throw Failure.unexpected }
            catch ClientError.invalidFrame {}
            do { _ = try await client.chooseProvider("openai", account: invalid, conversation: "A"); throw Failure.unexpected }
            catch ClientError.invalidFrame {}
        }
        for invalid in ["", "a/b", huge] {
            do { _ = try await client.providers(invalid); throw Failure.unexpected }
            catch ClientError.invalidFrame {}
            do { _ = try await client.chooseProvider("openai", conversation: invalid); throw Failure.unexpected }
            catch ClientError.invalidFrame {}
        }
        for invalid in ["", huge] {
            do { _ = try await client.chooseProvider("openai", model: invalid, conversation: "A"); throw Failure.unexpected }
            catch ClientError.invalidFrame {}
        }
        print(client.connected && client.supportsProviders && client.supportsModels)
    case "directory":
        let directory = try await client.providers()
        let current = try await client.providers("A")
        let pinned = try await client.chooseProvider("kimi-code", account: "team.2", model: "k3.1-pro", conversation: "A")
        let reset = try await client.chooseProvider("kimi-code", conversation: "A")
        let rows = directory.providers.map { provider -> [String: Any] in
            let accounts = provider.accounts.map { item -> [String: Any] in
                ["id": item.id, "state": item.state.rawValue, "expiry": item.expiresAt as Any]
            }
            return ["id": provider.id, "origin": provider.origin, "auth": provider.method.rawValue, "aliases": accounts]
        }
        let result: [String: Any] = [
            "providers": rows, "none": directory.provider == nil && directory.account == nil,
            "prior": current.provider as Any, "selected": pinned.provider as Any, "account": pinned.account as Any,
            "auto": reset.account == nil && reset.provider == "kimi-code"
        ]
        try Desktop.emit(result)
    default: throw Failure.unexpected
    }
}
