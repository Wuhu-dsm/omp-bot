import Foundation
import CryptoKit

public struct SelectedImage: Sendable {
    public let data: Data
    public let mimeType: String

    public init(data: Data, mimeType: String) {
        self.data = data
        self.mimeType = mimeType
    }
}

extension Connection {
    func upload(_ images: [SelectedImage], conversation: String, request: String) async throws -> [String]? {
        guard !images.isEmpty else { return nil }
        guard images.count <= 16 && images.reduce(0, { $0 + $1.data.count }) <= 20 * 1024 * 1024
        else { throw ClientError.invalidFrame }
        struct Chunk: Encodable {
            let conversation, request, sha256, mimeType: String
            let index, offset, total: Int
            let data: Data
        }
        struct Ack: Decodable { let next: Int }
        var manifest = [String]()
        for (index, image) in images.enumerated() {
            let bytes = image.data
            let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
            for offset in stride(from: 0, to: bytes.count, by: 128 * 1024) {
                try Task.checkCancellation()
                let end = min(offset + 128 * 1024, bytes.count)
                let part = Chunk(conversation: conversation, request: request, sha256: digest, mimeType: image.mimeType,
                                 index: index, offset: offset, total: bytes.count,
                                 data: bytes.subdata(in: (bytes.startIndex + offset)..<(bytes.startIndex + end)))
                let receipt: Ack = try await call("attachments.put", part)
                guard receipt.next == end else { throw ClientError.invalidFrame }
            }
            manifest.append(digest)
        }
        return manifest
    }
}
