import AppKit

extension NSColor {
    var rgba: SIMD4<Float> {
        guard let color = usingColorSpace(.sRGB) else { preconditionFailure("expected an sRGB color") }
        return SIMD4(Float(color.redComponent), Float(color.greenComponent),
                     Float(color.blueComponent), Float(color.alphaComponent))
    }

    func matches(_ other: NSColor, tolerance: Float = 0.018) -> Bool {
        let delta = rgba - other.rgba
        return (delta * delta).sum() <= tolerance * tolerance
    }
}

extension DesktopHost {
    var paintedColor: NSColor? {
        layer?.backgroundColor.flatMap { NSColor(cgColor: $0) }
    }
}

@MainActor
struct Pixels {
    let width: Int
    let height: Int
    let bytes: [UInt8]

    init(_ image: NSImage) throws {
        guard let raw = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
            throw InspectionFailure("image has no bitmap")
        }
        try self.init(raw)
    }

    init(_ image: CGImage) throws {
        let w = image.width, h = image.height
        width = w
        height = h
        var data = [UInt8](repeating: 0, count: w * h * 4)
        try data.withUnsafeMutableBytes { buffer in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(data: buffer.baseAddress, width: w, height: h,
                                          bitsPerComponent: 8, bytesPerRow: w * 4, space: space,
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { throw InspectionFailure("no bitmap context") }
            context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        }
        bytes = data
    }

    func count(_ matches: (Int) -> Bool) -> Int {
        stride(from: 0, to: bytes.count, by: 4).reduce(0) { total, index in
            total + (matches(index) ? 1 : 0)
        }
    }

    var hasInk: Bool {
        bytes[3] == 0 && count { bytes[$0 + 3] > 100 } > width * height / 10
    }
}

// AppKit's offscreen cache can default to generic RGB. Set the destination
// profile before drawing so the sample and the product token share sRGB.
@MainActor
func captureSRGB(in view: NSView, rect: NSRect) throws -> NSBitmapImageRep {
    guard let bitmap = view.bitmapImageRepForCachingDisplay(in: rect),
          let pixels = bitmap.retagging(with: .sRGB) else { throw InspectionFailure("no sRGB destination") }
    pixels.size = bitmap.size
    view.cacheDisplay(in: rect, to: pixels)
    return pixels
}

extension NSBitmapImageRep {
    // colorAt labels these already-sRGB channels as calibrated RGB. Reading
    // their values avoids a second transfer-curve conversion.
    func sampledSRGB(x: Int, y: Int) -> NSColor? {
        guard let c = colorAt(x: x, y: y) else { return nil }
        return NSColor(srgbRed: c.redComponent, green: c.greenComponent, blue: c.blueComponent, alpha: c.alphaComponent)
    }
}

@MainActor
func sampleColor(in view: NSView, at point: NSPoint) throws -> NSColor {
    let area = NSRect(x: floor(point.x), y: floor(point.y), width: 1, height: 1)
    guard view.bounds.contains(area) else {
        throw InspectionFailure("sample outside view: \(point) in \(view.bounds)")
    }
    let pixels = try captureSRGB(in: view, rect: area)
    guard let sample = pixels.sampledSRGB(x: 0, y: 0) else {
        throw InspectionFailure("missing view color at \(point)")
    }
    return sample
}

// TextKit can materialize the system fallback when laying out Chinese runs.
// Ask Core Text for the effective face on each side of the comparison.
func matchesFace(_ font: NSFont?, expected: NSFont, sample: String) -> Bool {
    guard let font, font.pointSize == expected.pointSize else { return false }
    let range = CFRange(location: 0, length: sample.utf16.count)
    let actual = CTFontCreateForString(font, sample as CFString, range)
    let wanted = CTFontCreateForString(expected, sample as CFString, range)
    return CTFontCopyPostScriptName(actual) as String == CTFontCopyPostScriptName(wanted) as String
}
