import Foundation
import Metal

enum ArtShader {
    static func pipeline(device: MTLDevice, directory: URL) throws -> MTLRenderPipelineState {
        let source = try String(contentsOf: directory.appendingPathComponent("catboy.wgsl"), encoding: .utf8)
        let library = try device.makeLibrary(source: Self.bridge(source), options: nil)
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.label = "catboy"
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
        rewrite(#"\bf32\b"#, "float")
        rewrite(#"@fragment\s*"#, "")
        rewrite(#"fn (\w+)\(([^)]*)\)\s*->\s*(?:@location\(0\)\s*)?(\w+)"#, "$3 $1($2)")
        rewrite(#"(\w+):\s*(\w+)"#, "$2 $1")
        rewrite(#"\blet\b"#, "const auto")
        rewrite(#"\bvar\b"#, "auto")
        rewrite(#"(\w+)\s*%\s*([0-9.]+)"#, "fmod($1, $2)")
        return """
        #include <metal_stdlib>
        using namespace metal;
        struct Uniforms {
            float4 params[\(ArtFrame.parameterCount)];
            float2 size;
            float2 pixel_size;
        };
        struct RuneShaderIn { float2 uv; };
        constexpr sampler s_src(filter::linear, address::clamp_to_edge);
        // Both decoded images and the drawable store premultiplied sRGB channels.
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
