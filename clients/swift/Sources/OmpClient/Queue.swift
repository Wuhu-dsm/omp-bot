import Foundation

public enum Delivery: String, Codable, Sendable { case followUp, steer }

public struct QueueItem: Decodable, Identifiable, Equatable, Sendable {
    public let id: String
    public let text: String
    public let images: Int
    public let mode: Delivery
    public let model, effort: String?
    public let chips: [PromptChip]?
}

public struct QueuePage: Decodable, Sendable {
    public let items: [QueueItem]
    public let active: Run?
}

extension Connection {
    public func queue(_ conversation: String) async throws -> QueuePage {
        guard supportsQueue else { throw ClientError.incompatible }
        return try await call("queue.list", ["conversation": conversation])
    }

    public func enqueue(_ text: String, conversation: String, request: String, images: [SelectedImage],
                        mode: Delivery, model: String?, effort: String? = nil, taskModel: String? = nil, version: String?,
                        chips: [PromptChip] = []) async throws -> QueuePage {
        struct Params: Encodable {
            let conversation, request, text: String
            let images: [String]?
            let mode: Delivery
            let model, effort, taskModel, version: String?
            let chips: [PromptChip]?
        }
        guard supportsQueue, taskModel == nil || supportsModelCenter else { throw ClientError.incompatible }
        let manifest = try await upload(images, conversation: conversation, request: request)
        try Task.checkCancellation()
        return try await call("queue.add", Params(conversation: conversation, request: request, text: text,
                                                  images: manifest, mode: mode, model: model, effort: effort,
                                                  taskModel: taskModel, version: version,
                                                  chips: chips.isEmpty ? nil : chips))
    }

    public func editQueued(_ id: String, conversation: String, request: String, text: String,
                           adding images: [SelectedImage], chips: [PromptChip] = [], keepImages: [Int]? = nil) async throws -> QueuePage {
        struct Params: Encodable {
            let conversation, id, request, text: String
            let keepImages: [Int]?
            let images: [String]?
            let chips: [PromptChip]?
        }
        guard supportsQueue else { throw ClientError.incompatible }
        let manifest = try await upload(images, conversation: conversation, request: request)
        try Task.checkCancellation()
        return try await call("queue.edit", Params(conversation: conversation, id: id, request: request,
                                                   text: text, keepImages: keepImages, images: manifest, chips: chips.isEmpty ? nil : chips))
    }

    public func changeQueued(_ id: String, conversation: String, advance: Bool) async throws -> QueuePage {
        guard supportsQueue else { throw ClientError.incompatible }
        return try await call(advance ? "queue.advance" : "queue.remove", ["conversation": conversation, "id": id])
    }

    public func retry(_ id: String, conversation: String, request: String, version: String? = nil) async throws -> Run {
        guard supportsQueue else { throw ClientError.incompatible }
        var args = ["conversation": conversation, "id": id, "request": request]
        args["version"] = version
        return try await call("runs.retry", args)
    }
}
