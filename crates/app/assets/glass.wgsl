// 动效相位由宿主计时。无背景时只保留基础姿态和指针反馈。
fn scene_glow(id: i32, age: f32) -> f32 {
    if (id < 0) { return 0.0; }
    var timing = vec3<f32>(0.55, 3.35, 4.8);
    if (id == 7) { timing = vec3<f32>(1.56, 4.92, 7.32); }
    if (id == 8) { timing = vec3<f32>(1.24, 4.28, 6.30); }
    if (id == 9) { timing = vec3<f32>(0.16, 1.65, 2.83); }
    if (id == 10) { timing = vec3<f32>(0.23, 5.30, 5.53); }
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
    var base = rune_sample(q);
    let id = i32(u_rune.params[4].x);
    if (id < 0) { return base; }
    let outer = u_rune.params[5].y > 0.5;
    // 外托盘在编辑区下方留空，避免相叠的两层纸色几乎完全遮住背后的风景。
    let card = u_rune.params[8];
    if (outer && card.z > 0.0 && card.w > 0.0) {
        let card_uv = (q*u_rune.size-card.xy)/card.zw;
        let mask = border_distance(card_uv, card.zw, min(23.0, min(card.z, card.w)*0.5));
        if (mask < -1.5) { return vec4<f32>(0.0); }
        base *= smoothstep(-1.5, -0.5, mask);
    }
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
    let spell = scene_glow(id, egg);
    // 视口归一化指针经当前面板的仿射变换得到局部坐标。框外高光按真实距离衰减。
    let viewport_to_panel = u_rune.params[7];
    let mouse = light.yz*viewport_to_panel.xy + viewport_to_panel.zw;
    let delta = (q-mouse)*u_rune.size;
    let beam = light.w*exp(-0.000063*dot(delta, delta));
    let kick = exp(-3.5*pulse);
    let swell = sin(0.67*time+5.0*q.x-0.91*q.y);
    let path = 1.6*fract(0.116*time)-0.30;
    let wave = q.x+0.065*q.y;
    var glimmer = 0.4+0.24*swell+0.18*sin(2.3*time-4.0*wave);
    var energy = mix(warm, cool, smoothstep(0.1, 0.91, wave));
    if (id == 7) {
        // 叶隙投影和酒红色内沿。
        let caustic = sin(16.0*wave+time+2.0*swell)*sin(9.0*wave-0.84*time+0.77*q.y);
        glimmer = 0.5+0.24*swell+0.23*caustic;
        energy = mix(cool, mix(warm, tint, 0.28+0.46*spell), smoothstep(0.13, 0.60, q.x+0.26*caustic));
    } else if (id == 8) {
        // 荧光扫描与棚灯同步。顶部刻度只落在边框内。
        let live = exp(-8.0*abs(egg-1.6)) + exp(-7.0*abs(egg-3.2));
        let ticks = smoothstep(0.67, 0.73, fract(q.x*u_rune.size.x/8.0));
        glimmer = 0.22+0.58*exp(-26.0*abs(wave-path))+0.14*swell+0.72*live;
        glimmer += 0.22*ticks*(1.0-smoothstep(1.0, 4.0, q.y*u_rune.size.y));
        energy = mix(tint, cool, clamp(0.19+glimmer+spell*0.44, 0.0, 1.0));
    } else if (id == 9) {
        // 冷钢左缘和灯火右缘之间闪过一次刀光。
        let slash = exp(-47.0*abs(wave-(1.23-egg*0.89)));
        glimmer = 0.43+0.29*swell+0.09*sin(time*3.2+q.x*5.0)+0.99*slash;
        energy = mix(cool, mix(warm, tint, 0.72), smoothstep(0.28, 0.90, q.x+0.075*swell));
    } else if (id == 10) {
        let ray = exp(-27.0*abs(wave-path+0.011*swell));
        glimmer = 0.35+0.2*swell+0.5*ray;
        energy = mix(mix(warm, tint, 0.3), cool, smoothstep(0.2, 0.86, wave+0.2*ray));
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
    // Rune 在底色下绘制一像素的聚焦描边，边缘只叠加反光，保留其可见度。
    let border = 1.0-smoothstep(-1.4, -0.55, d);
    return film + base*(border*(1.0-film.a));
}
