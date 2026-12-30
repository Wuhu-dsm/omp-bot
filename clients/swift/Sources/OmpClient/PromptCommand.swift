import Foundation

public struct PromptCommand: Decodable, Equatable, Sendable {
    public let name, kind: String
    public let aliases: [String]
    public struct Subcommand: Decodable, Equatable, Sendable {
        public let name: String
        public let argument: Bool
    }
    public let subcommands: [Subcommand]?
    public let arguments: Bool
    public let reason: String?
}

extension Connection {
    public func commands() async throws -> [PromptCommand] {
        guard supportsModels else { throw ClientError.incompatible }
        struct List: Decodable { let commands: [PromptCommand] }
        let result: List = try await call("commands.list", [String: String]())
        return result.commands
    }
}
