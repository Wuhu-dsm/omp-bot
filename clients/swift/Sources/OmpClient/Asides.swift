import Foundation

public struct AsideRecord: Codable, Sendable {
    public let id, conversation, title, note: String
    public let branch: Bool

    public init(id: String, conversation: String, title: String, note: String, branch: Bool) {
        self.id = id
        self.conversation = conversation
        self.title = title
        self.note = note
        self.branch = branch
    }
}

extension Connection {
    public struct AsideRouting: Decodable, Sendable {
        public let automatic: Bool
        public let files: [String]
    }

    public func asideRouting() async throws -> AsideRouting {
        try await call("asides.routing", [String: String]())
    }

    public func asides() async throws -> (records: [AsideRecord], automatic: Bool) {
        struct Page: Decodable {
            let items: [AsideRecord]
            let next: Int?
            let automatic: Bool
        }
        var records = [AsideRecord]()
        var cursor = [String: Int]()
        while true {
            let page: Page = try await call("asides.list", cursor)
            records.append(contentsOf: page.items)
            guard let next = page.next else { return (records, page.automatic) }
            guard next < cursor["before"] ?? Int.max else { throw ClientError.invalidFrame }
            cursor["before"] = next
        }
    }

    public func saveAside(_ record: AsideRecord) async throws {
        struct Receipt: Decodable { let saved: Bool }
        let result: Receipt = try await call("asides.save", record)
        guard result.saved else { throw ClientError.invalidFrame }
    }
}
