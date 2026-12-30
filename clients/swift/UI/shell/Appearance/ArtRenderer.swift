import AppKit
import Metal

typealias ArtVector = SIMD4<Float>

extension NSColor {
    var rgba: ArtVector {
        guard let c = usingColorSpace(.sRGB) else { return .zero }
        return ArtVector(Float(c.redComponent), Float(c.greenComponent), Float(c.blueComponent), Float(c.alphaComponent))
    }
}

struct ArtFrame {
    // Each additional pane has a bounds vector and a radius/visibility vector.
    static let paneStart = 9
    static let paneCapacity = 7
    static let parameterCount = paneStart + paneCapacity * 2
    var params = Array(repeating: ArtVector.zero, count: parameterCount)

    init() {}

    @MainActor
    init(look: DesktopAppearance, pointer: CGPoint, hover: Float) {
        let clock = look.clock
        let palette = look.palette
        params[0] = palette.prism[0].rgba
        params[0].w = look.isDark ? 1 : 0
        params[1] = palette.prism[1].rgba
        params[2] = palette.prism[2].rgba
        params[3] = ArtVector(Float(clock.time), Float(pointer.x), Float(pointer.y), hover)
        params[4] = ArtVector(look.hasScenery ? 1 : 0,
                              Float(clock.egg), Float(clock.pat), Float(clock.pulse))
        if palette.warmLeading {
            params[5].z = 1
            params[5].w = clock.sunlight
        }
        params[6] = palette.stock.rgba
        params[8] = look.currentScene?.landmark.glow ?? .zero
    }
}

@MainActor
final class ArtRenderer {
    let device: MTLDevice
    let queue: MTLCommandQueue
    private let directory: URL
    private let clear: MTLTexture
    private var programs: [ArtShader: Task<MTLRenderPipelineState, Error>] = [:]

    init?(directory: URL) {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(),
              let clear = device.makeTexture(descriptor: Self.descriptor(width: 1, height: 1)) else { return nil }
        var pixel: UInt32 = 0
        clear.replace(region: MTLRegionMake2D(0, 0, 1, 1), mipmapLevel: 0, withBytes: &pixel, bytesPerRow: 4)
        self.device = device
        self.queue = queue
        self.clear = clear
        self.directory = directory
    }

    func pipeline(_ shader: ArtShader) async throws -> MTLRenderPipelineState {
        if let running = programs[shader] { return try await running.value }
        let work = Task.detached(priority: .userInitiated) { [device, directory] in
            try shader.pipeline(device: device, directory: directory)
        }
        programs[shader] = work
        return try await work.value
    }

    private static func descriptor(width: Int, height: Int) -> MTLTextureDescriptor {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm,
                                                        width: width, height: height, mipmapped: false)
        d.storageMode = .shared
        d.usage = .shaderRead
        return d
    }

    func texture(_ image: NSImage, backdrop: Bool = false) throws -> MTLTexture {
        let w = Int(image.size.width), h = Int(image.size.height)
        let descriptor = Self.descriptor(width: w, height: h)
        if backdrop, min(w, h) >= 32 { descriptor.mipmapLevelCount = 6 }
        let format = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        guard w > 0, h > 0, let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
                                      bytesPerRow: w * 4, space: space, bitmapInfo: format),
              let data = context.data,
              let texture = device.makeTexture(descriptor: descriptor)
        else { throw DesktopAssetError("纹理") }
        let bounds = NSRect(origin: .zero, size: image.size)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
        image.draw(in: bounds, from: bounds, operation: .copy, fraction: 1)
        NSGraphicsContext.restoreGraphicsState()
        texture.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: data, bytesPerRow: w * 4)
        if texture.mipmapLevelCount > 1 {
            guard let work = queue.makeCommandBuffer(), let blit = work.makeBlitCommandEncoder()
            else { throw DesktopAssetError("风景纹理") }
            blit.generateMipmaps(for: texture)
            blit.endEncoding()
            work.commit()
        }
        return texture
    }

    func encode(frame: ArtFrame, size: CGSize, source: MTLTexture?,
                pipeline: MTLRenderPipelineState, destination: MTLTexture) throws -> MTLCommandBuffer {
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = destination
        pass.colorAttachments[0].loadAction = .dontCare
        pass.colorAttachments[0].storeAction = .store
        guard let buffer = queue.makeCommandBuffer(), let encoder = buffer.makeRenderCommandEncoder(descriptor: pass)
        else { throw DesktopAssetError("绘制命令") }
        let viewport = ArtVector(Float(size.width), Float(size.height),
                                 Float(destination.width), Float(destination.height))
        encoder.setRenderPipelineState(pipeline)
        (frame.params + [viewport]).withUnsafeBytes { bytes in
            encoder.setFragmentBytes(bytes.baseAddress!, length: bytes.count, index: 0)
        }
        encoder.setFragmentTexture(source ?? clear, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        return buffer
    }
}
