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

// Rune 输出是预乘色。耳饰和光晕会延伸到 SVG 的透明区，需独立计算覆盖率。
fn layer(base: vec4<f32>, pigment: vec3<f32>, coverage: f32) -> vec4<f32> {
    let ink = rune_from_srgb(vec4<f32>(pigment, coverage));
    return ink + base * (1.0 - ink.a);
}

fn stroke_distance(q: vec2<f32>, start: vec2<f32>, end: vec2<f32>) -> f32 {
    let ab = end - start;
    return length(q - start - ab * clamp(dot(q - start, ab) / dot(ab, ab), 0.0, 1.0));
}

fn gem(base: vec4<f32>, d: vec2<f32>, radius: f32, pigment: vec3<f32>) -> vec4<f32> {
    let v = d / radius;
    let outer = length(d) - radius;
    let spec = length(v + vec2<f32>(0.33, 0.38));
    let enamel = pigment * (0.89 - 0.27 * v.y)
        + vec3<f32>(0.75, 0.66, 0.53) * (1.0 - smoothstep(0.05, 0.34, spec));
    let bezel = smoothstep(-0.94, -0.12, outer);
    return layer(base, mix(enamel, vec3<f32>(0.97, 0.75, 0.43), bezel), 1.0 - smoothstep(-0.5, 0.5, outer));
}

fn charm(base: vec4<f32>, a: vec2<f32>, joy: f32, spell: f32, near: f32) -> vec4<f32> {
    let id = i32(u_rune.params[4].x);
    var u = (a - vec2<f32>(0.698, 0.185)) * vec2<f32>(270.0, 160.0);
    if (id < 7 || abs(u.x) > 38.0 || abs(u.y) > 46.0) { return base; }
    let time = u_rune.params[3].x;
    let pat = u_rune.params[4].z;
    let s = 0.048 * sin(time * 1.65) + 0.32 * joy * sin(19.0 * pat) + near * 0.14;
    u = mat2x2<f32>(cos(s), sin(s), -sin(s), cos(s)) * u;
    let brass = vec3<f32>(0.93, 0.65, 0.27);
    var art = base;
    if (id == 7) {
        // 陶森特。卷叶、短梗和三颗葡萄。
        let v = u - vec2<f32>(4.0, -3.0);
        let f = vec2<f32>(0.8*v.x - 0.6*v.y, 0.6*v.x + 0.8*v.y);
        let leaf = length(vec2<f32>(f.x/7.9, (f.y+0.032*f.x*f.x)/3.2));
        let green = vec3<f32>(0.19, 0.46, 0.24) + vec3<f32>(0.26, 0.24, 0.08)*smoothstep(-0.35, 0.42, f.y);
        art = layer(art, green, 1.0 - smoothstep(0.85, 1.1, leaf));
        let stem = stroke_distance(u, vec2<f32>(-4.0, -5.0), vec2<f32>(0.6, 4.0));
        art = layer(art, brass, 1.0 - smoothstep(0.42, 1.22, stem));
        let grape = vec3<f32>(0.56, 0.098, 0.266) + spell*vec3<f32>(0.23, 0.04, 0.018);
        art = gem(art, u-vec2<f32>(-4.4, 3.4), 4.8, grape*0.87);
        art = gem(art, u-vec2<f32>(4.0, 3.4), 4.7, grape);
        art = gem(art, u-vec2<f32>(0.5, 10.1), 4.6, grape*0.82);
    } else if (id == 8) {
        // 联邦废土。天线指示灯发出一圈磷光。
        let cool = u_rune.params[2].rgb;
        let wave = fract(time * 0.68);
        let bulb = u - vec2<f32>(9.0, -17.0);
        let d = stroke_distance(u, vec2<f32>(1.0), vec2<f32>(9.0, -17.0));
        let wire = mix(vec3<f32>(0.11, 0.29, 0.25), brass, 1.0-smoothstep(0.0, 0.83, d));
        art = layer(art, wire, 1.0-smoothstep(1.25, 2.1, d));
        art = gem(art, u, 6.9, vec3<f32>(0.18, 0.33, 0.28));
        art = gem(art, u, 3.7, vec3<f32>(0.96, 0.35, 0.16));
        let power = 0.4 + 0.55*pow(0.5+0.5*sin(time*4.0), 6.0) + 0.43*spell;
        art = gem(art, bulb, 4.0, mix(vec3<f32>(0.03, 0.5, 0.28), cool, power));
        let ring = abs(length(bulb)-5.0-14.0*wave);
        let signal = (0.32+0.46*near)*(1.0-wave)*(1.0-smoothstep(0.24, 1.1, ring));
        art = layer(art, cool, signal + 0.38*power*exp(-0.026*dot(bulb, bulb)));
    } else if (id == 9) {
        // 庞镇。铜扣、红绳与三股流苏，穗尾比猫头晚半拍。
        let red = vec3<f32>(0.84, 0.128, 0.085);
        let t = max(0.0, u.y);
        u.x -= 0.3*t + 0.0035*t*t*sin(2.5*time-0.103*t)*(1.0+spell);
        let cord = stroke_distance(u, vec2<f32>(0.0), vec2<f32>(0.0, 16.0));
        art = layer(art, brass, 1.0-smoothstep(0.55, 1.42, cord));
        for (var i = -1; i < 2; i++) {
            let j = f32(i);
            let d = stroke_distance(u, vec2<f32>(j, 14.0), vec2<f32>(j*3.6, 32.0-abs(j)*3.0));
            art = layer(art, red*(1.0+0.2*j+0.19*spell), 1.0-smoothstep(1.12, 1.75, d));
        }
        art = gem(art, u-vec2<f32>(0.0, 12.0), 3.6, red);
        art = gem(art, u, 5.4, brass);
        art = gem(art, u, 3.9, red*0.85);
    } else if (id == 10) {
        // 巴黎。三色帽章的褶裥与双绸带。
        let v = clamp((u.y-4.0)/17.0, 0.0, 1.0);
        u.x -= v*(3.0+2.0*sin(time*2.2-1.2*v));
        let ribbon = abs(abs(u.x)-2.7-1.1*v);
        let tip = u.y+abs(ribbon)*1.27;
        let thread = select(vec3<f32>(0.9, 0.17, 0.15), vec3<f32>(0.15, 0.43, 0.8), u.x < 0.0);
        art = layer(art, thread, (1.0-smoothstep(2.1, 3.3, ribbon))*smoothstep(2.0, 3.0, u.y)
            * (1.0-smoothstep(21.0, 22.0, tip)));
        let flutes = cos(16.0*atan2(u.y, u.x));
        let r = length(u)+0.38*flutes;
        let white = mix(vec3<f32>(0.11, 0.30, 0.63), vec3<f32>(0.99, 0.93, 0.8), smoothstep(3.8, 4.6, r));
        let silk = mix(white, vec3<f32>(0.85, 0.2, 0.16), smoothstep(6.4, 7.1, r))*(0.86+0.14*flutes);
        art = layer(art, silk, 1.0-smoothstep(9.0, 10.0, r));
        art = gem(art, u, 2.7, u_rune.params[0].rgb);
    }
    return art;
}


// 仅收拢眼窝，避免闭眼时把五官、腮红或底部字标一起拉伸。
fn blink_eye(q: vec2<f32>, body: vec4<f32>, x: f32, opening: f32) -> vec4<f32> {
    let d = q - vec2<f32>(x, 0.391);
    if (abs(d.x) > 0.049 || abs(d.y) > 0.083) { return body; }
    let window = (1.0-smoothstep(0.038, 0.049, abs(d.x)))*(1.0-smoothstep(0.068, 0.083, abs(d.y)));
    let brow = rune_sample_srgb(vec2<f32>(x, 0.305)).rgb;
    let chin = rune_sample_srgb(vec2<f32>(x, 0.49)).rgb;
    let pixel = vec2<f32>(d.x, d.y/opening);
    let ellipse = length(pixel/vec2<f32>(0.04, 0.068));
    let iris = rune_sample_srgb(vec2<f32>(q.x, 0.391+pixel.y)).rgb;
    let fur = mix(mix(brow, chin, smoothstep(0.305, 0.49, q.y)), iris, 1.0-smoothstep(0.93, 1.06, ellipse));
    let blush = smoothstep(0.13, 0.20, body.r-body.g)*smoothstep(0.55, 0.66, body.r);
    return vec4<f32>(mix(body.rgb, fur, window*(1.0-blush)), body.a);
}

@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4<f32> {
    let q = input.uv;
    let warm = u_rune.params[0].rgb;
    let dark = u_rune.params[0].a > 0.5;
    let tint = u_rune.params[1].rgb;
    let cool = u_rune.params[2].rgb;
    let light = u_rune.params[3];
    let time = light.x;
    let id = i32(u_rune.params[4].x);
    let spell = scene_glow(id, u_rune.params[4].y);
    let pat = u_rune.params[4].z;
    let m = light.yz - vec2<f32>(0.5, 0.38);
    let near = light.w * (1.0-smoothstep(0.23, 0.56, length(m*vec2<f32>(1.65, 1.0))));
    let head = 1.0 - smoothstep(0.611, 0.665, q.y);
    let joy = exp(-4.3*pat);
    let bob = 0.004*(1.0-cos(time*1.65))+0.049*joy*sin(15.0*pat);
    let lean = near * m.x;
    let a = q + head*vec2<f32>(-0.013*lean, bob+0.007*near+0.014*lean*(q.x-0.5));
    var body = rune_sample_srgb(a);
    let phase = time % 4.8;
    let blink = max(smoothstep(1.05, 1.12, phase)*(1.0-smoothstep(1.16, 1.27, phase)),
        smoothstep(0.0, 0.09, pat)*(1.0-smoothstep(0.34, 0.52, pat)));
    if (blink > 0.002) {
        body = blink_eye(a, body, 0.408, 1.0-0.91*blink);
        body = blink_eye(a, body, 0.589, 1.0-0.91*blink);
    }
    let blue = smoothstep(0.035, 0.18, body.b-body.r)*smoothstep(0.01, 0.075, body.g-body.r);
    var prism = mix(cool, warm, smoothstep(0.22, 0.78, a.x));
    let shaft = a.x+0.19*a.y-(0.61+0.31*sin(0.82*time));
    let shine = exp(-88.0*shaft*shaft);
    let lamp = (light.yz-a)*vec2<f32>(1.69, 1.0);
    let spotlight = near*exp(-17.0*dot(lamp, lamp));
    let edge = max(0.0, body.a-rune_sample(a-vec2<f32>(0.004, 0.007)).a);
    var coat = smoothstep(0.72, 0.97, body.r)*(1.0-blue);
    var paint = body.rgb;
    if (dark) {
        coat = smoothstep(0.25, 0.34, body.r)*(1.0-smoothstep(0.47, 0.54, body.r))
            * smoothstep(0.01, 0.04, body.b-body.r);
        paint = mix(paint, vec3<f32>(0.255, 0.334, 0.418), coat*0.64);
        paint = mix(paint, mix(warm, vec3<f32>(1.0), 0.65), 0.75*smoothstep(0.666, 0.696, a.y));
        prism = mix(cool, tint, smoothstep(0.4, 0.72, a.x)*0.95);
    } else {
        paint = mix(paint, tint, 0.29*smoothstep(0.666, 0.696, a.y));
    }
    paint = mix(paint, mix(cool, tint, 0.23+0.38*spell), blue*0.66);
    paint += prism*coat*(0.044*shine+0.092*spotlight+0.044*spell);
    paint = mix(paint, mix(prism, vec3<f32>(1.0), 0.37), edge*0.84*head);
    let cheek = max(0.0, paint.r-paint.g)*smoothstep(0.52, 0.63, paint.r);
    paint += vec3<f32>(0.24, 0.026, 0.025)*cheek*joy;

    // 只在字标下方取倒影。边缘渐隐给独立元素留下透明边界。
    let dist = length((q-vec2<f32>(0.5, 0.496))*vec2<f32>(2.52, 1.42));
    let wash = (1.0-smoothstep(0.18, 0.80, dist))*(0.56+0.07*shine+0.13*near);
    let under = 1.0-smoothstep(0.08, 0.18, abs(q.y-0.788));
    var paper = u_rune.params[6].rgb;
    if (id == 7) {
        paper = mix(paper, vec3<f32>(0.28, 0.085, 0.1), spell*under);
        paint = mix(paint, vec3<f32>(1.0, 0.91, 0.71), spell*smoothstep(0.66, 0.679, a.y));
    }
    let fade = smoothstep(0.0, 0.10, min(q.y, 1.0-q.y));
    var base = layer(vec4<f32>(0.0), paper, min(0.74, wash*(1.0+0.68*under))*fade);
    let shadow = (q-vec2<f32>(0.5, 0.936))/vec2<f32>(0.238, 0.018);
    base = layer(base, tint, 0.23*exp(-dot(shadow, shadow)));
    if (q.y > 0.925 && q.y < 1.0) {
        let h = q.y-0.925;
        let reflected = rune_sample_srgb(vec2<f32>(q.x+0.004*sin(h*60.0+time*2.0), 0.925-4.45*h));
        base = layer(base, mix(reflected.rgb, prism, 0.45), reflected.a*0.24*(1.0-smoothstep(0.006, 0.073, h)));
    }
    return charm(layer(base, paint, body.a), a, joy, spell, near);
}
