@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4<f32> {
    let base = rune_sample(input.uv);
    let curve = u_rune.params[0];
    let d = (input.uv - vec2<f32>(0.52, 0.24)) / vec2<f32>(0.90, curve.w);
    let r = clamp(length(d), 0.0, 1.0);
    let alpha = mix(
        mix(curve.x, curve.y, smoothstep(0.0, 0.56, r)),
        curve.z,
        smoothstep(0.56, 1.0, r)
    );
    let rgb = select(vec3<f32>(0.0), base.rgb / base.a, base.a > 0.001);
    return vec4<f32>(rgb * alpha, alpha);
}
