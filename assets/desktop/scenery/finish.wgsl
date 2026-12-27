@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4<f32> {
    classic = i32(u_rune.params[0].x);
    time = u_rune.params[0].y;
    hover = u_rune.params[0].z;
    egg = u_rune.params[0].w;
    crop = u_rune.params[1];
    crop.z += u_rune.params[3].w;
    pointer = u_rune.params[2].xy * crop.xy + crop.zw;
    click = vec3<f32>(u_rune.params[2].zw, u_rune.params[3].x);
    aspect = u_rune.params[3].y;
    resolution = u_rune.pixel_size;
    let uv = input.uv*crop.xy+crop.zw;
    let first = u_rune.tex[0].atlas_uv;
    if (first.z < 1.0 || first.w < 1.0) { return rune_sample(input.uv); }
    var color = paint(uv, scene(uv));
    let fade = u_rune.params[3].z;
    let old = u_rune.tex[1].atlas_uv;
    if (fade < 0.32 && old.z > 0.0 && old.w > 0.0) {
        let prev = u_rune.params[6];
        let q = input.uv * prev.xy + prev.zw;
        let p = vec2<f32>(1.0-abs(1.0-q.x), q.y);
        let tc = (old.xy + clamp(p*old.zw, vec2<f32>(0.5), old.zw-0.5)) / vec2<f32>(textureDimensions(t_tex1,0));
        let last = rune_linear_to_srgb(textureSampleLevel(t_tex1,s_src,tc,0.0).rgb);
        color = mix(last, color, smoothstep(0.0,0.32,fade));
    }
    let rgb = reading_light(input.uv,color);
    return rune_from_srgb(vec4<f32>(clamp(rgb,vec3<f32>(0.0),vec3<f32>(1.0)),1.0));
}
