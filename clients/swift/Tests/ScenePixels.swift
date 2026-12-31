import AppKit
import Metal

@MainActor
struct Pixels {
    let width: Int
    let height: Int
    let bytes: [UInt8]

    init(_ texture: MTLTexture) {
        width = texture.width
        height = texture.height
        var bgra = [UInt8](repeating: 0, count: width * height * 4)
        texture.getBytes(&bgra, bytesPerRow: width * 4, from: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0)
        bytes = bgra
    }

    func count(_ rect: CGRect, _ matches: (Int) -> Bool) -> Int {
        var result = 0
        for y in Int(rect.minY)..<Int(rect.maxY) {
            for x in Int(rect.minX)..<Int(rect.maxX) where matches(4 * (y * width + x)) { result += 1 }
        }
        return result
    }

    func difference(_ other: Pixels, _ rect: CGRect? = nil, threshold: Int = 8) -> Int {
        count(rect ?? CGRect(x: 0, y: 0, width: width, height: height)) { i in
            for n in i..<(i + 4) where abs(Int(bytes[n]) - Int(other.bytes[n])) >= threshold { return true }
            return false
        }
    }

    func ink(x: Int, dark: Bool) -> Int {
        count(CGRect(x: x - 18, y: 106, width: 36, height: 36)) { i in
            Int(bytes[i]) + Int(bytes[i + 1]) + Int(bytes[i + 2]) < (dark ? 170 : 285) && bytes[i + 3] > 225
        }
    }

    static func capture(_ view: ArtView) throws -> Pixels {
        guard let device = view.look.renderer?.device else { throw DesktopAssetError("Metal unavailable") }
        let format = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm,
            width: Int(view.bounds.width), height: Int(view.bounds.height), mipmapped: false)
        format.storageMode = .shared
        format.usage = .renderTarget
        guard let target = device.makeTexture(descriptor: format) else { throw DesktopAssetError("render target") }
        let buffer = try view.render(view.frameData(), to: target)
        buffer.commit()
        buffer.waitUntilCompleted()
        if let error = buffer.error { throw error }
        guard buffer.status == .completed else { throw DesktopAssetError("incomplete Metal command") }
        return Pixels(target)
    }
}
