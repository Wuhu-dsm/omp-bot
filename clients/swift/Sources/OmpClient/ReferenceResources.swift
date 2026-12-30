import Foundation

public struct ReferenceResources: Decodable, Sendable {
    public struct Server: Decodable, Sendable {
        public let status: String
        public let resources: [String]
    }

    public let state: String
    public let generation: String?
    public let servers: [Server]

    public var connected: [String] {
        guard state == "ready", generation != nil else { return [] }
        return servers.filter { $0.status == "connected" }.flatMap(\.resources)
    }
}

extension Connection {
    public func referenceResources(_ conversation: String) async throws -> ReferenceResources {
        guard supportsTools else { throw ClientError.incompatible }
        return try await call("mcp.catalog", ["conversation": conversation])
    }
}
