window.gameScenes.commonwealth = {
  hotspot: [0.786, 0.355, 0.195],
  hint: '点击红火箭，唤来辐射风暴',
  shader: `
const vec2 needle = vec2(.825, .172);
const vec3 phosphor = vec3(.49, 1., .52);
const vec3 honey = vec3(1., .78, .39);
const vec3 luminance = vec3(.213, .715, .072);

float halo(vec2 uv, vec2 center, vec2 radii) {
    vec2 q = (uv - center) / radii;
    float h = max(0., 1. - dot(q,q));
    return h*h;
}

// 两台油泵的表盘、车棚吊灯和灯下的路面各有自己的光斑。
vec3 restorePower(vec2 p, float level) {
    float meters = halo(p, vec2(.658, .752), vec2(.012, .019))
                 + halo(p, vec2(.746, .743), vec2(.012, .019));
    float fixture = halo(p, vec2(.675, .647), vec2(.015, .008));
    float scatter = halo(p, vec2(.675, .656), vec2(.061, .053));
    float ground  = halo(p, vec2(.673, .829), vec2(.083, .021));
    return (honey * (fixture*.70 + scatter*.31 + ground*.20) + phosphor*meters*.48) * level;
}

// 闪电折线的终点锁定到原画坐标。第一次放电在火箭尖端，第二次落在路边电杆。
float channelX(float h, float slant, float seed) {
    float n = noise(vec2(h*22., seed)) - .5;
    n += .31*(noise(vec2(h*97., seed+2.)) - .5);
    n += .10*(noise(vec2(h*326., seed+7.)) - .5);
    return slant*h + smoothstep(0., .045, h)*.084*n;
}

float discharge(vec2 d, float slant, float seed, float px) {
    if (d.y < -px || abs(d.x) > .47) return 0.;
    float mainLine = abs(d.x - channelX(d.y, slant, seed));
    float root = channelX(.077, slant, seed);
    float twig = abs(d.x - root - channelX(d.y-.077, -.85*slant, seed+4.));
    float branch = smoothstep(.077,.082,d.y) * (1.-smoothstep(.125,.21,d.y));
    float core = 1.-smoothstep(.0005,.0015+px,mainLine);
    float fork = branch * (1.-smoothstep(.0002,.001+px,twig));
    return .39*exp(-105.*mainLine) + .84*core + .58*fork;
}

// 风暴由右向左卷过。天空靠颜色和高度分离，站棚、树、电线不会被云层盖住。
vec3 radstorm(vec2 p, vec3 rgb, vec2 scale, float px, float storm) {
    float sky = (1. - smoothstep(.675,.738,p.y))
              * max(smoothstep(-.035,.13,rgb.b-rgb.r)*smoothstep(.4,.76,rgb.b),
                    smoothstep(.62,.94,min(rgb.g, rgb.b))*(1.-smoothstep(.13,.26,rgb.r-rgb.b)));
    float bank = smoothstep(0., 1.18, egg - (1.-p.x)*.66);
    float power = storm*bank;
    float pulseA = smoothstep(1.45,1.60,egg) * (1.-smoothstep(1.65,2.21,egg));
    float pulseB = smoothstep(3.02,3.17,egg) * (1.-smoothstep(3.24,4.03,egg));
    vec2 a = (p-needle)*scale*vec2(1.,-1.);
    vec2 b = (p-vec2(.182,.44))*scale*vec2(1.,-1.);
    float arc = 0.;
    if (pulseA > 0.) arc += pulseA * discharge(a, -.93, 5., px);
    if (pulseB > 0.) arc += pulseB * discharge(b, .46, 14., px);
    float glow = exp(-4.4*length(a))*pulseA + .84*exp(-4.8*length(b))*pulseB;

    vec3 overcast = rgb * vec3(.62,.76,.50) + vec3(.015,.065,.024);
    vec3 ion = vec3(.89,1.,.61);
    if (sky > .001) {
        vec2 q = p * vec2(4.1,6.7) + vec2(egg*.33, .05*egg);
        float billow = noise(q);
        billow += .46*noise(q*2.81 + billow*.83 - vec2(0.,egg*.31));
        billow += .15*noise(q*6.4 + vec2(0.,egg*.36));
        float light = smoothstep(.12,1.61,billow + .84*p.y - .17);
        vec3 cloud = mix(vec3(.076,.179,.16), vec3(.79,.83,.34), light);
        overcast = mix(overcast, cloud*.81 + .19*rgb, sky);
    }
    overcast += ion*(arc + glow*(.47 + sky*.18));
    float current = smoothstep(1.55,1.7,egg) * (1.-smoothstep(3.45,4.85,egg));
    overcast += restorePower(p,current*(.84+.16*sin(13.*egg)));
    return mix(rgb,overcast,power);
}

// 绿磷扫描从落点外扩。保留底图的明度与轮廓，四角卡线向落点收拢后消退。
vec3 survey(vec3 rgb, vec2 d, float contour, float px, float age) {
    float radius = length(d);
    float front = radius - .62*age;
    float release = 1.-smoothstep(.72,1.73,age);
    float sweep = (1.-smoothstep(.007,.15,abs(front+.056))) * release;
    float line = (1.-smoothstep(.001,.003+px,abs(front))) * release;
    float tube = .91 + .09*cos(1.47*gl_FragCoord.y + 4.5*age);
    vec3 trace = vec3(.032,.15,.085)+phosphor*(dot(rgb,luminance)*.70 + contour*.55);
    rgb = mix(rgb,trace*tube,sweep*.70);
    rgb += phosphor*(line*.52 + contour*sweep*.20);

    vec2 corner = abs(d) - vec2(.076,.053) * (1.+1.33*exp(-9.*age));
    float dist = max(corner.x,corner.y);
    float bracket = (1.-smoothstep(.0008,.0015+px,abs(dist)))
                  * smoothstep(-.021,-.019,min(corner.x,corner.y));
    float lock = smoothstep(.02,.19,age)*(1.-smoothstep(.64,1.22,age));
    rgb = mix(rgb, vec3(.018,.25,.12), bracket*lock*.80);
    return rgb + phosphor*lock*bracket*smoothstep(-.001,.0005,dist)*.86;
}

vec3 paint(vec2 uv, vec3 col) {
    vec2 scale = vec2(aspect, 1.);
    float px = max(fwidth(uv.y), .00025);
    float contour = smoothstep(.025,.32, fwidth(dot(col,luminance)));
    float storm = smoothstep(0., .43, egg) * (1.-smoothstep(4.28,6.30,egg));
    vec2 cursor = (uv-pointer)*scale;
    float proximity = hover*(1.-smoothstep(.015,.163,length(cursor)));
    float surveyAge = abs(egg-click.z) < .045 ? 100. : click.z;
    vec3 rgb = col;

    // 云隙的暖光沿天际线移动，电线、树梢和火箭轮廓保留原位。
    if (uv.y < .70) {
        float air = smoothstep(.48,.89,col.b)*(1.-smoothstep(.54,.7,uv.y));
        float breakLight = noise(uv*vec2(4.,6.)+vec2(.104*time,0.));
        rgb += vec3(.074,.048,.022)*air*(breakLight-.48);
    }
    // 贴地的折射只落在远处路面，枯草在近景迎风倾斜，车身不跟着动。
    if (uv.y > .70) {
        float haze = halo(uv,vec2(.435,.798),vec2(.157,.091));
        float verge = smoothstep(.48,.76,abs(uv.x-.52)*aspect);
        float straw = verge*smoothstep(.13,.36,col.r-col.b)*smoothstep(.824,.935,uv.y);
        float wind = sin(uv.x*35.+uv.y*13.-2.3*time + .77*sin(uv.x*12.+time));
        float shimmer = sin(uv.y*490.+time*2.8+sin(uv.x*113.-time*3.));
        shimmer += .59*sin(uv.y*237.+uv.x*37.-time*4.);
        vec2 bend = vec2(straw*wind*.00168*(1.+storm+proximity), haze*shimmer*.00129);
        rgb = scene(uv+bend);
        float dust = noise(uv*vec2(7.,73.) - vec2(time*.53,wind*.29));
        float drift = halo(uv,vec2(.495,.837),vec2(.424,.113));
        rgb = mix(rgb,vec3(1.,.843,.625),drift*(.26+.23*storm)*smoothstep(.31,.93,dust));
    }

    // 跟随鼠标的珐琅亮边。远离鼠标时，烤漆在云隙光下缓慢起伏。
    float red = smoothstep(.12,.39,col.r-col.g)*smoothstep(.54,.79,uv.x);
    float sun = sin(uv.x*19.+uv.y*3.1-time*.69);
    float band = 1.-smoothstep(.0,.029,abs(cursor.x+.27*cursor.y));
    rgb += honey * red * (.036*sun + proximity*(.118 + .23*band));
    rgb = mix(rgb,vec3(.17,.58,.34),proximity*.105);
    rgb += phosphor * proximity * (.066 + .32*contour);
    float metal = hover*(1.-smoothstep(.015,.206,length((pointer-vec2(.786,.355))*scale)));
    rgb += restorePower(uv, .58*metal*(.91+.09*sin(time*6.)));
    if (storm > 0.) rgb = radstorm(uv,rgb,scale,px,storm);
    if (surveyAge < 1.73) rgb = survey(rgb,(uv-click.xy)*scale,contour,px,surveyAge);
    return clamp(rgb,0.,1.);
}
`
};
