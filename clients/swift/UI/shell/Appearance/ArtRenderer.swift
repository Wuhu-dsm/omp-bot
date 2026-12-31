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
    static let parameterCount = 5
    var params = Array(repeating: ArtVector.zero, count: parameterCount)

    @MainActor
    init(look: DesktopAppearance, pointer: CGPoint, hover: Float) {
        let clock = look.clock
        let palette = look.palette
        params[0] = palette.prism[0].rgba
        params[0].w = look.isDark ? 1 : 0
        params[1] = palette.prism[1].rgba
        params[2] = palette.prism[2].rgba
        params[3] = ArtVector(Float(clock.time), Float(pointer.x), Float(pointer.y), hover)
        params[4].x = Float(clock.pat)
    }
}

@MainActor
final class ArtRenderer {
    let device: MTLDevice
    let queue: MTLCommandQueue
    private let directory: URL
    private lazy var program = Task.detached(priority: .userInitiated) { [device, directory] in
        try ArtShader.pipeline(device: device, directory: directory)
    }

    init?(directory: URL) {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else { return nil }
        self.device = device
        self.queue = queue
        self.directory = directory
    }

    func pipeline() async throws -> MTLRenderPipelineState {
        try await program.value
    }

    private static func descriptor(width: Int, height: Int) -> MTLTextureDescriptor {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm,
                                                        width: width, height: height, mipmapped: false)
        d.storageMode = .shared
        d.usage = .shaderRead
        return d
    }

    func texture(_ image: NSImage) throws -> MTLTexture {
        let w = Int(image.size.width), h = Int(image.size.height)
        let descriptor = Self.descriptor(width: w, height: h)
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
        return texture
    }

    func encode(frame: ArtFrame, size: CGSize, source: MTLTexture,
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
        encoder.setFragmentTexture(source, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        return buffer
    }
}
