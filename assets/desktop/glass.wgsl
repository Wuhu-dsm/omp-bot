// 动效相位由宿主计时。无背景时只保留基础姿态和指针反馈。
fn scene_glow(age: f32) -> f32 {
    let timing = u_rune.params[8].xyz;
    if (timing.x <= 0.0) { return 0.0; }
    return smoothstep(0.0, timing.x, age) * (1.0 - smoothstep(timing.y, timing.z, age));
}

// 几何以逻辑像素计算，缩放时不改变圆角半径、刻度间隔和光斑大小。
fn border_distance(q: vec2<f32>, size: vec2<f32>, r: f32) -> f32 {
    let p = (abs(q-0.5) - 0.5)*size + r;
    return length(max(p, vec2<f32>(0.0))) + min(max(p.x, p.y), 0.0) - r;
}

// 玻璃底色和背后模糊由宿主保留。此层只模拟反射、磨砂散射与边沿高光。
@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4<f32> {
    let q = input.uv;
    let base = rune_sample(q);
    if (u_rune.params[4].x < 0.5) { return base; }
    let outer = u_rune.params[5].y > 0.5;
    let radius = min(select(23.0, 26.0, outer), min(u_rune.size.x, u_rune.size.y)*0.5);
    let d = border_distance(q, u_rune.size, radius);
    if (d > 1.0 || d < -25.0) { return base; }

    let warm = u_rune.params[0].rgb;
    let dark = u_rune.params[0].a > 0.5;
    let tint = u_rune.params[1].rgb;
    let cool = u_rune.params[2].rgb;
    let light = u_rune.params[3];
    let time = light.x;
    let egg = u_rune.params[4].y;
    let pulse = u_rune.params[4].w;
    let focus = u_rune.params[5].x;
    let spell = scene_glow(egg);
    // 视口归一化指针经当前面板的仿射变换得到局部坐标。框外高光按真实距离衰减。
    let viewport_to_panel = u_rune.params[7];
    let mouse = light.yz*viewport_to_panel.xy + viewport_to_panel.zw;
    let delta = (q-mouse)*u_rune.size;
    let beam = light.w*exp(-0.000063*dot(delta, delta));
    let kick = exp(-3.5*pulse);
    let swell = sin(0.67*time+5.0*q.x-0.91*q.y);
    let wave = q.x+0.065*q.y;
    var glimmer = 0.0;
    var energy = vec3<f32>(0.0);
    if (!dark) {
        // 叶隙投影和酒红色内沿。
        let caustic = sin(16.0*wave+time+2.0*swell)*sin(9.0*wave-0.84*time+0.77*q.y);
        glimmer = 0.5+0.24*swell+0.23*caustic;
        energy = mix(cool, mix(warm, tint, 0.28+0.46*spell), smoothstep(0.13, 0.60, q.x+0.26*caustic));
    } else {
        // 冷钢左缘和灯火右缘之间闪过一次刀光。
        let slash = exp(-47.0*abs(wave-(1.23-egg*0.89)));
        glimmer = 0.43+0.29*swell+0.09*sin(time*3.2+q.x*5.0)+0.99*slash;
        energy = mix(cool, mix(warm, tint, 0.72), smoothstep(0.28, 0.90, q.x+0.075*swell));
    }

    let shine = 0.16+0.57*beam+0.29*focus+0.28*kick+0.3*spell;
    let rim = select(0.75*exp(-0.67*abs(d)), exp(-0.60*abs(d)), outer);
    let trace = select(0.76*exp(-0.12*abs(d)), exp(-0.13*abs(d)), outer);
    let inner = 1.0-smoothstep(-0.75, 0.25, d);
    let edge = mix(energy, vec3<f32>(1.0), min(1.0, 0.30+0.38*glimmer));
    let fresnel = rim*(0.14+0.29*glimmer+0.48*beam+0.4*kick+0.23*spell);
    let scatter = 0.045+0.047*glimmer+0.074*spell+0.075*beam+0.06*kick;
    let spill = exp(-0.16*abs(d))*shine*(0.03+0.083*glimmer);
    let reflection = trace*(scatter*select(1.0-0.72*inner, 1.0, outer)
        + select(0.0, (0.037+0.055*glimmer)*shine, dark)) + spill;
    let glaze = rune_from_srgb(vec4<f32>(energy, reflection));
    let highlight = rune_from_srgb(vec4<f32>(edge, fresnel));
    let reflection_layer = highlight + glaze*(1.0-highlight.a);
    let coverage = smoothstep(-25.0, -12.0, d)*(1.0-smoothstep(-0.6, 0.5, d));
    let film = reflection_layer*coverage;
    // Single outer glint. The host supplies the glass and the focus shadow.
    return film*mix(0.19, 0.38, focus);
}
