// 庞镇夜雨。斜雨、灯笼与残旗随风，点击时在街面留下刀光和涟漪。
const lantern = vec2<f32>(0.824, 0.405);
const frost = vec3<f32>(0.63, 0.85, 1.0);
const ember = vec3<f32>(1.0, 0.32, 0.085);

// 细雨按景深分层。每条雨线一直留在自己的斜列，起落错开，速度不随行号跳变。
fn rain(p: vec2<f32>, grid: vec2<f32>, speed: f32, px: f32) -> f32 {
    var q = vec2<f32>(p.x + 0.176*p.y, p.y) * grid;
    let wind = hash21(vec2<f32>(floor(q.x), grid.y));
    q.y -= speed*time*(0.71 + 0.52*wind) + wind*17.0;
    let id = hash21(floor(q));
    let f = fract(q) - 0.5;
    let width = max(0.037, 0.97*grid.x*px);
    let streak = 1.0 - smoothstep(0.0, width, abs(f.x - (id - 0.5)*0.72));
    let drop = max(0.0, 1.0 - abs(f.y)*4.7);
    return streak*drop*(0.25 + 0.75*id)*min(1.0, 0.104/width);
}

// 以长街的消失点压缩水波。雨点只在各自格内扩散，一次撞击带一圈较弱的回波。
fn paving(uv: vec2<f32>, depth: f32) -> f32 {
    let q = vec2<f32>(uv.x*aspect*11.0, 11.0*log(1.0 + 1.55*depth));
    let id = hash21(floor(q));
    let life = fract(time*(0.64 + 0.82*id) + id*7.0);
    let center = vec2<f32>(id, fract(31.0*id))*0.31 + 0.345;
    let r = length(fract(q) - center) - 0.313*sqrt(life);
    let rings = exp2(-590.0*r*r) - 0.42*exp2(-390.0*(r + 0.09)*(r + 0.09));
    return rings*smoothstep(0.0, 0.1, life)*(1.0 - smoothstep(0.29, 0.96, life));
}

// 前缘如刀背，背侧渐薄，刀尖越过时才留下第二道暗红拖尾。
fn cut(offset: vec2<f32>, direction: vec2<f32>, age: f32, reach: f32, px: f32) -> vec3<f32> {
    let normal = vec2<f32>(-direction.y, direction.x);
    let q = vec2<f32>(dot(offset, direction), dot(offset, normal))/reach;
    let s = 0.5 + 0.5*q.x;
    var color = vec3<f32>(0.0);
    if (s >= 0.0 && s <= 1.0) {
        let shape = 4.0*s*(1.0 - s);
        let head = 1.0 - (1.0 - min(1.0, age*4.6))*(1.0 - min(1.0, age*4.6));
        let tailPhase = head - s;
        let show = smoothstep(-0.04, 0.01, tailPhase)*(1.0 - smoothstep(0.17, 0.69, age));
        let d = (q.y + 0.27*q.x*q.x)*reach;
        let core = 1.0 - smoothstep(0.00025, 0.0017*shape + px, abs(d));
        let steel = exp2(-abs(d)*242.0)*0.66 + core;
        let tail = exp2(-abs(d - 0.013*shape)*121.0)*smoothstep(0.0, 0.02, d + 0.004);
        let tip = max(0.0, 1.0 - length(vec2<f32>(tailPhase*reach*2.0, d))/0.022);
        color = show*(shape*(frost*steel + ember*tail*0.76) + vec3<f32>(0.97, 0.84, 0.57)*tip*tip);
    }
    return color;
}

// 以红灯和残旗为两个锚点，七记落刀沿弧线先后出鞘，斩断倒垂的红绳。
fn seven(uv: vec2<f32>, scale: vec2<f32>, px: f32) -> vec3<f32> {
    let t = (lantern.x - uv.x)/0.648;
    let bow = t*(1.0 - t);
    let lineY = lantern.y + 0.008*t - 0.44*bow;
    let age = egg - t*1.44;
    let pull = smoothstep(-0.14, 0.0, age)*(1.0 - smoothstep(0.28, 0.94, age));
    let ridgeLine = abs(uv.y - lineY + 0.065*bow*sin(19.0*t - egg*6.0));
    let filament = (1.0 - smoothstep(0.0002, 0.0011 + px, ridgeLine)) + 0.26*exp2(-248.0*ridgeLine);
    var glow = vec3<f32>(1.0, 0.125, 0.051)*filament*pull*smoothstep(0.0, 0.045, bow);
    for (var i = 0; i < 7; i++) {
        let n = f32(i)/6.0;
        let stepAge = egg - 1.44*n;
        if (stepAge < 0.0 || stepAge > 0.69) { continue; }
        let anchor = lantern + vec2<f32>(-0.648*n, 0.008*n - 0.44*n*(1.0 - n));
        let dir = select(vec2<f32>(-0.8, -0.6), vec2<f32>(-0.6, 0.8), (i & 1) == 0);
        glow += cut((uv - anchor)*scale, dir, stepAge, select(0.158, 0.25, i == 6), px);
    }
    return glow;
}

fn paint(uv: vec2<f32>, col: vec3<f32>) -> vec3<f32> {
    let px = max(fwidth(uv.y), 0.0003);
    let scale = vec2<f32>(aspect, 1.0);
    let cursor = (uv - pointer)*scale;
    let lamp = (uv - lantern)*scale;
    let focus = hover*exp2(-52.0*dot(cursor, cursor));
    let approach = hover*(1.0 - smoothstep(0.051, 0.163, length((pointer - lantern)*scale)));
    let strike = smoothstep(0.0, 0.17, egg)*(1.0 - smoothstep(1.59, 2.82, egg));
    let flicker = 0.64*sin(3.1*time) + 0.36*sin(7.7*time + 0.49*sin(time*2.0));
    let fire = 0.094*flicker + 0.35*approach + 0.45*strike;
    let edge = smoothstep(0.01, 0.15, fwidth(col.b));
    let radius = length(lamp);
    let swingAngle = (0.019 + 0.036*strike + 0.028*approach)*sin(2.1*time);
    var rgb = col;
    var ripple = 0.0;
    var wet = 0.0;

    // 锁住横梁、链顶和滑轮。布尾随阵风扭转，灯摆动时流苏稍晚跟上。
    if (uv.y < 0.674 && uv.y > 0.22) {
        if (uv.x < 0.245 && uv.x > 0.1) {
            let across = abs(uv.x - (0.222 - 0.135*uv.y));
            let fabric = (1.0 - smoothstep(0.025, 0.048, across))*smoothstep(0.25, 0.53, uv.y)
                         * (1.0 - smoothstep(0.624, 0.672, uv.y));
            let wind = sin(13.0*uv.y - time*3.0) + 0.39*sin(34.0*uv.y - time*4.7);
            rgb = scene(uv + vec2<f32>(0.0038, 0.0009)*fabric*wind*(1.0 + focus + 1.68*strike));
        }
        if (uv.x > 0.765 && uv.x < 0.882) {
            let zone = (1.0 - smoothstep(0.035, 0.054, abs(uv.x - 0.825)))
                       * (1.0 - smoothstep(0.59, 0.625, uv.y));
            var swing = swingAngle*max(0.0, uv.y - 0.263);
            swing += 0.006*sin(2.1*time - 0.92)*smoothstep(0.494, 0.599, uv.y);
            rgb = scene(uv + vec2<f32>(zone*swing/aspect, 0.0));
        }
    }

    // 路缘按石栏、台阶和远处巷口定界，门窗不跟着倒影晃动。
    let bank = 0.758 + 0.71*max(0.0, 0.247 - uv.x) + 0.104*max(0.0, uv.x - 0.56);
    if (uv.y > bank) {
        let depth = (uv.y - 0.75)*4.0;
        wet = smoothstep(bank, bank + 0.022, uv.y);
        ripple = paving(uv, depth);
        var wave = sin(473.0*uv.y + 8.0*uv.x + 3.4*time + sin(67.0*uv.x + time));
        wave += 0.54*sin(237.0*uv.y - 46.0*uv.x - 2.79*time);
        if (click.z < 1.37) {
            let center = vec2<f32>(click.x, max(click.y, 0.863));
            let d = length((uv - center)*vec2<f32>(aspect, 4.8)) - 0.45*click.z;
            ripple += sin(114.0*d)*exp2(-180.0*d*d)*(1.0 - smoothstep(0.18, 1.37, click.z));
        }
        let ring = length(cursor*vec2<f32>(1.0, 3.32));
        ripple += focus*0.67*sin(ring*105.0 - 3.93*time);
        let bend = wet*(0.00087*wave + 0.0028*ripple)*(0.44 + depth);
        // 灯摆映入水中，亮纹相对石缝移动，岸边保持静止。
        let sway = swingAngle*0.142/aspect*wet*exp2(-155.0*lamp.x*lamp.x);
        rgb = scene(uv + vec2<f32>(0.53*bend + sway, bend));
    }

    // 云气只提亮远山与谷底的蓝灰雾。湿石高光根据原画冷暖区在刀光、灯火间过渡。
    let fog = smoothstep(0.037, 0.148, col.b - col.r)*(1.0 - smoothstep(0.69, 0.769, uv.y));
    if (fog > 0.0) {
        let drift = noise(uv*vec2<f32>(4.0, 17.0) + vec2<f32>(0.16*time, -0.059*time));
        rgb += frost*fog*(drift - 0.46)*0.094;
    }
    let scarlet = smoothstep(0.075, 0.44, rgb.r - rgb.b);
    let lampLight = exp2(-79.0*radius*radius);
    let shimmer = exp2(-217.0*lamp.x*lamp.x)*wet;
    let hot = scarlet*(lampLight*0.71 + shimmer*0.76);
    rgb += ember*(lampLight*(0.036 + fire*0.38) + hot*fire);
    rgb += mix(frost, ember, scarlet)*(wet*ripple*0.19 + focus*(0.062 + edge*0.19));
    let p = uv*scale;
    let streak = rain(p, vec2<f32>(83.0, 17.0), 7.3, px)*0.14 + rain(p, vec2<f32>(39.0, 8.0), 6.6, px)*0.21;
    rgb += mix(frost, ember, lampLight)*streak*(0.76 + 0.68*focus + 0.64*lampLight + 0.49*strike);

    if (click.z < 0.69 && abs(egg - click.z) > 0.045) {
        let dir = select(vec2<f32>(-0.8, -0.6), vec2<f32>(0.8, -0.6), click.x < 0.5);
        rgb += cut((uv - click.xy)*scale, dir, click.z, 0.195, px);
    }
    if (egg < 2.95) { rgb += seven(uv, scale, px); }
    return clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0));
}
