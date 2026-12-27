// 联邦废土。电表、油泵与红火箭共用风暴时间轴，扫描线按屏幕像素定位。
const needle = vec2<f32>(0.825, 0.172);
const phosphor = vec3<f32>(0.49, 1.0, 0.52);
const honey = vec3<f32>(1.0, 0.78, 0.39);
const luminance = vec3<f32>(0.213, 0.715, 0.072);

fn halo(uv: vec2<f32>, center: vec2<f32>, radii: vec2<f32>) -> f32 {
    let q = (uv - center) / radii;
    let h = max(0.0, 1.0 - dot(q, q));
    return h*h;
}

// 两台油泵的表盘、车棚吊灯和灯下的路面各有自己的光斑。
fn restorePower(p: vec2<f32>, level: f32) -> vec3<f32> {
    let meters = halo(p, vec2<f32>(0.658, 0.752), vec2<f32>(0.012, 0.019))
                 + halo(p, vec2<f32>(0.746, 0.743), vec2<f32>(0.012, 0.019));
    let fixture = halo(p, vec2<f32>(0.675, 0.647), vec2<f32>(0.015, 0.008));
    let scatter = halo(p, vec2<f32>(0.675, 0.656), vec2<f32>(0.061, 0.053));
    let ground = halo(p, vec2<f32>(0.673, 0.829), vec2<f32>(0.083, 0.021));
    return (honey * (fixture*0.70 + scatter*0.31 + ground*0.20) + phosphor*meters*0.48) * level;
}

// 闪电折线的终点锁定到原画坐标。第一次放电在火箭尖端，第二次落在路边电杆。
fn channelX(h: f32, slant: f32, seed: f32) -> f32 {
    var n = noise(vec2<f32>(h*22.0, seed)) - 0.5;
    n += 0.31*(noise(vec2<f32>(h*97.0, seed + 2.0)) - 0.5);
    n += 0.10*(noise(vec2<f32>(h*326.0, seed + 7.0)) - 0.5);
    return slant*h + smoothstep(0.0, 0.045, h)*0.084*n;
}

fn discharge(d: vec2<f32>, slant: f32, seed: f32, px: f32) -> f32 {
    var color = 0.0;
    if (d.y >= -px && abs(d.x) <= 0.47) {
        let mainLine = abs(d.x - channelX(d.y, slant, seed));
        let root = channelX(0.077, slant, seed);
        let twig = abs(d.x - root - channelX(d.y - 0.077, -0.85*slant, seed + 4.0));
        let branch = smoothstep(0.077, 0.082, d.y) * (1.0 - smoothstep(0.125, 0.21, d.y));
        let core = 1.0 - smoothstep(0.0005, 0.0015 + px, mainLine);
        let fork = branch * (1.0 - smoothstep(0.0002, 0.001 + px, twig));
        color = 0.39*exp(-105.0*mainLine) + 0.84*core + 0.58*fork;
    }
    return color;
}

// 风暴由右向左卷过。天空靠颜色和高度分离，站棚、树、电线不会被云层盖住。
fn radstorm(p: vec2<f32>, rgb: vec3<f32>, scale: vec2<f32>, px: f32, storm: f32) -> vec3<f32> {
    let sky = (1.0 - smoothstep(0.675, 0.738, p.y))
              * max(smoothstep(-0.035, 0.13, rgb.b - rgb.r)*smoothstep(0.4, 0.76, rgb.b),
                    smoothstep(0.62, 0.94, min(rgb.g, rgb.b))*(1.0 - smoothstep(0.13, 0.26, rgb.r - rgb.b)));
    let bank = smoothstep(0.0, 1.18, egg - (1.0 - p.x)*0.66);
    let power = storm*bank;
    let pulseA = smoothstep(1.45, 1.60, egg) * (1.0 - smoothstep(1.65, 2.21, egg));
    let pulseB = smoothstep(3.02, 3.17, egg) * (1.0 - smoothstep(3.24, 4.03, egg));
    let a = (p - needle)*scale*vec2<f32>(1.0, -1.0);
    let b = (p - vec2<f32>(0.182, 0.44))*scale*vec2<f32>(1.0, -1.0);
    var arc = 0.0;
    if (pulseA > 0.0) { arc += pulseA * discharge(a, -0.93, 5.0, px); }
    if (pulseB > 0.0) { arc += pulseB * discharge(b, 0.46, 14.0, px); }
    let glow = exp(-4.4*length(a))*pulseA + 0.84*exp(-4.8*length(b))*pulseB;

    var overcast = rgb * vec3<f32>(0.62, 0.76, 0.50) + vec3<f32>(0.015, 0.065, 0.024);
    let ion = vec3<f32>(0.89, 1.0, 0.61);
    if (sky > 0.001) {
        let q = p * vec2<f32>(4.1, 6.7) + vec2<f32>(egg*0.33, 0.05*egg);
        var billow = noise(q);
        billow += 0.46*noise(q*2.81 + billow*0.83 - vec2<f32>(0.0, egg*0.31));
        billow += 0.15*noise(q*6.4 + vec2<f32>(0.0, egg*0.36));
        let light = smoothstep(0.12, 1.61, billow + 0.84*p.y - 0.17);
        let cloud = mix(vec3<f32>(0.076, 0.179, 0.16), vec3<f32>(0.79, 0.83, 0.34), light);
        overcast = mix(overcast, cloud*0.81 + 0.19*rgb, sky);
    }
    overcast += ion*(arc + glow*(0.47 + sky*0.18));
    let current = smoothstep(1.55, 1.7, egg) * (1.0 - smoothstep(3.45, 4.85, egg));
    overcast += restorePower(p, current*(0.84 + 0.16*sin(13.0*egg)));
    return mix(rgb, overcast, power);
}

// 绿磷扫描从落点外扩。保留底图的明度与轮廓，四角卡线向落点收拢后消退。
fn survey(baseColor: vec3<f32>, d: vec2<f32>, contour: f32, px: f32, age: f32, screenY: f32) -> vec3<f32> {
    var rgb = baseColor;
    let radius = length(d);
    let forward = radius - 0.62*age;
    let release = 1.0 - smoothstep(0.72, 1.73, age);
    let sweep = (1.0 - smoothstep(0.007, 0.15, abs(forward + 0.056))) * release;
    let ridgeLine = (1.0 - smoothstep(0.001, 0.003 + px, abs(forward))) * release;
    let tube = 0.91 + 0.09*cos(1.47*screenY + 4.5*age);
    let trace = vec3<f32>(0.032, 0.15, 0.085) + phosphor*(dot(rgb, luminance)*0.70 + contour*0.55);
    rgb = mix(rgb, trace*tube, sweep*0.70);
    rgb += phosphor*(ridgeLine*0.52 + contour*sweep*0.20);

    let corner = abs(d) - vec2<f32>(0.076, 0.053) * (1.0 + 1.33*exp(-9.0*age));
    let dist = max(corner.x, corner.y);
    let bracket = (1.0 - smoothstep(0.0008, 0.0015 + px, abs(dist)))
                  * smoothstep(-0.021, -0.019, min(corner.x, corner.y));
    let locked = smoothstep(0.02, 0.19, age)*(1.0 - smoothstep(0.64, 1.22, age));
    rgb = mix(rgb, vec3<f32>(0.018, 0.25, 0.12), bracket*locked*0.80);
    return rgb + phosphor*locked*bracket*smoothstep(-0.001, 0.0005, dist)*0.86;
}

fn paint(uv: vec2<f32>, col: vec3<f32>) -> vec3<f32> {
    let scale = vec2<f32>(aspect, 1.0);
    let px = max(fwidth(uv.y), 0.00025);
    let contour = smoothstep(0.025, 0.32, fwidth(dot(col, luminance)));
    let storm = smoothstep(0.0, 0.43, egg) * (1.0 - smoothstep(4.28, 6.30, egg));
    let cursor = (uv - pointer)*scale;
    let proximity = hover*(1.0 - smoothstep(0.015, 0.163, length(cursor)));
    let surveyAge = select(click.z, 100.0, abs(egg - click.z) < 0.045);
    var rgb = col;

    // 云隙的暖光沿天际线移动，电线、树梢和火箭轮廓保留原位。
    if (uv.y < 0.70) {
        let air = smoothstep(0.48, 0.89, col.b)*(1.0 - smoothstep(0.54, 0.7, uv.y));
        let breakLight = noise(uv*vec2<f32>(4.0, 6.0) + vec2<f32>(0.104*time, 0.0));
        rgb += vec3<f32>(0.074, 0.048, 0.022)*air*(breakLight - 0.48);
    }
    // 贴地的折射只落在远处路面，枯草在近景迎风倾斜，车身不跟着动。
    if (uv.y > 0.70) {
        let haze = halo(uv, vec2<f32>(0.435, 0.798), vec2<f32>(0.157, 0.091));
        let verge = smoothstep(0.48, 0.76, abs(uv.x - 0.52)*aspect);
        let straw = verge*smoothstep(0.13, 0.36, col.r - col.b)*smoothstep(0.824, 0.935, uv.y);
        let wind = sin(uv.x*35.0 + uv.y*13.0 - 2.3*time + 0.77*sin(uv.x*12.0 + time));
        var shimmer = sin(uv.y*490.0 + time*2.8 + sin(uv.x*113.0 - time*3.0));
        shimmer += 0.59*sin(uv.y*237.0 + uv.x*37.0 - time*4.0);
        let bend = vec2<f32>(straw*wind*0.00168*(1.0 + storm + proximity), haze*shimmer*0.00129);
        rgb = scene(uv + bend);
        let dust = noise(uv*vec2<f32>(7.0, 73.0) - vec2<f32>(time*0.53, wind*0.29));
        let drift = halo(uv, vec2<f32>(0.495, 0.837), vec2<f32>(0.424, 0.113));
        rgb = mix(rgb, vec3<f32>(1.0, 0.843, 0.625), drift*(0.26 + 0.23*storm)*smoothstep(0.31, 0.93, dust));
    }

    // 跟随鼠标的珐琅亮边。远离鼠标时，烤漆在云隙光下缓慢起伏。
    let red = smoothstep(0.12, 0.39, col.r - col.g)*smoothstep(0.54, 0.79, uv.x);
    let sun = sin(uv.x*19.0 + uv.y*3.1 - time*0.69);
    let band = 1.0 - smoothstep(0.0, 0.029, abs(cursor.x + 0.27*cursor.y));
    rgb += honey * red * (0.036*sun + proximity*(0.118 + 0.23*band));
    rgb = mix(rgb, vec3<f32>(0.17, 0.58, 0.34), proximity*0.105);
    rgb += phosphor * proximity * (0.066 + 0.32*contour);
    let metal = hover*(1.0 - smoothstep(0.015, 0.206, length((pointer - vec2<f32>(0.786, 0.355))*scale)));
    rgb += restorePower(uv, 0.58*metal*(0.91 + 0.09*sin(time*6.0)));
    if (storm > 0.0) { rgb = radstorm(uv, rgb, scale, px, storm); }
    if (surveyAge < 1.73) {
        // 从图像坐标还原像素行号。扫描管线由屏幕下沿向上计数。
        let screenY = resolution.y*(1.0 - (uv.y - crop.w)/crop.y);
        rgb = survey(rgb, (uv - click.xy)*scale, contour, px, surveyAge, screenY);
    }
    return clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0));
}
