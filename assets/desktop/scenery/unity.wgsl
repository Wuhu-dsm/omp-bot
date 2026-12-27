// 革命巴黎。弧形追焦从塔楼木梁移至草车，所有落点保持在原画坐标中。
const ledge = vec2<f32>(0.798, 0.303);
const wagon = vec2<f32>(0.681, 0.811);
const sunset = vec3<f32>(1.0, 0.62, 0.255);
const moon = vec3<f32>(0.46, 0.81, 1.0);

fn segment(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, ra: f32, rb: f32) -> f32 {
    let u = b - a;
    let t = clamp(dot(p - a, u)/max(dot(u, u), 1e-7), 0.0, 1.0);
    return length(p - a - u*t) - mix(ra, rb, t);
}

fn patchLight(p: vec2<f32>, center: vec2<f32>, extent: vec2<f32>) -> f32 {
    let q = (p - center)/extent;
    return exp2(-dot(q, q));
}

// 鸽翼的根部先抬起，翼尖滞后。近处的两羽横穿镜头，其余越过屋顶飞远。
fn scatter(baseColor: vec3<f32>, p: vec2<f32>, scale: vec2<f32>, px: f32) -> vec3<f32> {
    var rgb = baseColor;
    for (var i = 0; i < 6; i++) {
        let k = f32(i);
        let r = fract(k*0.618 + 0.09);
        let t = max(0.0, egg - 0.694 - 0.046*k);
        let speed = select(-1.0, 1.0, i == 2 || i == 4)*(0.045 + 0.156*r + 0.021*sin(k*19.0));
        let bird = ledge + vec2<f32>(0.024 + k*0.018, -0.004 - k*0.0019)
                + vec2<f32>(speed*t, -(0.063 + 0.159*r + 0.026*cos(k*0.86))*t + 0.018*sin(k + 5.0*t)*min(1.0, t));
        let d = (p - bird)*scale;
        let lift = smoothstep(0.0, 0.18, t);
        let reach = 0.013 + 0.008*r + smoothstep(0.0, 1.22, t)*select(0.003, 0.017, i == 2 || i == 3);
        if (max(abs(d.x), abs(d.y)) > reach*1.28) { continue; }
        var v = d/reach;
        v.x *= select(1.0, -1.0, speed > 0.0);
        let beat = (18.0 + 2.6*r)*t + k;
        v.y -= v.x*(0.27 + 0.19*sin(3.0*t + k));
        var body = segment(v, vec2<f32>(-0.137, -0.041), vec2<f32>(0.214, 0.02), 0.143, 0.054);
        body = min(body, segment(v, vec2<f32>(-0.236, -0.17), vec2<f32>(-0.143, -0.054), 0.089, 0.105));
        body = min(body, segment(v, vec2<f32>(-0.29, -0.162), vec2<f32>(-0.411, -0.148), 0.037, 0.001));
        body = min(body, segment(v, vec2<f32>(0.144, 0.019), vec2<f32>(0.421, -0.031), 0.047, 0.077));
        for (var j = 0; j < 2; j++) {
            let side = select(1.0, -1.0, j == 0);
            let joint = vec2<f32>(side*0.356 - 0.04, 0.294*sin(beat) - 0.106)*lift;
            let tip = vec2<f32>(side*(0.79 + 0.061*sin(beat)) + 0.074, 0.57*sin(beat - 0.61) + 0.081*side)*lift;
            var wing = segment(v, vec2<f32>(0.0), joint, 0.082*lift, 0.147*lift);
            wing = min(wing, segment(v, joint, tip, 0.132*lift, 0.009*lift));
            let quill = joint + vec2<f32>(0.011, 0.102)*lift;
            wing = min(wing, segment(v, quill, tip + vec2<f32>(0.0, 0.105)*lift, 0.071*lift, 0.003));
            let shape = select(min(body, wing), wing, j == 0);
            let ink = 1.0 - smoothstep(-px*0.61, px*0.77, shape*reach);
            let sun = 0.33 + 0.27*sin(beat - v.x) + 0.17*side;
            var feathers = mix(vec3<f32>(0.33, 0.384, 0.491), vec3<f32>(1.0, 0.88, 0.711), sun);
            if (body < wing && j == 1) {
                let light = smoothstep(0.0, 0.16, -v.y);
                feathers = mix(vec3<f32>(0.38, 0.412, 0.53), vec3<f32>(0.96, 0.854, 0.69), light);
            }
            let alpha = smoothstep(0.065, 0.33, egg)*(1.0 - smoothstep(1.27, 2.19, t));
            rgb = mix(rgb, feathers, ink*alpha);
        }
    }
    return rgb;
}

// 三维关节使用正交相机投影，整体按纵深缩小。双脚先压住木梁，腾空后依次收膝、展臂、翻身。
fn pose(v: vec2<f32>) -> vec4<f32> {
    let compression = smoothstep(0.27, 0.65, egg)*(1.0 - smoothstep(0.69, 0.89, egg));
    let launch = smoothstep(0.85, 1.23, egg);
    let openArms = smoothstep(0.69, 1.48, egg)*(1.0 - smoothstep(2.56, 3.08, egg));
    let tuck = smoothstep(2.42, 2.97, egg)*(1.0 - smoothstep(3.0, 3.4, egg));
    let land = smoothstep(3.02, 3.51, egg);
    let pitch = 0.235 + 0.58*compression + 1.29*smoothstep(0.79, 1.78, egg)
               + 0.52*smoothstep(1.77, 2.72, egg) + 2.59*smoothstep(2.59, 3.48, egg);
    let yaw = 0.79 - 0.27*openArms + 0.27*land;
    let elevation = 0.49 + 0.41*openArms + 0.15*land;
    let axisX = vec3<f32>(cos(yaw), 0.0, -sin(yaw));
    let axisY = vec3<f32>(-sin(yaw)*sin(elevation), -cos(elevation), -cos(yaw)*sin(elevation));
    let project = transpose(mat2x3<f32>(axisX, axisY));
    let up = project*vec3<f32>(0.0, cos(pitch), sin(pitch));
    var forward = project*vec3<f32>(0.0, -sin(pitch), cos(pitch));
    let side = project*vec3<f32>(1.0, 0.0, 0.0);
    let roll = 0.21*openArms - 0.27*tuck;
    let shoulderLine = side*cos(roll) + forward*sin(roll);
    forward = forward*cos(roll) - side*sin(roll);
    let chest = up*0.293;
    let neck = up*0.362;
    let head = up*0.430 + forward*(0.025 + 0.041*tuck);
    var body = segment(v, up*0.061, chest, 0.068, 0.103);
    body = min(body, segment(v, neck + forward*0.018, neck - forward*0.037, 0.058, 0.067));
    body = min(body, segment(v, head - forward*0.02, head + forward*0.062, 0.049, 0.021));
    body = min(body, segment(v, neck*0.89, head, 0.048, 0.035));
    body = min(body, segment(v, head - up*0.026, head + up*0.012, 0.052, 0.061));
    body = min(body, segment(v, -up*0.007, up*0.079, 0.087, 0.081));
    var limbs = 1.0;
    var cloth = 1.0;
    var hands = 1.0;
    for (var i = 0; i < 2; i++) {
        let s = select(1.0, -1.0, i == 0);
        let hip = side*0.049*s;
        let wind = 0.015*openArms + 0.024*sin(egg*5.78 + s*1.22);
        let hem = hip*0.95 - (0.021 + wind*0.31)*forward - up*(0.035 + 0.014*launch + 0.009*s);
        cloth = min(cloth, segment(v, hip*0.72 + up*0.05, hem, 0.052, 0.039));
        let bend = 0.13 + 0.83*compression;
        let thigh = mix(pitch + bend, 0.053 + s*0.11 + 0.94*tuck, launch);
        let calf = mix(pitch - bend, -0.23 + s*0.175 - 0.34*tuck + 0.25*land, launch);
        let knee = hip + 0.224*(forward*sin(thigh) - up*cos(thigh)) + side*s*0.017*openArms;
        let ankle = knee + 0.224*(forward*sin(calf) - up*cos(calf));
        let toe = ankle + 0.098*mix(vec2<f32>(-0.71, -0.034), -up*0.91 + forward*0.36, launch*(1.0 - land*0.72));
        limbs = min(limbs, segment(v, hip, knee, 0.057, 0.039));
        limbs = min(limbs, segment(v, knee, ankle, 0.041, 0.025));
        limbs = min(limbs, segment(v, ankle, toe, 0.031, 0.019));
        let shoulder = chest + shoulderLine*0.105*s;
        body = min(body, segment(v, shoulder, chest, 0.049, 0.095));
        let reach = 0.189 + 1.281*openArms + 0.26*land;
        let sweep = -0.69 - 1.136*compression + 0.32*openArms + 1.54*tuck + 0.31*land;
        let elbow = shoulder + 0.178*(shoulderLine*s*sin(reach)
                  + cos(reach)*(sin(sweep)*forward - cos(sweep)*up));
        let wrist = elbow + 0.148*(shoulderLine*s*sin(reach - 0.12)
                  + cos(reach - 0.12)*(sin(sweep + 0.74)*forward - cos(sweep + 0.74)*up));
        let hand = wrist + (wrist - elbow)*0.595 + forward*0.012;
        let thumb = wrist + (wrist - elbow)*0.27 + 0.035*forward;
        hands = min(hands, segment(v, wrist, hand, 0.019, 0.012));
        hands = min(hands, segment(v, wrist, thumb, 0.014, 0.006));
        limbs = min(limbs, segment(v, shoulder, elbow, 0.046, 0.031));
        limbs = min(limbs, segment(v, elbow, wrist, 0.035, 0.021));
        limbs = min(limbs, segment(v, mix(elbow, wrist, 0.18), mix(elbow, wrist, 0.79), 0.033, 0.026));
    }
    let shape = min(min(body, limbs), min(hands, cloth));
    return vec4<f32>(shape, body, hands, cloth);
}

fn jumper(rgb: vec3<f32>, p: vec2<f32>, center: vec2<f32>, scale: vec2<f32>, px: f32, flight: f32) -> vec3<f32> {
    let height = 0.158/(1.0 + 0.94*flight);
    let v = (p - center)*scale/height;
    var color = rgb;
    if (max(abs(v.x), abs(v.y)) <= 0.77) {
        let aa = px/height;
        let silhouette = pose(v);
        let shape = silhouette.x;
        let body = silhouette.y;
        let hands = silhouette.z;
        let cloth = silhouette.w;
        // 只在轮廓附近沿逆光方向再取一次距离，避免在分支内使用屏幕导数。
        var sun = 0.0;
        if (abs(shape) < 0.032 + aa*2.0) {
            sun = clamp((pose(v - vec2<f32>(aa)).x - shape)*0.78/aa, 0.0, 1.0);
        }
        var shade = mix(vec3<f32>(0.028, 0.042, 0.085), vec3<f32>(0.10, 0.152, 0.245), 0.43 + 0.38*sun - 0.33*v.y);
        shade += sunset*(0.76*sun + 0.092)*smoothstep(-0.015 - aa, 0.0, shape);
        shade += vec3<f32>(0.089, 0.053, 0.021)*(1.0 - smoothstep(-0.003, 0.004, hands))*smoothstep(-0.01, 0.0, body);
        shade += moon*0.066*(1.0 - smoothstep(0.0, 0.026, abs(cloth)))*smoothstep(-0.03, 0.0, body);
        let rim = exp2(-175.0*abs(shape)*height);
        let alpha = 1.0 - smoothstep(-aa*0.68, aa*0.77, shape);
        let behind = smoothstep(0.808, 0.828, p.y + 0.19*(p.x - wagon.x));
        let fadeIn = smoothstep(0.065, 0.32, egg)*(1.0 - behind);
        color = mix(rgb + sunset*rim*0.12*fadeIn, shade, alpha*fadeIn);
    }
    return color;
}

// 空气沿下落轨迹被推开，越接近草车，两侧气流越窄。
fn slipstream(rgb: vec3<f32>, p: vec2<f32>, center: vec2<f32>, scale: vec2<f32>, t: f32, px: f32) -> vec3<f32> {
    let d = (p - center)*scale;
    var color = rgb;
    if (d.y <= 0.0 && d.y >= -0.25 && abs(d.x) <= 0.22) {
        let visibility = smoothstep(0.36, 0.64, t)*(1.0 - smoothstep(0.93, 1.0, t));
        let progress = clamp(-d.y*4.0, 0.0, 1.0);
        let drift = (0.124 - 0.103*t)*d.y + 0.004*sin(d.y*22.0 + egg*14.0);
        let edge = abs(d.x + drift) - 0.063 + 0.031*t + 0.42*d.y*d.y + 0.161*d.y;
        let mist = sin(48.0*d.y - 32.0*egg + sign(d.x)*1.571);
        var stream = 1.0 - smoothstep(0.0, 0.001 + px, abs(edge));
        stream += 0.61*(1.0 - smoothstep(0.0, 0.0006 + px, abs(edge + 0.012 + 0.025*d.y)));
        let glow = visibility*(4.0*progress*(1.0 - progress))*(0.137 + 0.089*mist);
        color += moon*glow*(stream + 0.97*exp2(-381.0*abs(edge)));
    }
    return color;
}

fn chaff(baseColor: vec3<f32>, p: vec2<f32>, scale: vec2<f32>, px: f32) -> vec3<f32> {
    var rgb = baseColor;
    let t = egg - 3.474;
    let v = (p - wagon)*scale;
    var color = rgb;
    if (t >= 0.0 && t <= 1.39 && abs(v.x) <= 0.26 && v.y >= -0.19 && v.y <= 0.136) {
        // 接触时压低草尖，草屑向两侧抛出，车架和车轮保持静止。
        let pile = patchLight(v, vec2<f32>(0.0, 0.008), vec2<f32>(0.052, 0.034));
        let dip = sin(t*14.0)*exp(-5.05*t)*pile*0.021;
        if (pile > 0.001) {
            let fall = smoothstep(0.0, 0.065, t)*(1.0 - smoothstep(0.33, 0.8, t));
            rgb = mix(rgb, scene(p - vec2<f32>(0.0, dip)), fall*smoothstep(0.02, 0.16, pile));
        }
        let dust = (v - vec2<f32>(0.04, -0.074)*t)/(vec2<f32>(0.059, 0.027) + t*0.094);
        let haze = exp2(-dot(dust, dust))*smoothstep(0.0, 0.26, t)*(1.0 - smoothstep(0.31, 1.28, t));
        rgb += sunset*haze*(0.239 + 0.264*noise(43.0*v - vec2<f32>(0.38*t, -t)));
        var glint = 0.0;
        var tintY = 0.0;
        for (var i = 0; i < 31; i++) {
            let j = f32(i);
            let r = hash21(vec2<f32>(j, 13.0));
            let h = hash21(vec2<f32>(j, 41.0));
            let dt = max(0.0, t - 0.115*r);
            let side = 2.0*h - 1.0;
            let pos = vec2<f32>(side*(0.017 + 0.281*dt), 0.005 + dt*(0.64*dt - 0.19 - 0.405*r));
            let angle = j*11.7 + dt*(h - 0.5)*19.0;
            let straw = (0.001 + 0.006*r)*vec2<f32>(cos(angle), sin(angle));
            let s = segment(v, pos - straw, pos + straw, 0.00098, 0.00045);
            let seed = 1.0 - smoothstep(-0.0002, px, s);
            glint += seed;
            tintY += seed*r;
        }
        let decay = (1.0 - smoothstep(0.59, 1.25, t))*(1.0 - smoothstep(0.073, 0.127, v.y));
        let alpha = min(glint, 1.0)*smoothstep(0.0, 0.065, t)*decay;
        let strawTone = mix(vec3<f32>(0.79, 0.45, 0.114), vec3<f32>(1.0, 0.871, 0.487), min(1.0, tintY));
        color = mix(rgb, strawTone, alpha);
    }
    return color;
}

fn paint(uv: vec2<f32>, col: vec3<f32>) -> vec3<f32> {
    let scale = vec2<f32>(aspect, 1.0);
    let shot = smoothstep(0.0, 0.87, egg)*(1.0 - smoothstep(4.03, 5.23, egg));
    let t = clamp((egg - 0.89)/2.66, 0.0, 1.0);
    let crouch = smoothstep(0.27, 0.65, egg)*(1.0 - smoothstep(0.69, 0.89, egg));
    let center = vec2<f32>(mix(ledge.x, wagon.x, t*(1.31 - 0.31*t)),
                     mix(0.239 + 0.026*crouch, 0.856, t*t) - 0.273*t*(1.0 - t));
    var p = uv;
    let zoom = 1.0 + shot*(0.39 + 0.228*smoothstep(0.2, 0.96, t));
    if (shot > 0.0) {
        let size = crop.xy/zoom;
        let aim = center + vec2<f32>(0.0, (0.073 - 0.162*t)*min(1.0, size.y/0.44));
        let corner = clamp(aim - size*vec2<f32>(0.57, 0.49), vec2<f32>(0.0), vec2<f32>(1.0) - size);
        p = mix(crop.zw, corner, shot) + (uv - crop.zw)/zoom;
    }
    let px = max(fwidth(p.y), 0.00017);
    var rgb = col;
    if (shot > 0.0) { rgb = scene(p); }
    let cursor = (p - pointer)*scale;
    let beam = hover*exp2(-48.0*dot(cursor, cursor))*(1.0 - shot);
    let timber = patchLight(p, ledge, vec2<f32>(0.035, 0.016));
    rgb += sunset*timber*(0.079 + 0.061*sin(time*2.89) + 0.32*beam)*(1.0 - shot);
    let flicker = sin(2.8*time + p.x*31.0) + 0.38*sin(6.37*time - p.x*44.0);
    let edge = smoothstep(0.02, 0.264, fwidth(dot(rgb, vec3<f32>(0.26, 0.63, 0.11))));
    if (p.x > 0.835 && p.x < 0.925 && p.y < 0.23) {
        let fabric = smoothstep(0.0, 0.07, 0.921 - p.x)*(1.0 - smoothstep(0.186, 0.217, p.y));
        let phase = (0.921 - p.x)*106.0 - 4.72*time + 3.7*p.y;
        let breeze = sin(phase) + 0.36*sin(phase*1.9 + 0.4*time);
        rgb = scene(p + vec2<f32>(0.0023, 0.0058)*breeze*fabric*(1.0 + beam));
    }
    if (p.y > 0.61 && p.y < 0.87 && p.x > 0.35 && p.x < 0.8) {
        let bank = 0.90 - 0.436*p.x;
        let water = smoothstep(max(0.651, bank), max(0.651, bank) + 0.012, p.y)
                   * (1.0 - smoothstep(1.068, 1.089, p.y + 0.538*p.x))
                   * smoothstep(0.372, 0.41, p.x)*(1.0 - smoothstep(0.766, 0.792, p.x));
        let wave = sin(664.0*p.y + 18.0*p.x - 4.12*time + 1.39*sin(71.0*p.x + time))
                 + 0.48*sin(293.0*p.y - 22.0*p.x + 2.71*time) + beam*sin(137.0*length(cursor) - 6.0*time);
        rgb = scene(p + vec2<f32>(0.00042, 0.0011)*water*wave);
        rgb += sunset*water*smoothstep(0.526, 0.87, rgb.r)*wave*0.085;
    }
    let lamps = smoothstep(0.54, 0.94, rgb.r)*smoothstep(0.09, 0.44, rgb.r - rgb.b)*smoothstep(0.41, 0.49, p.y);
    let lantern = patchLight(p, vec2<f32>(0.889, 0.751), vec2<f32>(0.023, 0.039));
    let rose = patchLight(p, vec2<f32>(0.279, 0.471), vec2<f32>(0.018, 0.033));
    rgb += sunset*(lamps*(0.092*flicker + 0.42*beam) + (lantern + rose)*(0.088 + 0.07*flicker + 0.34*beam));
    rgb += moon*beam*(0.051 + 0.21*edge);
    if (click.z < 1.88 && abs(click.z - egg) > 0.045) {
        let ring = length((p - click.xy)*scale) - click.z*0.66;
        let sweep = exp2(-61.0*ring*ring)*(1.0 - smoothstep(1.22, 1.88, click.z));
        let pulseColor = mix(vec3<f32>(0.055, 0.18, 0.315), moon, 0.17 + edge*0.65);
        rgb = mix(rgb, pulseColor, sweep*0.53) + moon*sweep*0.24*exp2(-81.0*abs(ring));
        rgb += sunset*sweep*lamps*0.46;
    }
    if (shot > 0.0) {
        let border = (uv - crop.zw)/crop.xy - 0.5;
        rgb *= 1.0 - shot*0.41*dot(border, border);
        if (egg <= 3.24 && p.y <= 0.43) {
            rgb = scatter(rgb, p, scale, px);
        }
        if (egg < 3.6) {
            rgb = slipstream(rgb, p, center, scale, t, px);
            rgb = jumper(rgb, p, center, scale, px, t);
        }
        rgb = chaff(rgb, p, scale, px);
    }
    return clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0));
}
