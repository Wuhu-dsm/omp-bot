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

    static func capture(_ view: ArtView, frame: ArtFrame? = nil) throws -> Pixels {
        guard let device = view.look.renderer?.device else { throw DesktopAssetError("Metal unavailable") }
        let format = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm,
            width: Int(view.bounds.width), height: Int(view.bounds.height), mipmapped: false)
        format.storageMode = .shared
        format.usage = .renderTarget
        guard let target = device.makeTexture(descriptor: format) else { throw DesktopAssetError("render target") }
        let buffer = try view.render(frame ?? view.frameData(), to: target)
        buffer.commit()
        buffer.waitUntilCompleted()
        if let error = buffer.error { throw error }
        guard buffer.status == .completed else { throw DesktopAssetError("incomplete Metal command") }
        return Pixels(target)
    }
}

extension Pixels {
    // The strongest channel also detects saturated red light which a luma-only test misses.
    func highlights(_ rect: CGRect, ink: NSColor, dark: Bool = true) -> (peak: Int, contrast: Double) {
        func light(_ r: Float, _ g: Float, _ b: Float) -> Double {
            func linear(_ c: Float) -> Double {
                c < 0.04045 ? Double(c) / 12.92 : pow((Double(c) + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
        }
        var peaks = [UInt8](), brightness = [Double]()
        _ = count(rect) { i in
            peaks.append(max(bytes[i], bytes[i+1], bytes[i+2]))
            brightness.append(light(Float(bytes[i+2])/255, Float(bytes[i+1])/255, Float(bytes[i])/255))
            return true
        }
        let p = peaks.count * 95 / 100, rgb = ink.rgba
        let foreground = light(rgb.x, rgb.y, rgb.z) + 0.05
        let background = brightness.sorted()[dark ? p : brightness.count / 20] + 0.05
        return (Int(peaks.sorted()[p]), dark ? foreground / background : background / foreground)
    }
}
