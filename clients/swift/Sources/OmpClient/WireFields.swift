// KeyedDecodingContainer silently drops unknown fields for enum keys.
// Check the public shape before decoding any authorization or settings data.
struct WireKey: CodingKey {
    let stringValue: String
    var intValue: Int? { nil }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { return nil }
}

func only(_ decoder: Decoder, _ names: Set<String>) throws {
    let container = try decoder.container(keyedBy: WireKey.self)
    for key in container.allKeys {
        guard names.contains(key.stringValue), try !container.decodeNil(forKey: key) else { throw ClientError.invalidFrame }
    }
}
