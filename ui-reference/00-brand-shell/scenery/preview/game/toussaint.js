window.gameScenes.toussaint = {
  hotspot: [.79, .35, .16],
  hint: '点鲍克兰宫殿，看暮色里的蝠群',
  shader: `
// 距离统一按原画高度计。塔尖、湖岸和藤架跟随取景裁切。
vec2 metric(vec2 v) { return v * vec2(aspect, 1.0); }
float pool(vec2 v) {
    float falloff = max(0.0, 1.0 - dot(v, v));
    return falloff * falloff;
}
float glint(vec2 v, float radius) {
    vec2 d = abs(v) / radius;
    float halo = 1.0 / (1.0 + 12.0 * dot(d, d));
    float beam = max(0.0, 1.0 - min(d.x, d.y)*24.0) * pool(d*vec2(0.7, 1.0));
    return 1.65*halo*halo + beam;
}

// 一阵风卷起前景花瓣。用局部弯折和翻面让绯红花瓣在逆光中透出金边。
vec3 poppies(vec3 rgb, vec2 d, float t, float pixel) {
    vec2 wind = vec2(0.084*t*t - 0.024*t, 0.088*t*t - 0.245*t);
    vec2 p = d - wind;
    if (abs(p.x) > 0.31 || abs(p.y) > 0.22) return rgb;
    float spread = 1.0 - exp(-3.8*t);
    float life = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(1.56, 2.75, t));
    for (int i = 0; i < 7; ++i) {
        float seed = float(i);
        float angle = seed * 2.39996 + 0.54*t;
        float depth = fract(seed*0.391 + 0.08);
        vec2 axis = vec2(cos(angle), sin(angle));
        vec2 lift = vec2(0.034*sin(t*4.0+seed), 0.043*cos(t*3.0+angle));
        vec2 center = spread * (axis * (0.08 + 0.14*depth) * vec2(1.0, 0.75) + lift);
        vec2 q = p - center;
        float size = (0.008 + 0.008*depth) * (1.0 + 0.25*t);
        if (dot(q,q) > 4.0*size*size) continue;
        float roll = 1.7*t + angle + 0.7*sin(4.0*t + seed);
        float tilt = sin(4.5*t + angle);
        vec2 a = vec2(cos(roll), sin(roll));
        vec2 f = vec2(dot(q, a), dot(q, vec2(-a.y, a.x))) / size;
        float thickness = 0.19 + 0.58*abs(tilt);
        f.y = (f.y + 0.33*f.x*f.x - 0.13) / thickness;
        f.x *= 1.0 + 0.32*clamp(f.y, -1.0, 1.0);
        float ridge = cos(7.0*f.x + 0.6*f.y);
        float edge = length(f) - 0.91 + 0.068*ridge;
        float aa = 0.78*pixel / (size*thickness);
        float alpha = 1.0 - smoothstep(-aa, aa, edge);
        float light = clamp(0.51 - 0.37*f.y + 0.25*tilt + 0.053*ridge, 0.0, 1.0);
        vec3 ink = mix(vec3(0.43,0.034,0.086), vec3(1.0,0.26,0.08), light);
        ink += vec3(0.19,0.22,0.06)*smoothstep(-0.28,0.08,edge);
        rgb = mix(rgb, ink, life * alpha);
    }
    return rgb;
}

// 翼尖滞后于翼根。膜翼下缘两段内凹，振翅时收起并斜掠塔楼上方。
float bat(vec2 q, float phase, float aa) {
    float x = abs(q.x);
    float fold = sin(phase - 0.88*x);
    float crest = x * (0.16 + 0.65*fold) + 0.135*sin(3.14*x);
    float scallop = abs(fract(x*2.0 + 0.11) - 0.5);
    float width = (0.18 + 0.41*scallop*scallop) * (1.0 - x*x) * (0.85 + 0.25*fold);
    float wing = max(x - 1.0, abs(q.y + crest) - width);
    float body = length(q*vec2(1.0, 0.49)) - 0.135;
    return 1.0 - smoothstep(-aa, aa, min(wing, body));
}
vec3 duskFlight(vec3 rgb, vec2 uv, float t, float pixel) {
    float u = (t-0.56) / 4.92;
    float x = 0.79 - u*(0.5 + 0.42*u);
    float y = 0.31 - 0.125*sin(3.14*u) - 0.062*u;
    vec2 p = metric(uv - vec2(x,y));
    if (abs(p.x)>0.31 || abs(p.y)>0.17) return rgb;
    float spread = smoothstep(0.0, 0.34, u);
    for (int i = 0; i < 12; ++i) {
        float seed = float(i);
        float z = fract(0.4142*seed + 0.07);
        float band = fract(seed*0.618);
        float trail = 0.44 * (band-0.52);
        float arc = (z-0.5)*0.12 + 0.035*sin(4.0*t+seed) + 0.08*trail;
        vec2 q = p - vec2(trail,arc)*spread;
        float size = (0.007 + 0.024*z*z)*(0.26 + 0.87*smoothstep(0.04,0.48,u));
        if (dot(q,q)>2.2*size*size) continue;
        float angle = 0.34*cos(3.7*t + seed) + 0.27*cos(3.14*u);
        vec2 a = vec2(cos(angle), sin(angle));
        q = vec2(dot(q,a), dot(q,vec2(-a.y,a.x))) / size;
        float opacity = bat(q, seed + t*(14.0 + 6.5*z), 0.76*pixel/size);
        rgb = mix(rgb, vec3(0.102,0.035,0.102), opacity*(0.67+0.32*z)*smoothstep(0.0,0.11,u));
    }
    return rgb;
}

// 从拱廊到港口渐次点灯。用原画像素定位，光芯只照亮画中的暗窗。
float lantern(vec2 p, float x, float y, float dark) {
    vec2 d = p - vec2(x,y);
    float core = pool(d / vec2(4.8,8.2)) * dark;
    float halo = pool(d / 17.0);
    float light = 0.94 + 0.06*sin(time*5.3+x);
    return (core + 0.21*halo)*light;
}

vec3 paint(vec2 uv, vec3 col) {
    float pixel = max(fwidth(uv.y), 0.00001);
    float t = time, x = uv.x, y = uv.y;
    float dusk = smoothstep(0.0,1.56,egg) * (1.0 - smoothstep(4.92,7.32,egg));
    vec2 mouse = metric(uv-pointer);
    vec2 tap = metric(uv-click.xy);
    float bounce = click.z;
    float proximity = hover * pool(mouse/0.217);
    float hit = 1.0 - smoothstep(0.04,1.6,bounce);
    float front = length(tap) - 0.42*bounce;
    float ring = hit * pool(vec2(front/0.082,0.0));

    // 云沿两翼缓行，远山、塔楼与柏树轮廓保持静止。
    float cloudLine = 0.10 + 0.24*smoothstep(0.145,0.215,x) - 0.18*smoothstep(0.59,0.784,x)
                    + 0.16*smoothstep(0.837,0.926,x);
    float drift = (1.0-smoothstep(cloudLine-0.084,cloudLine,y));
    vec2 offset = vec2(0.013*drift*sin(t*0.126 + y*4.1),0.0);

    // 近藤、远田用不同的风速与振幅。整枝位移，不单独扭动绿色像素。
    float vine = (1.0-smoothstep(0.046,0.127,x-0.154*y*y))
               * smoothstep(0.05,0.13,y);
    float rows = smoothstep(0.70,0.92,y) * smoothstep(0.09,0.35,col.g-col.b);
    float gust = sin(17.0*x+9.6*y-1.74*t+0.46*sin(6.2*y-0.52*t));
    float flutter = sin(49.0*x+28.0*y-3.55*t);
    float breeze = gust + 0.37*flutter + 2.8*ring + 2.3*proximity;
    offset += vec2(1.0,-0.43) * (0.00183*vine + 0.00065*rows) * breeze;

    // 湖面上界取港口码头下沿，下界沿前景山坡收窄。高光沿原画的反射带闪烁。
    float farBank = 0.601 + 0.059*smoothstep(0.44,0.91,x);
    float nearBank = 0.776 - 0.89*(x-0.58)*(x-0.58);
    float lake = smoothstep(farBank,farBank+0.009,y) * (1.0-smoothstep(nearBank-0.02,nearBank,y))
               * smoothstep(0.19,0.25,x) * (1.0-smoothstep(0.87,0.92,x));
    lake *= smoothstep(-0.09,0.08,col.b-col.r) + 0.55*smoothstep(0.86,0.99,col.r)*smoothstep(0.74,0.92,col.g);
    lake = min(1.0, lake);
    float summer = 0.5 + 0.5*sin(x*11.0 + y*6.4 - 0.57*t + 0.36*sin(12.0*y + 0.5*t));
    float glitter = 0.0;
    float reflection = 0.0;
    if (lake > 0.0) {
        float swell = sin(163.0*y+18.0*x-1.64*t);
        float wave = sin(451.0*y-32.0*x+1.48*swell+2.4*t);
        float d = length(tap*vec2(1.0,3.3))-0.47*bounce;
        float wake = hit*pool(vec2(d/0.17,0.0))*sin(d*93.0);
        float ripples = 0.4*swell + 0.6*wave + wake*2.36
                      + proximity*sin(104.0*length(mouse*vec2(1.0,3.1))-4.0*t);
        offset.y += lake*0.0018*ripples;
        float beam = pool(vec2((x-0.352-0.017*swell)/0.144,0.0));
        float spark = noise(vec2(173.0*x-0.77*t,651.0*y+wave));
        glitter = lake*(smoothstep(0.63,0.94,spark)*(0.054+beam*0.51+proximity*0.62)
                 + 0.049*ripples + 0.21*max(wake,0.0));
        if (dusk > 0.0 && x > 0.635 && x < 0.812) {
            // 港口灯下，反光随水波破碎，朝前景渐宽、渐暗。
            float depth = smoothstep(farBank,farBank+0.084,y);
            float spread = 0.0035 + depth*0.013;
            float u = x + (0.003+0.011*depth)*ripples;
            vec3 distA = (u - vec3(0.6615,0.7045,0.7201))/spread;
            vec3 distB = (u - vec3(0.7297,0.7697,0.7799))/spread;
            vec3 shards = max(vec3(0.0),1.0 - min(distA*distA,distB*distB));
            reflection = dot(shards,shards)*lake*smoothstep(0.36,0.82,spark)
                       * (1.0-depth)*smoothstep(1.78,2.39,egg);
        }
    }
    float edge = min(min(x,1.0-x),min(y,1.0-y));
    offset += tap * ring * 0.019;
    vec3 rgb = scene(uv + offset*smoothstep(0.0,0.024,edge));
    vec3 honey = vec3(1.0,0.78,0.41);
    rgb += honey * (glitter + (vine+rows)*(summer-0.5)*0.103);
    rgb += honey * (proximity*0.114 + ring*0.172 + 0.21*hit*pool(tap/0.114));
    rgb += vec3(0.13,0.082,0.025)*proximity*pool((mouse-vec2(0.041,-0.047))/0.063);

    // 彩蛋。天光、石城、湖面的反射分别进入酒红色黄昏。
    if (dusk > 0.0) {
        float luma = dot(rgb,vec3(0.2126,0.7152,0.0722));
        vec3 velvet = vec3(0.059,0.027,0.105) + rgb*vec3(0.365,0.19,0.31)
                    + vec3(0.453,0.212,0.084)*smoothstep(0.45,0.97,luma);
        vec2 sun = metric(uv-vec2(0.344,0.315+0.011*egg));
        float sky = smoothstep(0.725,0.961,col.b)*(1.0-smoothstep(0.367,0.510,y));
        float bloom = 1.0/(1.0+19.0*dot(sun,sun));
        float disk = 1.0-smoothstep(0.024-pixel,0.024+pixel,length(sun));
        float ridge = 0.377 + 0.45*abs(x-0.34);
        disk *= 1.0-smoothstep(ridge-pixel,ridge+pixel,y);
        velvet += vec3(0.73,0.25,0.031)*(bloom + 0.21*y)*sky;
        velvet += vec3(0.82,0.59,0.37)*disk*sky;
        velvet += lake*vec3(0.91,0.39,0.076)*(0.16+glitter+0.42*smoothstep(0.67,0.99,luma));
        velvet += vec3(0.87,0.52,0.15)*reflection;
        if (x > 0.63 && x < 0.84 && y > 0.34 && y < 0.65) {
            vec2 p = uv * vec2(1672.0,941.0);
            float dark = 1.0 - smoothstep(0.45,0.72,luma);
            float lights = lantern(p,1284.0,361.0,dark) + lantern(p,1302.0,359.0,dark)
                         + lantern(p,1321.0,358.0,dark) + lantern(p,1344.0,356.0,dark)
                         + lantern(p,1174.0,410.0,dark) + lantern(p,1187.0,408.0,dark)
                         + lantern(p,1209.0,406.0,dark) + lantern(p,1226.0,404.0,dark)
                         + lantern(p,1106.0,584.0,dark) + lantern(p,1178.0,588.0,dark)
                         + lantern(p,1204.0,586.0,dark) + lantern(p,1220.0,586.0,dark)
                         + lantern(p,1287.0,586.0,dark) + lantern(p,1304.0,583.0,dark);
            velvet += vec3(1.1,0.76,0.24)*lights*smoothstep(0.36,1.02,egg-2.2*y);
        }
        rgb = mix(rgb, velvet, dusk);
        if (egg > 0.56 && egg < 5.84) rgb = duskFlight(rgb,uv,egg,pixel);
    }

    // 扫过三个金属尖顶，按真实的塔高依次亮起。
    vec2 high = metric(uv-vec2(0.7914,0.201));
    float w = mod(t,9.2);
    float rays = glint(high,0.031)*(0.16+1.52*pool(vec2((w-1.31)/0.75,0.0))+proximity);
    rays += glint(metric(uv-vec2(0.761,0.259)),0.022)*pool(vec2((w-2.1)/0.52,0.0));
    rays += glint(metric(uv-vec2(0.722,0.321)),0.022)*pool(vec2((w-2.6)/0.54,0.0));
    rays += glint(high,0.11) * 1.8 * (1.0-smoothstep(0.0,0.96,egg));
    rgb += vec3(1.0,0.84,0.54)*rays;
    if (bounce < 2.75 && abs(egg-bounce) > 0.01) rgb = poppies(rgb,tap,bounce,pixel);
    return rgb;
}
`
};
