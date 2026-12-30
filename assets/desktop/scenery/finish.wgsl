@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4<f32> {
    time = u_rune.params[0].y;
    hover = u_rune.params[0].z;
    egg = u_rune.params[0].w;
    crop = u_rune.params[1];
    pointer = u_rune.params[2].xy * crop.xy + crop.zw;
    click = vec3<f32>(u_rune.params[2].zw, u_rune.params[3].x);
    aspect = u_rune.params[3].y;
    resolution = u_rune.pixel_size;
    let uv = input.uv*crop.xy+crop.zw;
    let first = u_rune.tex[0].atlas_uv;
    if (first.z < 1.0 || first.w < 1.0) { return rune_sample(input.uv); }
    let color = paint(uv, scene(uv));
    let rgb = reading_light(input.uv,color);
    return rune_from_srgb(vec4<f32>(clamp(rgb,vec3<f32>(0.0),vec3<f32>(1.0)),1.0));
}
