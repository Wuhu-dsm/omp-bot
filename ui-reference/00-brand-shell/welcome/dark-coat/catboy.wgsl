// Rune 把原始矢量纹理作为元素输入。暖色五官和深浅字标保留底色。
fn over(top: vec4<f32>, bottom: vec4<f32>) -> vec4<f32> {
    return top + bottom * (1.0 - top.a);
}

// 只压缩眼睛的采样范围。用轮廓内的毛色盖住露出的部分，腮红保持原位。
fn blink_eye(uv: vec2<f32>, body: vec4<f32>, center_x: f32, opening: f32) -> vec4<f32> {
    let delta = uv - vec2<f32>(center_x, 0.391);
    let window = (1.0 - smoothstep(0.039, 0.052, abs(delta.x)))
        * (1.0 - smoothstep(0.068, 0.091, abs(delta.y)));
    if (window <= 0.0) {
        return body;
    }
    let brow = rune_sample_srgb(vec2<f32>(center_x, 0.305)).rgb;
    let chin = rune_sample_srgb(vec2<f32>(center_x, 0.49)).rgb;
    let coat = mix(brow, chin, smoothstep(0.305, 0.49, uv.y));
    let eye_y = delta.y / opening;
    let ellipse = length(vec2<f32>(delta.x / 0.041, eye_y / 0.069));
    var eye = coat;
    if (ellipse < 1.06) {
        let ink = rune_sample_srgb(vec2<f32>(uv.x, 0.391 + eye_y)).rgb;
        let iris = rune_sample_srgb(vec2<f32>(center_x, 0.391)).rgb;
        let lid = mix(iris, ink, smoothstep(0.13, 0.25, opening));
        eye = mix(coat, lid, 1.0 - smoothstep(0.94, 1.06, ellipse));
    }
    let blush = smoothstep(0.13, 0.20, body.r - body.g) * smoothstep(0.55, 0.66, body.r);
    return vec4<f32>(mix(body.rgb, eye, window * (1.0 - blush)), body.a);
}

@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4<f32> {
    let uv = input.uv;
    let warm = u_rune.params[0];
    let middle = u_rune.params[1];
    let cool = u_rune.params[2].rgb;
    let light = u_rune.params[3];
    let time = light.x;
    let head = 1.0 - smoothstep(0.615, 0.666, uv.y);
    let breath = 0.004 * (1.0 - cos(time * 1.65));
    let lean = (light.y - 0.5) * light.w;
    let lift = breath + 0.007 * light.w + 0.014 * lean * (uv.x - 0.5);
    let art_uv = uv + head * vec2<f32>(-0.013 * lean, lift);

    let phase = time % 4.8;
    let blink = smoothstep(1.05, 1.12, phase) * (1.0 - smoothstep(1.16, 1.27, phase));
    let opening = 1.0 - 0.91 * blink;
    var body = rune_sample_srgb(art_uv);
    if (blink > 0.001) {
        body = blink_eye(art_uv, body, 0.408, opening);
        body = blink_eye(art_uv, body, 0.589, opening);
    }
    let aspect = vec2<f32>(540.0 / 320.0, 1.0);
    let atmosphere = mix(warm.rgb, cool, smoothstep(0.22, 0.78, uv.x));
    let sweep = (uv.x + 0.23 * uv.y - (0.56 + 0.30 * sin(time * 0.82))) / 0.12;
    let sheen = exp(-sweep * sweep);
    let pointer = (uv - light.yz) * aspect;
    let spotlight = light.w * exp(-18.0 * dot(pointer, pointer));
    let tuft = smoothstep(0.02, 0.18, body.b - body.r)
        * mix(1.0, smoothstep(0.01, 0.075, body.g - body.r), warm.a);
    let cream_coat = smoothstep(0.70, 0.96, body.r) * (1.0 - tuft);
    // 暗色毛发的红绿差和蓝红差均为正，区分于刘海、腮红和眼睛。
    let slate_coat = smoothstep(0.26, 0.34, body.r) * (1.0 - smoothstep(0.46, 0.54, body.r))
        * smoothstep(0.008, 0.029, body.r - body.g) * smoothstep(0.012, 0.044, body.b - body.r);
    let coat = mix(cream_coat, slate_coat, warm.a);
    let prism = mix(middle.rgb, atmosphere, 0.52);
    let tuft_ink = mix(prism, mix(vec3<f32>(0.91, 0.95, 1.0), vec3<f32>(0.53, 0.57, 0.71), warm.a), 0.42);
    let blue = mix(body.rgb, tuft_ink, tuft * (0.12 + middle.a * 0.28 + 0.08 * spotlight));
    let coat_light = mix(
        mix(prism, vec3<f32>(1.0, 0.98, 0.93), 0.70),
        mix(prism, vec3<f32>(0.33, 0.29, 0.39), 0.78),
        warm.a
    );
    var paint = mix(blue, coat_light, coat * (0.032 * sheen + 0.11 * spotlight + 0.16 * middle.a * warm.a));

    // 光晕在画布边缘自然消失，深色下保留低亮度的环境光。
    let radius = length((uv - vec2<f32>(0.5, 0.48)) * vec2<f32>(2.65, 1.43));
    let vignette = smoothstep(0.0, 0.14, uv.y) * (1.0 - smoothstep(0.87, 1.0, uv.y));
    let halo = (1.0 - smoothstep(0.20, 0.91, radius)) * vignette * mix(0.09, 0.13, warm.a);
    let halo_color = rune_from_srgb(vec4<f32>(atmosphere, halo * (0.76 + 0.24 * sheen)));
    let floor = 0.925;
    let depth = uv.y - floor;
    let floor_distance = vec2<f32>((uv.x - 0.5) / 0.26, (depth - 0.008) / 0.021);
    let contact = exp(-dot(floor_distance, floor_distance));
    let floor_color = rune_from_srgb(vec4<f32>(prism, contact * mix(0.13, 0.19, warm.a)));
    var reflection = vec4<f32>(0.0);
    if (depth > 0.0) {
        let ripple = 0.005 * sin(66.0 * depth + time * 2.0) * smoothstep(0.0, 0.055, depth);
        let reflected = rune_sample_srgb(vec2<f32>(uv.x + ripple, floor - depth * 4.4));
        let opacity = reflected.a * (1.0 - smoothstep(0.007, 0.072, depth)) * 0.17;
        reflection = rune_from_srgb(vec4<f32>(mix(reflected.rgb, prism, 0.53), opacity));
    }
    var shade = vec4<f32>(0.0);
    if (warm.a > 0.5) {
        let rim = max(0.0, body.a - rune_sample(art_uv - vec2<f32>(0.003, 0.005)).a);
        let edge_light = mix(vec3<f32>(0.58, 0.53, 0.65), prism, 0.25);
        paint = mix(paint, edge_light, rim * head * 0.51);
        let shadow_uv = art_uv - vec2<f32>(0.0, 0.010);
        let near = rune_sample(shadow_uv - vec2<f32>(0.005, 0.0)).a;
        let far = rune_sample(shadow_uv + vec2<f32>(0.005, 0.0)).a;
        shade = rune_from_srgb(vec4<f32>(0.05, 0.035, 0.045, 0.15 * (near + far)));
    }
    let light_pool = over(reflection, over(floor_color, halo_color));
    return over(rune_from_srgb(vec4<f32>(paint, body.a)), over(shade, light_pool));
}
