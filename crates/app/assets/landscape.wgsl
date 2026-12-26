// 七景按风景编号共用一段着色器。像素重建在地表位移之后执行。
fn spot(p: vec2<f32>, radius: vec2<f32>) -> f32 {
    let q = p / radius;
    return max(0.0, 1.0 - dot(q, q));
}

fn waves(p: vec2<f32>, t: f32) -> f32 {
    let swell = sin(86.0*p.y + 7.0*p.x - 1.12*t);
    let crest = sin(235.0*p.y + 13.0*p.x + swell*1.7 + 1.6*t);
    return 0.55*crest + 0.3*swell + 0.15*sin(451.0*p.y - 23.0*p.x + crest - 2.3*t);
}

// 全部采样通过 scene() 约束在当前图集子矩形内。
fn postcard(p: vec2<f32>) -> vec3<f32> {
    let size = u_rune.tex[0].atlas_uv.zw;
    let footprint = size.y * crop.y / resolution.y;
    if (footprint > 1.35) {
        let d = vec2<f32>(0.375, 0.125) * footprint;
        let a = d/size;
        let b = vec2<f32>(-d.y, d.x)/size;
        return 0.25*(scene(p-a) + scene(p+a)
                  + scene(p-b) + scene(p+b));
    }
    // 与原稿一致的五点 Catmull-Rom 近似，限制高反差边界的过冲。
    let pos = p*size;
    let base = floor(pos-0.5)+0.5;
    let f = pos-base;
    let k = -0.5*f*(1.0-f);
    let left = k*(1.0-f);
    let right = k*f;
    let mid = base + f*(0.5+f*(2.0-1.5*f))/(1.0-k);
    let center = scene(mid/size);
    let l = scene(vec2<f32>(base.x-1.0, mid.y)/size);
    let r = scene(vec2<f32>(base.x+2.0, mid.y)/size);
    let up = scene(vec2<f32>(mid.x, base.y-1.0)/size);
    let down = scene(vec2<f32>(mid.x, base.y+2.0)/size);
    let cubic = left.x*(l-center)+right.x*(r-center)+left.y*(up-center)+right.y*(down-center);
    let luma = dot(cubic, vec3<f32>(0.213, 0.715, 0.072));
    let gain = (1.0-smoothstep(0.018, 0.06, abs(luma)))*0.84;
    return center + clamp(cubic+gain*luma, vec3<f32>(-0.055), vec3<f32>(0.055));
}

// 霓虹港。轨道从右岸塔楼伸向远方，水面反光沿倒影起伏。
fn last_train(p: vec2<f32>, c: vec3<f32>, coast: f32, windowLight: f32) -> vec3<f32> {
    let azure = vec3<f32>(0.07, 0.76, 1.0);
    let coral = vec3<f32>(1.0, 0.23, 0.39);
    let departure = smoothstep(0.48, 3.85, egg);
    let carriage = p.x - (0.787+0.339*departure);
    let rail = abs(p.y-(0.584-0.471*(p.x-0.855)));
    let span = smoothstep(-0.145, -0.106, carriage)*(1.0-smoothstep(0.002, 0.022, carriage));
    let metal = span*smoothstep(0.851, 0.864, p.x)*exp(-130.0*rail);
    let cabin = 0.28+0.72*smoothstep(0.12, 0.26, fract(93.0*carriage));
    let bands = 0.5+0.5*sin(p.y*33.0+p.x*9.0+egg*5.0);
    let lights = exp(-4.7*abs(1.0-p.x-egg*0.208))*(0.49+0.51*bands)
                 * max(smoothstep(0.17, 0.40, c.r), smoothstep(0.49, 0.69, c.g));
    let glimmer = exp(-50.0*abs(p.x+0.016*waves(p, time)-0.811-0.217*departure));
    let antenna = (p-vec2<f32>(0.818, 0.289))*vec2<f32>(aspect, 1.0);
    let mast = exp(-42.0*length(antenna))+0.55*exp(-412.0*abs(antenna.y)-24.0*abs(antenna.x));
    return azure*(lights*windowLight*0.73 + mast*0.83)
         + coral*metal*(0.76+cabin) + vec3<f32>(0.93, 0.84, 0.94)*metal*metal*cabin
         + coast*mix(azure, coral, departure)*glimmer*(0.17+0.14*waves(p, time)) + c*windowLight*lights*0.30;
}

// 月球表面。在地球背面隐去轨道和卫星，掠过明暗交界处时泛起短暂眩光。
fn flyby(earth: vec2<f32>, p: vec2<f32>, soil: f32, rim: f32) -> vec3<f32> {
    let a = -1.97+1.63*egg;
    let axis = vec2<f32>(0.179, 0.044);
    let q = mat2x2<f32>(0.927, 0.375, -0.375, 0.927)*earth;
    let d = q-axis*vec2<f32>(cos(a), sin(a));
    let depth = smoothstep(0.094, 0.099, length(earth));
    let radius = length(q/axis);
    let path = abs(radius-1.0)*radius/max(0.0001, length(q/(axis*axis)));
    let orbit = (1.0-smoothstep(0.0003, 0.002, path))*max(depth, step(0.0, q.y));
    let front = max(depth, step(0.0, sin(a)));
    var flare = exp(-430.0*length(d)) + 0.35*exp(-47.0*length(d));
    flare += 0.8*exp(-1050.0*abs(d.y)-61.0*abs(d.x)) + 0.69*exp(-816.0*abs(d.x)-125.0*abs(d.y));
    let atmosphere = exp(-41.0*abs(length(earth)-0.098)) * (0.63+0.37*cos(a));
    let shadow = exp(-41.0*abs(p.y-0.53-0.45*p.x+0.13*cos(a)));
    return vec3<f32>(0.26, 0.59, 1.0)*(atmosphere*0.61 + orbit*0.42 + soil*rim*shadow*0.44)
         + vec3<f32>(1.0, 0.93, 0.72)*flare*front*1.83;
}

// 暮色穹顶。三次钟声从铜穹顶传出，沿途窗灯依次亮起。
fn vespers(p: vec2<f32>, windows: f32, c: vec3<f32>) -> vec3<f32> {
    let q = (p-vec2<f32>(0.894, 0.396))*vec2<f32>(aspect, 1.0);
    let r = length(q);
    var beat = 0.0;
    for (var i = 0; i < 3; i++) {
        let lag = egg-f32(i)*0.72-r*1.68;
        beat += exp(-8.5*abs(lag))+0.29*exp(-53.0*abs(lag));
    }
    let dusk = 1.0-smoothstep(0.42, 0.72, p.y);
    let dome = spot(p-vec2<f32>(0.892, 0.559), vec2<f32>(0.08, 0.145));
    let shine = exp(-44.0*abs(p.x-0.80-0.20*fract(0.34*egg)+p.y*0.025));
    let bell = exp(-33.0*r)+0.69*exp(-380.0*abs(q.x)-30.0*abs(q.y))
               + 0.87*exp(-441.0*abs(q.y)-23.0*abs(q.x));
    let amber = vec3<f32>(1.0, 0.55, 0.17);
    return amber*(windows*(0.29+0.95*beat) + bell*(0.57+0.48*beat)
                + dome*shine*0.37 + dusk*beat*exp(-2.0*r)*0.064)
         + (vec3<f32>(0.055, 0.011, 0.068)-0.39*c)*dusk;
}

// 春日农场。彩虹和河中映色沿用像素画的阶梯边缘，山脊遮住两端。
fn orchard(p: vec2<f32>, water: f32, leaves: f32) -> vec3<f32> {
    let px = vec2<f32>(768.0, 432.0);
    let q = (floor(p*px)+0.5)/px;
    let field = length((q-vec2<f32>(0.49, 0.704))*vec2<f32>(aspect, 1.0));
    let ribbon = (0.596-field)*62.0;
    let visible = step(0.0, ribbon)*(1.0-step(6.0, ribbon));
    let mountains = 1.0-smoothstep(0.37, 0.58, abs(p.x-0.483)*0.59+p.y-0.145);
    let sweep = smoothstep(0.0, 0.19, 0.63*egg + q.x - 0.99);
    let band = 0.62+0.36*cos(vec3<f32>(0.0, -2.09, -4.18)+floor(ribbon)*0.89);
    let ripples = 0.5+0.5*sin(163.0*q.y-egg*5.6);
    let caustic = 0.68+0.31*cos(vec3<f32>(0.0, -2.09, -4.18)+q.x*52.0+q.y*31.0+ripples);
    return visible*sweep*mountains*(band-vec3<f32>(0.61, 0.80, 0.78))*0.65
         + caustic*water*(0.084+0.11*ripples)
         + vec3<f32>(0.15, 0.077, 0.015)*leaves*exp(-56.0*abs(q.x-0.84+0.19*egg));
}

// 风之旷野。沿破拱内沿点亮，微光被下方草坡截住。
fn gate_wind(p: vec2<f32>, c: vec3<f32>, gust: f32) -> vec3<f32> {
    var q = (p-vec2<f32>(0.837, 0.549))*vec2<f32>(aspect, 1.0);
    q.x += 0.23*q.y;
    let arch = length(vec2<f32>(q.x, min(q.y, 0.0))/vec2<f32>(0.087, 0.139));
    let foot = 1.0-smoothstep(0.603, 0.623, p.y+0.31*(p.x-0.835));
    let edgeLight = exp(-9.0*abs(arch-1.0));
    let wisps = 0.5+0.5*sin(q.x*326.0+4.0*sin(43.0*q.x+1.4*egg)+7.0*q.y);
    let inside = 1.0-smoothstep(0.88, 1.04, arch);
    let veil = inside*(0.07+0.21*wisps)*smoothstep(-0.124, 0.028, q.y);
    let wind = exp(-48.0*abs(p.y-0.596-0.107*(0.84-p.x)-0.027*sin(p.x*12.0+egg*3.0)));
    let filterLight = (vec3<f32>(0.04, 0.51, 0.52)-c)*inside*0.64;
    return foot*(vec3<f32>(0.51, 1.0, 0.75)*(0.47*edgeLight + veil) + filterLight)
         + vec3<f32>(0.96, 0.78, 0.33)*(wind*gust*0.27 + 0.061*spot(q, vec2<f32>(0.189, 0.229)));
}

// 蘑菇浅滩。每一粒泡泡折射自己的背景，边缘的色散和顶面高光跟随法线。
fn bubbles(p: vec2<f32>, initial: vec3<f32>, amount: f32) -> vec3<f32> {
    var rgb = initial;
    if (p.x < 0.37 || p.y > 0.81) { return rgb; }
    for (var i = 0; i < 5; i++) {
        let k = f32(i);
        let f = (egg - 0.37*k)/3.32;
        if (f <= 0.0 || f >= 1.0) { continue; }
        let r = (0.019+0.024*fract(0.34+0.65*k))*smoothstep(0.0, 0.14, f);
        let start = select(vec2<f32>(0.792, 0.664), vec2<f32>(0.887, 0.54), (i & 1) == 0);
        let center = start - vec2<f32>(0.28*f+0.032*sin(f*9.0+k), 0.493*f+0.087*f*f);
        let d = (p-center)*vec2<f32>(aspect, 1.0);
        if (length(d) > r+0.002) { continue; }
        let n = d/max(0.0001, r);
        let edge = length(n);
        let fresnel = smoothstep(0.68, 1.0, edge);
        let bounce = 1.0-smoothstep(0.067, 0.245, length(n+vec2<f32>(0.35, 0.54)));
        let bent = scene(mix(center, p, 0.69+0.115*edge));
        let hue = 0.71+0.28*cos(vec3<f32>(0.9, 2.7, 5.1)+n.y*3.8+0.84*k);
        var surface = mix(bent, hue, 0.56*fresnel+0.08);
        surface += vec3<f32>(0.15*fresnel + 0.4*bounce);
        let cover = (1.0-smoothstep(r-0.0015, r+0.001, length(d)))*(1.0-smoothstep(0.86, 1.0, f));
        rgb = mix(rgb, surface, amount*cover);
    }
    return rgb;
}

// 西部牧场。日轮沉到台地背后，河面上的碎金被水波拉长。
fn sundown(p: vec2<f32>, c: vec3<f32>) -> vec3<f32> {
    let sun = vec2<f32>(0.723+0.027*egg, 0.274+0.441*smoothstep(0.0, 4.15, egg));
    let d = (p-sun)*vec2<f32>(aspect, 1.0);
    let sky = (1.0-smoothstep(0.652, 0.703, p.y))*smoothstep(0.54, 0.713, c.g)
              * max(1.0-smoothstep(0.45, 0.61, p.y), smoothstep(0.044, 0.156, c.r-c.b));
    let disc = 1.0-smoothstep(0.073, 0.078, length(d));
    let rays = exp(-5.6*length(d));
    let copper = vec3<f32>(1.0, 0.52, 0.22);
    let river = smoothstep(0.739, 0.859, p.y)*(1.0-smoothstep(0.025, 0.12, c.r-c.b))
                * smoothstep(0.55, 0.78, c.b);
    let water = river*(0.69+0.31*waves(p, time))*exp(-2.8*abs(d.x));
    var skyLight = c*mix(vec3<f32>(0.71, 0.60, 0.77), vec3<f32>(0.99, 0.78, 0.50), smoothstep(0.01, 0.601, p.y));
    skyLight += vec3<f32>(0.19, 0.064, 0.017)*smoothstep(-0.13, 0.22, c.r-c.b) + copper*rays*0.41;
    skyLight = mix(skyLight, vec3<f32>(1.0, 0.955, 0.741), disc);
    let ground = c*vec3<f32>(1.0, 0.789, 0.701) + vec3<f32>(0.024, 0.0, 0.033);
    return mix(ground, skyLight, sky) + copper*water;
}

fn paint(p: vec2<f32>, c: vec3<f32>) -> vec3<f32> {
    // 交互半径以画布高度计；特效地标全部按原图坐标定位。
    let screen = (p-crop.zw)/crop.xy;
    let scale = vec2<f32>(aspect, 1.0)/crop.y;
    let cursor = (p-pointer)*scale;
    let touch = (p-click.xy)*scale;
    let pen = hover*spot(cursor, vec2<f32>(0.24));
    let age = max(0.0, click.z);
    let hit = 1.0-smoothstep(0.05, 2.35, age);
    let ring = hit*(1.0-smoothstep(0.0, 0.10, abs(length(touch)-age*0.32)));
    let pool = hit*spot(touch, vec2<f32>(0.28 + age*0.1));
    let beam = pen*pen + pool*0.78 + ring*0.56;
    let sky = 1.0-smoothstep(0.32, 0.54, p.y);
    let edge = smoothstep(0.0, 0.035, min(min(screen.x, screen.y), min(1.0-screen.x, 1.0-screen.y)));
    let surprise = smoothstep(0.0, 0.55, egg)*(1.0-smoothstep(3.35, 4.8, egg));
    var coord = p;
    var rgb = vec3<f32>(0.0);
    var light = vec3<f32>(1.0, 0.8, 0.48);

    if (classic == 0) {
        light = vec3<f32>(0.28, 0.82, 1.0);
        let coast = smoothstep(0.828, 0.845, p.y)*smoothstep(0.207, 0.233, p.x-1.06*(p.y-0.83));
        if (coast > 0.0) {
            let d = length(touch*vec2<f32>(1.0, 2.65))-age*0.43;
            let ripple = hit*(1.0-smoothstep(0.0, 0.19, abs(d)))*sin(99.0*d);
            let w = waves(p, time)+ripple*1.8+pen*sin(107.0*length(cursor)-3.0*time);
            coord += vec2<f32>(0.0024, 0.0011)*w*edge*coast;
            rgb = light*coast*(0.036*w+0.11*max(ripple, 0.0));
        }
        let tower = smoothstep(0.32, 0.8, max(c.g, c.r))*smoothstep(0.2, 0.6, c.b);
        let trail = fract(0.061*time);
        let track = spot(p-vec2<f32>(0.855+trail*0.155, 0.584-0.073*trail), vec2<f32>(0.041, 0.013));
        rgb += tower*c*(0.12*sin(13.0*p.x-1.35*time)+0.42*beam) + vec3<f32>(1.0, 0.38, 0.34)*track*track*0.52;
        if (surprise > 0.0) { rgb += surprise*last_train(p, c, coast, tower); }
    } else if (classic == 1) {
        light = vec3<f32>(0.46, 0.69, 1.0);
        let soil = smoothstep(0.53, 0.75, p.y);
        let earth = (p-vec2<f32>(0.697, 0.33))*vec2<f32>(1.777, 1.0);
        let corona = spot(earth, vec2<f32>(0.161));
        let glint = 1.0-smoothstep(0.0, 0.009, abs(length(earth)-0.097));
        let terminator = smoothstep(-0.02, 0.08, earth.x);
        let sun = 0.5+0.5*sin(0.32*time+11.0*p.x-4.0*p.y);
        let px = vec2<f32>(1.7, 0.0)/u_rune.tex[0].atlas_uv.zw;
        let grad = vec2<f32>(scene(p+px).b-c.b, scene(p+px.yx).b-c.b);
        let n = normalize(vec3<f32>(grad*7.0, 1.0));
        let ray = normalize(vec3<f32>(1.0-2.0*sun, 0.45, 0.25)+vec3<f32>(cursor*beam*7.0, beam));
        let rim = max(dot(n, ray), 0.0);
        rgb += light*(soil*(0.17*rim+0.22*beam)*c.b
            + corona*terminator*(0.073+0.058*sun+glint*(0.14+0.22*hit)));
        if (surprise > 0.0) { rgb += surprise*flyby(earth, p, soil, rim); }
    } else if (classic == 2) {
        let lit = smoothstep(0.16, 0.44, c.r-c.b)*smoothstep(0.51, 0.87, c.r);
        let valley = spot(p-vec2<f32>(0.49, 0.733), vec2<f32>(0.285, 0.089));
        let fog = sin(24.0*p.x+60.0*p.y-0.45*time)+sin(128.0*p.y+9.0*p.x+0.29*time);
        let lamplight = sin(42.0*p.x+22.0*p.y-0.83*time);
        rgb += vec3<f32>(0.64, 0.77, 1.0)*valley*(0.052+0.025*fog)
             + vec3<f32>(1.0, 0.62, 0.25)*lit*(0.1*lamplight+ring*0.67+0.36*hit+0.33*pen);
        if (surprise > 0.0) { rgb += surprise*vespers(p, lit, c); }
    } else {
        var shift = vec2<f32>(sky*sin(0.143*time+1.5*p.y)*0.021, 0.0);
        let breeze = sin(p.x*22.0+p.y*34.0-1.55*time+sin(15.0*p.y-0.7*time));
        let water = smoothstep(0.03, 0.19, c.b-c.r)*smoothstep(0.68, 0.81, p.y);
        let sun = sin(p.x*8.0-p.y*3.0-0.47*time+sin(p.y*10.0+0.33*time));
        let w = waves(p, time);
        var sheen = 0.0;
        if (classic == 3) {
            let leaves = smoothstep(0.015, 0.14, c.g-c.b)*smoothstep(0.68, 0.88, p.y);
            shift.x += leaves*0.0017*(breeze+1.6*ring+pen);
            shift.y += water*0.0024*w;
            sheen = leaves*(0.068*sun+0.092*ring)+water*0.078*w;
            if (surprise > 0.0) { rgb += surprise*orchard(p, water, leaves); }
        } else if (classic == 4) {
            let slope = smoothstep(0.93, 0.98, p.y+0.27*p.x);
            let grass = slope*smoothstep(0.0, 0.23, c.g-c.b);
            var wind = breeze+0.39*sin(53.0*p.x+24.0*p.y-2.1*time)+2.0*ring+pen;
            if (surprise > 0.0) {
                let gust = exp(-37.0*abs(p.x-0.86+egg*0.254));
                wind += (2.0+sin(p.y*53.0))*gust*surprise;
                rgb += surprise*(gate_wind(p, c, gust)+vec3<f32>(0.079, 0.19, 0.095)*grass*gust);
            }
            shift += vec2<f32>(0.0027, -0.0013)*wind*grass;
            shift.x += water*0.002*w;
            sheen = (0.05*wind+0.071*sun)*grass+water*(0.028+0.038*w);
        } else if (classic == 5) {
            let isle = smoothstep(0.406, 0.46, p.y)*(1.0-smoothstep(0.55, 0.58, p.y))
                       * (1.0-smoothstep(0.198, 0.238, p.x));
            let bob = sin(time*1.45-11.0*p.x);
            shift.y += isle*(0.008*bob+0.017*hit*sin(age*8.0)+0.009*pen);
            shift.x *= 1.0-isle;
            shift.y += water*0.002*w;
            let cap = spot(p-vec2<f32>(0.9, 0.57), vec2<f32>(0.078, 0.072));
            sheen = cap*(sun*0.074+beam*0.14)+water*0.046*w;
            light = vec3<f32>(1.0, 0.63, 0.49);
        } else {
            let valley = smoothstep(0.59, 0.8, p.y);
            let river = valley*(1.0-smoothstep(0.025, 0.12, c.r-c.b))*smoothstep(0.55, 0.78, c.b);
            let ridge = 1.0-smoothstep(0.0, 0.19, abs(p.y-0.675));
            shift.x += w*river*0.0019;
            sheen = valley*0.079*sun + river*0.064*w + ridge*(0.034+0.025*breeze+0.11*hit);
        }
        coord += shift*edge;
        rgb += light*sheen;
    }
    rgb += postcard(coord) + light*beam*(select(0.078, 0.12, classic < 3)) + c*(0.052*ring);
    if (classic == 5 && surprise > 0.0) { rgb = bubbles(p, rgb, surprise); }
    if (classic == 6 && surprise > 0.0) { rgb = mix(rgb, sundown(p, rgb), surprise); }
    return clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0));
}
