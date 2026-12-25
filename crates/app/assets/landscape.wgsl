// 一次合成，地貌在原画坐标中定位。反馈半径以屏幕高度为单位，缩放不改变圆形。
fn spot(p: vec2<f32>, size: vec2<f32>) -> f32 {
    let q = p / size;
    return max(0.0, 1.0 - dot(q,q));
}

fn wave(p: vec2<f32>, t: f32) -> f32 {
    let swell = sin(86.0*p.y + 7.0*p.x - 1.12*t);
    let crest = sin(235.0*p.y + 13.0*p.x + swell*1.7 + 1.6*t);
    return 0.55*crest + 0.3*swell + 0.15*sin(451.0*p.y - 23.0*p.x + crest - 2.3*t);
}

// 内置纹理均为不透明 sRGB。按图集中的实际像素范围采样，避免取到邻图。
fn tap(pos: vec2<f32>) -> vec3<f32> {
    let rect = u_rune.tex[0].atlas_uv;
    let uv = (rect.xy + clamp(pos, vec2<f32>(0.5), rect.zw-0.5))
        / vec2<f32>(textureDimensions(t_tex0,0));
    return rune_linear_to_srgb(textureSampleLevel(t_tex0, s_src, uv, 0.0).rgb);
}

fn source(p: vec2<f32>) -> vec3<f32> {
    return tap(p * u_rune.tex[0].atlas_uv.zw);
}

// 先在原画中完成取景和风、水的位移，最后一次重建显示像素。
fn detail(p: vec2<f32>, crop: vec2<f32>) -> vec3<f32> {
    let size = u_rune.tex[0].atlas_uv.zw;
    let pos = p * size;
    let footprint = size.y * crop.y / u_rune.pixel_size.y;
    if (footprint > 1.35) {
        // 缩小较多时覆盖一个屏幕像素，防止屋瓦与草叶随风闪烁。
        let a = vec2<f32>(0.375,0.125) * footprint;
        let b = vec2<f32>(-a.y,a.x);
        return (tap(pos-a)+tap(pos+a)+tap(pos-b)+tap(pos+b))*0.25;
    }

    // 五点 Catmull-Rom 近似。合并中间两个权重，沿十字取样，限制高反差边缘的过冲。
    let base = floor(pos-0.5)+0.5;
    let f = pos-base;
    let k = -0.5*f*(1.0-f);
    let left = k*(1.0-f);
    let right = k*f;
    let mid = base + f*(0.5+f*(2.0-1.5*f))/(1.0-k);
    let center = tap(mid);
    let l = tap(vec2<f32>(base.x-1.0,mid.y));
    let r = tap(vec2<f32>(base.x+2.0,mid.y));
    let up = tap(vec2<f32>(mid.x,base.y-1.0));
    let down = tap(vec2<f32>(mid.x,base.y+2.0));
    let cubic = left.x*(l-center)+right.x*(r-center)+left.y*(up-center)+right.y*(down-center);
    // 只增强插值丢失的亮度；像素中心的修正量为零，慢移时不跨像素跳变。
    let luma = dot(cubic,vec3<f32>(0.213,0.715,0.072));
    let gain = (1.0-smoothstep(0.018,0.06,abs(luma)))*0.84;
    let sharpen = cubic + gain*luma;
    return center+clamp(sharpen,vec3<f32>(-0.055),vec3<f32>(0.055));
}

@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4<f32> {
    let uv = input.uv;
    let config = u_rune.params[0];
    let crop = u_rune.params[1];
    let light = u_rune.params[2];
    let click = u_rune.params[3];
    let p = uv * crop.xy + crop.zw;
    if (u_rune.tex[0].atlas_uv.z < 1.0) {
        return rune_sample(uv);
    }
    if (config.y > 0.5 && click.w == 0.0) {
        return rune_from_srgb(vec4<f32>(clamp(detail(p,crop.xy),vec3<f32>(0.0),vec3<f32>(1.0)),1.0));
    }
    let t = light.x;
    let screen = vec2<f32>(u_rune.size.x / max(u_rune.size.y, 1.0), 1.0);
    let cursor = (uv - light.yz)*screen;
    let touch = (uv - click.xy)*screen;
    let hover = light.w * spot(cursor,vec2<f32>(0.24));
    let age = select(max(0.0,t-click.z), 0.48, config.y > 0.5);
    let hit = click.w * (1.0-smoothstep(0.05,2.35,age));
    let radius = length(touch);
    let front = radius - age*0.32;
    let ring = hit * (1.0-smoothstep(0.0,0.10,abs(front)));
    let pool = hit * spot(touch,vec2<f32>(0.28 + age*0.1));
    let beam = hover*hover + pool*0.78 + ring*0.56;
    let sky = 1.0-smoothstep(0.32,0.54,p.y);
    let edge = smoothstep(0.0,0.035,min(min(uv.x, uv.y),min(1.0-uv.x,1.0-uv.y)));
    let c = source(p);
    var coord = p;
    var rgb = vec3<f32>(0.0);
    var tint = vec3<f32>(1.0,0.8,0.48);
    let id = i32(config.x);
    if (id == 0) {
        // 霓虹港。码头之外才折射。倒影随远近收敛，近水涟漪沿视线压扁。
        tint = vec3<f32>(0.28,0.82,1.0);
        let coast = smoothstep(0.828,0.845,p.y) * smoothstep(0.207,0.233,p.x - 1.06*(p.y-0.83));
        if (coast > 0.0) {
            let d = length(touch*vec2<f32>(1.0,2.65))-age*0.43;
            let ripple = hit * (1.0-smoothstep(0.0,0.19,abs(d))) * sin(99.0*d);
            let w = wave(p,t) + ripple*1.8 + hover*sin(107.0*length(cursor)-3.0*t);
            let shift = vec2<f32>(0.0024,0.0011)*w*edge*coast;
            coord += shift;
            rgb = tint*coast*(0.036*w+0.11*max(ripple,0.0));
        }
        let tower = smoothstep(0.32,0.8,max(c.g,c.r))*smoothstep(0.2,0.6,c.b);
        let trail = fract(0.061*t);
        let track = spot(p-vec2<f32>(0.855+trail*0.155,0.584-0.073*trail),vec2<f32>(0.041,0.013));
        rgb += tower*c*(0.12*sin(13.0*p.x-1.35*t)+0.42*beam)
            + vec3<f32>(1.0,0.38,0.34)*track*track*0.52;
    } else if (id == 1) {
        // 月球。用月壤亮度梯度近似局部法线，移动光源仅在朝光的坑壁上形成亮边。
        tint = vec3<f32>(0.46,0.69,1.0);
        let soil = smoothstep(0.53,0.75,p.y);
        let earth = (p-vec2<f32>(0.697,0.33))*vec2<f32>(1.777,1.0);
        let halo = spot(earth,vec2<f32>(0.161));
        let glint = 1.0-smoothstep(0.0,0.009,abs(length(earth)-0.097));
        let terminator = smoothstep(-0.02,0.08,earth.x);
        let sun = 0.5+0.5*sin(0.32*t + 11.0*p.x - 4.0*p.y);
        let px = vec2<f32>(1.7,0.0)/u_rune.tex[0].atlas_uv.zw;
        let grad = vec2<f32>(source(p+px).b-c.b,source(p+px.yx).b-c.b);
        let n = normalize(vec3<f32>(grad*7.0,1.0));
        let ray = normalize(vec3<f32>(1.0-2.0*sun,0.45,0.25)+vec3<f32>(cursor*beam*7.0,beam));
        let rim = max(dot(n,ray),0.0);
        rgb += tint*(soil*(0.17*rim+0.22*beam)*c.b
            + halo*terminator*(0.073+0.058*sun+glint*(0.14+0.22*hit)));
    } else if (id == 2) {
        // 蓝调古城。偏暖的窗灯与远山雾带分开，钟楼和屋瓦固定。
        let lit = smoothstep(0.16,0.44,c.r-c.b)*smoothstep(0.51,0.87,c.r);
        let valley = spot(p-vec2<f32>(0.49,0.733),vec2<f32>(0.285,0.089));
        let fog = sin(24.0*p.x+60.0*p.y-0.45*t)+sin(128.0*p.y+9.0*p.x+0.29*t);
        let lamplight = sin(42.0*p.x+22.0*p.y-0.83*t);
        rgb += vec3<f32>(0.64,0.77,1.0)*valley*(0.052+0.025*fog)
            + vec3<f32>(1.0,0.62,0.25)*lit*(0.1*lamplight+ring*0.67+0.36*hit+0.33*hover);
    } else {
        // 云层只在天际线上方平移；草浪与河面使用不同的空间频率和方向。
        let clouds = sky*sin(0.143*t+1.5*p.y)*0.021;
        var shift = vec2<f32>(clouds,0.0);
        let breeze = sin(p.x*22.0+p.y*34.0-1.55*t+sin(15.0*p.y-0.7*t));
        let water = smoothstep(0.03,0.19,c.b-c.r)*smoothstep(0.68,0.81,p.y);
        let sun = sin(p.x*8.0-p.y*3.0-0.47*t+sin(p.y*10.0+0.33*t));
        var sheen = 0.0;
        if (id == 3) {
            let leaves = smoothstep(0.015,0.14,c.g-c.b)*smoothstep(0.68,0.88,p.y);
            shift.x += leaves*0.0017*(breeze+1.6*ring+hover);
            shift.y += water*0.0024*wave(p,t);
            sheen = leaves*(0.068*sun+0.092*ring)+water*0.078*wave(p,t);
        } else if (id == 4) {
            let slope = smoothstep(0.93,0.98,p.y+0.27*p.x);
            let grass = slope*smoothstep(0.0,0.23,c.g-c.b);
            let wind = breeze+0.39*sin(53.0*p.x+24.0*p.y-2.1*t)+2.0*ring+hover;
            shift += vec2<f32>(0.0027,-0.0013)*wind*grass;
            shift.x += water*0.002*wave(p,t);
            sheen = (0.05*wind+0.071*sun)*grass+water*(0.028+0.038*wave(p,t));
        } else if (id == 5) {
            let isle = smoothstep(0.406,0.46,p.y)*(1.0-smoothstep(0.55,0.58,p.y))
                *(1.0-smoothstep(0.198,0.238,p.x));
            let bob = sin(t*1.45-11.0*p.x);
            shift.y += isle*(0.008*bob+0.017*hit*sin(age*8.0)+0.009*hover);
            shift.x *= 1.0-isle;
            shift.y += water*0.002*wave(p,t);
            let cap = spot(p-vec2<f32>(0.90,0.57),vec2<f32>(0.078,0.072));
            sheen = cap*(sun*0.074+beam*0.14)+water*0.046*wave(p,t);
            tint = vec3<f32>(1.0,0.63,0.49);
        } else {
            let valley = smoothstep(0.59,0.8,p.y);
            let river = valley*(1.0-smoothstep(0.025,0.12,c.r-c.b))*smoothstep(0.55,0.78,c.b);
            let ridge = 1.0-smoothstep(0.0,0.19,abs(p.y-0.675));
            shift.x += wave(p,t)*river*0.0019;
            sheen = valley*0.079*sun + river*0.064*wave(p,t)
                + ridge*(0.034+0.025*breeze+0.11*hit);
        }
        coord += shift*edge;
        rgb = tint*sheen;
    }
    // 空白天空也有柔和的指针响应，不生成粒子，不覆盖前景控件。
    let glow = select(0.078,0.12,id<3);
    rgb += detail(coord,crop.xy) + tint*beam*glow + c*(0.052*ring);
    return rune_from_srgb(vec4<f32>(clamp(rgb,vec3<f32>(0.0),vec3<f32>(1.0)),1.0));
}
