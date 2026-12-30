import Foundation

public struct ModelOption: Decodable, Equatable, Sendable, Identifiable {
    public let id, title, provider: String
    public let vision, tools: Bool?
    public let levels: [String]
    public let defaultLevel, selector: String?
    public let context: Int
}

public struct ModelCatalog: Decodable, Equatable, Sendable {
    public let items: [ModelOption]
    public let model: String
    public let effort, source: String?
}

extension Connection {
    public func models(_ conversation: String?) async throws -> ModelCatalog {
        guard supportsModels else { throw ClientError.incompatible }
        struct List: Encodable { let conversation: String? }
        return try await call("models.list", List(conversation: conversation))
    }

    public func resetModel(_ conversation: String) async throws -> ModelCatalog {
        guard supportsModels else { throw ClientError.incompatible }
        return try await call("models.reset", ["conversation": conversation])
    }

    public func chooseModel(_ model: String, effort: String?, conversation: String, role: String? = nil,
                            fromEffort: String? = nil) async throws -> ModelCatalog {
        guard supportsModels else { throw ClientError.incompatible }
        struct Choice: Encodable {
            let conversation, model: String
            let effort, role, fromEffort: String?
        }
        return try await call("models.choose", Choice(conversation: conversation, model: model, effort: effort,
                                                      role: role, fromEffort: fromEffort))
    }
}
