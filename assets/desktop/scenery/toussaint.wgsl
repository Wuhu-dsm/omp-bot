// 陶森特。风穿葡萄藤，湖面映出港灯，暮色时蝠群掠过鲍克兰。
// 距离统一按原画高度计。塔尖、湖岸和藤架跟随取景裁切。
fn metric(v: vec2<f32>) -> vec2<f32> {
    return v * vec2<f32>(aspect, 1.0);
}

fn pool(v: vec2<f32>) -> f32 {
    let falloff = max(0.0, 1.0 - dot(v, v));
    return falloff * falloff;
}

fn glint(v: vec2<f32>, radius: f32) -> f32 {
    let d = abs(v) / radius;
    let halo = 1.0 / (1.0 + 12.0 * dot(d, d));
    let beam = max(0.0, 1.0 - min(d.x, d.y)*24.0) * pool(d*vec2<f32>(0.7, 1.0));
    return 1.65*halo*halo + beam;
}

// 一阵风卷起前景花瓣。用局部弯折和翻面让绯红花瓣在逆光中透出金边。
fn poppies(baseColor: vec3<f32>, d: vec2<f32>, t: f32, pixel: f32) -> vec3<f32> {
    var rgb = baseColor;
    let wind = vec2<f32>(0.084*t*t - 0.024*t, 0.088*t*t - 0.245*t);
    let p = d - wind;
    if (abs(p.x) <= 0.31 && abs(p.y) <= 0.22) {
        let spread = 1.0 - exp(-3.8*t);
        let life = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(1.56, 2.75, t));
        for (var i = 0; i < 7; i++) {
            let seed = f32(i);
            let angle = seed * 2.39996 + 0.54*t;
            let depth = fract(seed*0.391 + 0.08);
            let axis = vec2<f32>(cos(angle), sin(angle));
            let lift = vec2<f32>(0.034*sin(t*4.0 + seed), 0.043*cos(t*3.0 + angle));
            let center = spread * (axis * (0.08 + 0.14*depth) * vec2<f32>(1.0, 0.75) + lift);
            let q = p - center;
            let size = (0.008 + 0.008*depth) * (1.0 + 0.25*t);
            if (dot(q, q) > 4.0*size*size) { continue; }
            let roll = 1.7*t + angle + 0.7*sin(4.0*t + seed);
            let tilt = sin(4.5*t + angle);
            let a = vec2<f32>(cos(roll), sin(roll));
            var f = vec2<f32>(dot(q, a), dot(q, vec2<f32>(-a.y, a.x))) / size;
            let thickness = 0.19 + 0.58*abs(tilt);
            f.y = (f.y + 0.33*f.x*f.x - 0.13) / thickness;
            f.x *= 1.0 + 0.32*clamp(f.y, -1.0, 1.0);
            let ridge = cos(7.0*f.x + 0.6*f.y);
            let edge = length(f) - 0.91 + 0.068*ridge;
            let aa = 0.78*pixel / (size*thickness);
            let alpha = 1.0 - smoothstep(-aa, aa, edge);
            let light = clamp(0.51 - 0.37*f.y + 0.25*tilt + 0.053*ridge, 0.0, 1.0);
            var ink = mix(vec3<f32>(0.43, 0.034, 0.086), vec3<f32>(1.0, 0.26, 0.08), light);
            ink += vec3<f32>(0.19, 0.22, 0.06)*smoothstep(-0.28, 0.08, edge);
            rgb = mix(rgb, ink, life * alpha);
        }
    }
    return rgb;
}

// 翼尖滞后于翼根。膜翼下缘两段内凹，振翅时收起并斜掠塔楼上方。
fn bat(q: vec2<f32>, phase: f32, aa: f32) -> f32 {
    let x = abs(q.x);
    let fold = sin(phase - 0.88*x);
    let crest = x * (0.16 + 0.65*fold) + 0.135*sin(3.14*x);
    let scallop = abs(fract(x*2.0 + 0.11) - 0.5);
    let width = (0.18 + 0.41*scallop*scallop) * (1.0 - x*x) * (0.85 + 0.25*fold);
    let wing = max(x - 1.0, abs(q.y + crest) - width);
    let body = length(q*vec2<f32>(1.0, 0.49)) - 0.135;
    return 1.0 - smoothstep(-aa, aa, min(wing, body));
}

fn duskFlight(baseColor: vec3<f32>, uv: vec2<f32>, t: f32, pixel: f32) -> vec3<f32> {
    var rgb = baseColor;
    let u = (t - 0.56) / 4.92;
    let x = 0.79 - u*(0.5 + 0.42*u);
    let y = 0.31 - 0.125*sin(3.14*u) - 0.062*u;
    let p = metric(uv - vec2<f32>(x, y));
    if (abs(p.x) <= 0.31 && abs(p.y) <= 0.17) {
        let spread = smoothstep(0.0, 0.34, u);
        for (var i = 0; i < 12; i++) {
            let seed = f32(i);
            let z = fract(0.4142*seed + 0.07);
            let band = fract(seed*0.618);
            let trail = 0.44 * (band - 0.52);
            let arc = (z - 0.5)*0.12 + 0.035*sin(4.0*t + seed) + 0.08*trail;
            var q = p - vec2<f32>(trail, arc)*spread;
            let size = (0.007 + 0.024*z*z)*(0.26 + 0.87*smoothstep(0.04, 0.48, u));
            if (dot(q, q) > 2.2*size*size) { continue; }
            let angle = 0.34*cos(3.7*t + seed) + 0.27*cos(3.14*u);
            let a = vec2<f32>(cos(angle), sin(angle));
            q = vec2<f32>(dot(q, a), dot(q, vec2<f32>(-a.y, a.x))) / size;
            let opacity = bat(q, seed + t*(14.0 + 6.5*z), 0.76*pixel/size);
            rgb = mix(rgb, vec3<f32>(0.102, 0.035, 0.102), opacity*(0.67 + 0.32*z)*smoothstep(0.0, 0.11, u));
        }
    }
    return rgb;
}

// 从拱廊到港口渐次点灯。用原画像素定位，光芯只照亮画中的暗窗。
fn lantern(p: vec2<f32>, x: f32, y: f32, dark: f32) -> f32 {
    let d = p - vec2<f32>(x, y);
    let core = pool(d / vec2<f32>(4.8, 8.2)) * dark;
    let halo = pool(d / 17.0);
    let light = 0.94 + 0.06*sin(time*5.3 + x);
    return (core + 0.21*halo)*light;
}

fn paint(uv: vec2<f32>, col: vec3<f32>) -> vec3<f32> {
    let pixel = max(fwidth(uv.y), 0.00001);
    let t = time;
    let x = uv.x;
    let y = uv.y;
    let dusk = smoothstep(0.0, 1.56, egg) * (1.0 - smoothstep(4.92, 7.32, egg));
    let mouse = metric(uv - pointer);
    let tap = metric(uv - click.xy);
    let bounce = click.z;
    let proximity = hover * pool(mouse/0.217);
    let hit = 1.0 - smoothstep(0.04, 1.6, bounce);
    let forward = length(tap) - 0.42*bounce;
    let ring = hit * pool(vec2<f32>(forward/0.082, 0.0));

    // 云沿两翼缓行，远山、塔楼与柏树轮廓保持静止。
    let cloudLine = 0.10 + 0.24*smoothstep(0.145, 0.215, x) - 0.18*smoothstep(0.59, 0.784, x)
                    + 0.16*smoothstep(0.837, 0.926, x);
    let drift = (1.0 - smoothstep(cloudLine - 0.084, cloudLine, y));
    var offset = vec2<f32>(0.013*drift*sin(t*0.126 + y*4.1), 0.0);

    // 近藤、远田用不同的风速与振幅。整枝位移，不单独扭动绿色像素。
    let vine = (1.0 - smoothstep(0.046, 0.127, x - 0.154*y*y))
               * smoothstep(0.05, 0.13, y);
    let rows = smoothstep(0.70, 0.92, y) * smoothstep(0.09, 0.35, col.g - col.b);
    let gust = sin(17.0*x + 9.6*y - 1.74*t + 0.46*sin(6.2*y - 0.52*t));
    let flutter = sin(49.0*x + 28.0*y - 3.55*t);
    let breeze = gust + 0.37*flutter + 2.8*ring + 2.3*proximity;
    offset += vec2<f32>(1.0, -0.43) * (0.00183*vine + 0.00065*rows) * breeze;

    // 湖面上界取港口码头下沿，下界沿前景山坡收窄。高光沿原画的反射带闪烁。
    let farBank = 0.601 + 0.059*smoothstep(0.44, 0.91, x);
    let nearBank = 0.776 - 0.89*(x - 0.58)*(x - 0.58);
    var lake = smoothstep(farBank, farBank + 0.009, y) * (1.0 - smoothstep(nearBank - 0.02, nearBank, y))
               * smoothstep(0.19, 0.25, x) * (1.0 - smoothstep(0.87, 0.92, x));
    lake *= smoothstep(-0.09, 0.08, col.b - col.r) + 0.55*smoothstep(0.86, 0.99, col.r)*smoothstep(0.74, 0.92, col.g);
    lake = min(1.0, lake);
    let summer = 0.5 + 0.5*sin(x*11.0 + y*6.4 - 0.57*t + 0.36*sin(12.0*y + 0.5*t));
    var glitter = 0.0;
    var reflection = 0.0;
    if (lake > 0.0) {
        let swell = sin(163.0*y + 18.0*x - 1.64*t);
        let wave = sin(451.0*y - 32.0*x + 1.48*swell + 2.4*t);
        let d = length(tap*vec2<f32>(1.0, 3.3)) - 0.47*bounce;
        let wake = hit*pool(vec2<f32>(d/0.17, 0.0))*sin(d*93.0);
        let ripples = 0.4*swell + 0.6*wave + wake*2.36
                      + proximity*sin(104.0*length(mouse*vec2<f32>(1.0, 3.1)) - 4.0*t);
        offset.y += lake*0.0018*ripples;
        let beam = pool(vec2<f32>((x - 0.352 - 0.017*swell)/0.144, 0.0));
        let spark = noise(vec2<f32>(173.0*x - 0.77*t, 651.0*y + wave));
        glitter = lake*(smoothstep(0.63, 0.94, spark)*(0.054 + beam*0.51 + proximity*0.62)
                 + 0.049*ripples + 0.21*max(wake, 0.0));
        if (dusk > 0.0 && x > 0.635 && x < 0.812) {
            // 港口灯下，反光随水波破碎，朝前景渐宽、渐暗。
            let depth = smoothstep(farBank, farBank + 0.084, y);
            let spread = 0.0035 + depth*0.013;
            let u = x + (0.003 + 0.011*depth)*ripples;
            let distA = (u - vec3<f32>(0.6615, 0.7045, 0.7201))/spread;
            let distB = (u - vec3<f32>(0.7297, 0.7697, 0.7799))/spread;
            let shards = max(vec3<f32>(0.0), 1.0 - min(distA*distA, distB*distB));
            reflection = dot(shards, shards)*lake*smoothstep(0.36, 0.82, spark)
                       * (1.0 - depth)*smoothstep(1.78, 2.39, egg);
        }
    }
    let edge = min(min(x, 1.0 - x), min(y, 1.0 - y));
    offset += tap * ring * 0.019;
    var rgb = scene(uv + offset*smoothstep(0.0, 0.024, edge));
    let honey = vec3<f32>(1.0, 0.78, 0.41);
    rgb += honey * (glitter + (vine + rows)*(summer - 0.5)*0.103);
    rgb += honey * (proximity*0.114 + ring*0.172 + 0.21*hit*pool(tap/0.114));
    rgb += vec3<f32>(0.13, 0.082, 0.025)*proximity*pool((mouse - vec2<f32>(0.041, -0.047))/0.063);

    // 彩蛋。天光、石城、湖面的反射分别进入酒红色黄昏。
    if (dusk > 0.0) {
        let luma = dot(rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
        var velvet = vec3<f32>(0.059, 0.027, 0.105) + rgb*vec3<f32>(0.365, 0.19, 0.31)
                    + vec3<f32>(0.453, 0.212, 0.084)*smoothstep(0.45, 0.97, luma);
        let sun = metric(uv - vec2<f32>(0.344, 0.315 + 0.011*egg));
        let sky = smoothstep(0.725, 0.961, col.b)*(1.0 - smoothstep(0.367, 0.510, y));
        let bloom = 1.0/(1.0 + 19.0*dot(sun, sun));
        var disk = 1.0 - smoothstep(0.024 - pixel, 0.024 + pixel, length(sun));
        let ridge = 0.377 + 0.45*abs(x - 0.34);
        disk *= 1.0 - smoothstep(ridge - pixel, ridge + pixel, y);
        velvet += vec3<f32>(0.73, 0.25, 0.031)*(bloom + 0.21*y)*sky;
        velvet += vec3<f32>(0.82, 0.59, 0.37)*disk*sky;
        velvet += lake*vec3<f32>(0.91, 0.39, 0.076)*(0.16 + glitter + 0.42*smoothstep(0.67, 0.99, luma));
        velvet += vec3<f32>(0.87, 0.52, 0.15)*reflection;
        if (x > 0.63 && x < 0.84 && y > 0.34 && y < 0.65) {
            let p = uv * vec2<f32>(1672.0, 941.0);
            let dark = 1.0 - smoothstep(0.45, 0.72, luma);
            let lights = lantern(p, 1284.0, 361.0, dark) + lantern(p, 1302.0, 359.0, dark)
                         + lantern(p, 1321.0, 358.0, dark) + lantern(p, 1344.0, 356.0, dark)
                         + lantern(p, 1174.0, 410.0, dark) + lantern(p, 1187.0, 408.0, dark)
                         + lantern(p, 1209.0, 406.0, dark) + lantern(p, 1226.0, 404.0, dark)
                         + lantern(p, 1106.0, 584.0, dark) + lantern(p, 1178.0, 588.0, dark)
                         + lantern(p, 1204.0, 586.0, dark) + lantern(p, 1220.0, 586.0, dark)
                         + lantern(p, 1287.0, 586.0, dark) + lantern(p, 1304.0, 583.0, dark);
            velvet += vec3<f32>(1.1, 0.76, 0.24)*lights*smoothstep(0.36, 1.02, egg - 2.2*y);
        }
        rgb = mix(rgb, velvet, dusk);
        if (egg > 0.56 && egg < 5.84) { rgb = duskFlight(rgb, uv, egg, pixel); }
    }

    // 扫过三个金属尖顶，按真实的塔高依次亮起。
    let spire = metric(uv - vec2<f32>(0.7914, 0.201));
    let w = t % 9.2;
    var rays = glint(spire, 0.031)*(0.16 + 1.52*pool(vec2<f32>((w - 1.31)/0.75, 0.0)) + proximity);
    rays += glint(metric(uv - vec2<f32>(0.761, 0.259)), 0.022)*pool(vec2<f32>((w - 2.1)/0.52, 0.0));
    rays += glint(metric(uv - vec2<f32>(0.722, 0.321)), 0.022)*pool(vec2<f32>((w - 2.6)/0.54, 0.0));
    rays += glint(spire, 0.11) * 1.8 * (1.0 - smoothstep(0.0, 0.96, egg));
    rgb += vec3<f32>(1.0, 0.84, 0.54)*rays;
    if (bounce < 2.75 && abs(egg - bounce) > 0.01) { rgb = poppies(rgb, tap, bounce, pixel); }
    return rgb;
}
