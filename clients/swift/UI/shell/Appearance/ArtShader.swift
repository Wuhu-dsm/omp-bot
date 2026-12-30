import Foundation
import Metal
import OmpClient

enum ArtShader: Hashable {
    case catboy, glass, scenery(DesktopTheme.Scene)

    var rawValue: String {
        switch self {
        case .catboy: "catboy"
        case .glass: "glass"
        case .scenery(let scene): scene.rawValue
        }
    }

    private var sources: [String] {
        switch self {
        case .glass, .catboy: return [rawValue]
        case .scenery: return ["scenery/base", "scrim", "scenery/\(rawValue)", "scenery/finish"]
        }
    }

    func pipeline(device: MTLDevice, directory: URL) throws -> MTLRenderPipelineState {
        let source = try sources.map {
            try String(contentsOf: directory.appendingPathComponent("\($0).wgsl"), encoding: .utf8)
        }.joined(separator: "\n")
        let library = try device.makeLibrary(source: Self.bridge(source), options: nil)
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.label = rawValue
        descriptor.vertexFunction = library.makeFunction(name: "fullscreen")
        descriptor.fragmentFunction = library.makeFunction(name: "draw")
        descriptor.colorAttachments[0].pixelFormat = .bgra8Unorm
        return try device.makeRenderPipelineState(descriptor: descriptor)
    }

    private static func bridge(_ source: String) -> String {
        var body = source
        func rewrite(_ pattern: String, _ replacement: String) {
            body = body.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
        }
        rewrite(#"//[^\n]*"#, "")
        rewrite(#"vec(\d)<f32>"#, "float$1")
        rewrite(#"mat(\dx\d)<f32>"#, "float$1")
        rewrite(#"\bf32\b"#, "float")
        rewrite(#"\bi32\b"#, "int")
        rewrite(#"@fragment\s*"#, "")
        rewrite(#"fn (\w+)\(([^)]*)\)\s*->\s*(?:@location\(0\)\s*)?(\w+)"#, "$3 $1($2)")
        rewrite(#"var<private>\s+"#, "")
        rewrite(#"(\w+):\s*(\w+)"#, "$2 $1")
        rewrite(#"const (\w+) = (float\d)\("#, "$2 $1 = $2(")
        rewrite(#"\blet\b"#, "const auto")
        rewrite(#"\bvar\b"#, "auto")
        rewrite(#"(\w+)\s*%\s*([0-9.]+)"#, "fmod($1, $2)")
        rewrite(#"u_rune\.tex\[(\d)\]\.atlas_uv"#, "extent(t_tex$1)")
        rewrite(#"\bselect\("#, "choose(")
        return """
        #include <metal_stdlib>
        using namespace metal;
        struct Uniforms {
            float4 params[\(ArtFrame.parameterCount)];
            float2 size;
            float2 pixel_size;
        };
        struct RuneShaderIn { float2 uv; };
        constexpr sampler s_src(filter::linear, mip_filter::linear, address::clamp_to_edge);
        template <typename T> T choose(T a, T b, bool flag) { return flag ? b : a; }
        uint2 textureDimensions(texture2d<float> tex, int level) {
            return uint2(tex.get_width(level), tex.get_height(level));
        }
        float4 extent(texture2d<float> tex) { return float4(0, 0, float2(textureDimensions(tex, 0))); }
        float4 textureSampleLevel(texture2d<float> tex, sampler s, float2 p, float lod) {
            return tex.sample(s, p, level(lod));
        }
        // Both decoded images and the drawable store premultiplied sRGB channels.
        float3 rune_linear_to_srgb(float3 color) { return color; }
        float4 rune_from_srgb(float4 c) { return float4(c.rgb * c.a, c.a); }
        struct Effect {
            constant Uniforms &u_rune;
            texture2d<float> t_tex0;
            float4 rune_sample(float2 uv) { return t_tex0.sample(s_src, uv); }
            float4 rune_sample_srgb(float2 uv) {
                float4 c = rune_sample(uv);
                return float4(c.rgb / max(c.a, 0.0001), c.a);
            }
            \(body)
        };
        vertex float4 fullscreen(uint i [[vertex_id]]) {
            return float4(i == 1 ? 3 : -1, i == 2 ? 3 : -1, 0, 1);
        }
        fragment float4 draw(float4 p [[position]], constant Uniforms &u [[buffer(0)]],
                             texture2d<float> art [[texture(0)]]) {
            Effect effect{u,art};
            return effect.fs_main(RuneShaderIn{p.xy / u.pixel_size});
        }
        """
    }
}
