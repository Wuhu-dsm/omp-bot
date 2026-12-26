// 工作台共用同一张底图、一个时间轴。图像空间左上为原点，玻璃与猫脸按 CSS 像素定位。
window.makeFragment = (scene, index) => `#version 300 es
precision highp float;
#define THEME ${index}
uniform sampler2D landscape, mark, previous;
uniform float fade;
uniform vec4 oldCrop;
uniform float time, aspect, hover, egg, pulse, focus, pat;
uniform vec2 resolution, viewport, pointer;
uniform vec3 click, warm, tint, cool, paper, chrome, reading;
uniform vec4 crop, tray, card, cat;
uniform bool plain, solid, dark;
uniform int classic;
out vec4 color;

vec3 scene(vec2 uv) { return texture(landscape, uv).rgb; }
float hash21(vec2 p) {
    vec3 s = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    s += dot(s, s.yzx + 33.33);
    return fract((s.x+s.y)*s.z);
}
float noise(vec2 p) {
    vec2 i = floor(p), t = fract(p);
    t = t*t*(3.-2.*t);
    return mix(mix(hash21(i),hash21(i+vec2(1,0)),t.x),
               mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),t.x),t.y);
}
${scene.shader}

float magic() {
#if THEME == 0
    return smoothstep(.0,1.56,egg)*(1.-smoothstep(4.92,7.32,egg));
#elif THEME == 1
    return smoothstep(.0,1.24,egg)*(1.-smoothstep(4.28,6.3,egg));
#elif THEME == 2
    return smoothstep(.0,.16,egg)*(1.-smoothstep(1.65,2.83,egg));
#elif THEME == 3
    return smoothstep(.0,.23,egg)*(1.-smoothstep(5.30,5.53,egg));
#else
    return smoothstep(.0,.55,egg)*(1.-smoothstep(3.35,4.8,egg));
#endif
}

// 沿外框计算圆角玻璃的距离与法线，离指针越近反射越集中。
float rounded(vec2 p, vec4 rect, float r) {
    vec2 q = abs(p - rect.xy - .5*rect.zw) - .5*rect.zw + r;
    return length(max(q,0.)) + min(max(q.x,q.y),0.) - r;
}
vec3 glass(vec2 p, vec2 uv, vec2 mouse, vec3 base, float spell) {
    float outside = rounded(p,tray,tray.y==card.y ? 23. : 26.);
    if (outside>22.) return base;
    float inside = rounded(p,card,23.);
    vec2 q = (p-tray.xy)/tray.zw;
    float beam = hover * exp(-.000063*dot(p-mouse,p-mouse));
    float kick = exp(-3.5*pulse);
    float swell = sin(.67*time + 5.*q.x - .91*q.y);
    float path = 1.6*fract(.116*time) - .30;
    float wave = q.x + .065*q.y;
    vec3 energy;
    float glimmer;
#if THEME == 0
    // 叶隙投影与酒红色内沿，落日先照亮右上方。
    float caustic = sin(16.*wave+time+2.*swell)*sin(9.*wave-.84*time+.77*q.y);
    glimmer = .5+.24*swell+.23*caustic;
    energy = mix(cool,mix(warm,tint,.28+.46*spell),smoothstep(.13,.60,q.x+.26*caustic));
#elif THEME == 1
    // 细分刻度和一道缓行的荧光扫描，风暴放电与车棚灯同相。
    glimmer = .22 + .58*exp(-26.*abs(wave-path)) + .14*swell;
    float live = exp(-8.*abs(egg-1.6)) + exp(-7.*abs(egg-3.2));
    glimmer += .72*live;
    float ticks = smoothstep(.67,.73,fract((p.x-tray.x)/8.));
    glimmer += .22*ticks*(1.-smoothstep(1.,4.,p.y-tray.y));
    energy = mix(tint,cool,clamp(.19 + glimmer + spell*.44,0.,1.));
#elif THEME == 2
    // 冷钢左缘与灯火右缘。刀光向左掠过时带出一条极细的亮面。
    float slash = exp(-47.*abs(wave-(1.23-egg*.89)));
    glimmer = .43+.29*swell + .09*sin(time*3.2+q.x*5.) + .99*slash;
    energy = mix(cool,mix(warm,tint,.72),smoothstep(.28,.90,q.x+.075*swell));
#elif THEME == 3
    // 暮光的金线从左边拱顶开始，蓝白波锋沿右缘收束。
    float ray = exp(-27.*abs(wave - path + .011*swell));
    glimmer = .35+.2*swell+.5*ray;
    energy = mix(mix(warm,tint,.3),cool,smoothstep(.2,.86,wave+.2*ray));
#else
    glimmer = .4+.24*swell+.18*sin(2.3*time-4.*wave);
    energy = mix(warm,cool,smoothstep(.1,.91,wave));
#endif
    float shine = .16 + .57*beam + .29*focus + .28*kick + .3*spell;
    float rim = exp(-.6*abs(outside))+.75*exp(-.67*abs(inside));
    float trace = exp(-.13*abs(outside))+.76*exp(-.12*abs(inside));
    float inner = 1.-smoothstep(-.75,.25,inside);
    vec2 n = normalize(vec2(.001) + (q-.5)*vec2(1.,2.));
    vec2 off = n * (.014*exp(-.22*abs(outside))+.004*trace);
    // 从原画 mip 层取扩散颜色，保留经过灯光调制后的玻璃边缘。
    vec3 frostColor = textureLod(landscape,uv-off,5.2).rgb;
    vec3 film = mix(frostColor,chrome,dark ? .68 : .62);
    film = mix(film,mix(frostColor,paper,dark ? .81 : .77),inner);
    float shineMix = (.045+.047*glimmer+.074*spell+.075*beam+.06*kick);
    film = mix(film,energy,shineMix*(1.-.72*inner));
    if (dark) {
        film *= .86;
        film += energy*trace*(.037+.055*glimmer)*shine;
    } else film += vec3(.019,.014,.01)*(1.-inner);
    float fresnel = rim*(.14+.29*glimmer+.48*beam+.4*kick+.23*spell);
    vec3 edge = mix(energy,vec3(1.),.3+.38*glimmer);
    vec3 rgb = mix(base,film,1.-smoothstep(-.7,.5,outside));
    rgb = mix(rgb,edge,clamp(fresnel,0.,1.));
    rgb += energy*exp(-.16*abs(outside))*shine*(.03+.083*glimmer);
    return rgb;
}

// 耳饰以耳尖为支点，沿用猫头局部坐标。在原稿之外的透明区也能独立投影。
float strokeDistance(vec2 q, vec2 start, vec2 end) {
    vec2 ab=end-start;
    return length(q-start-ab*clamp(dot(q-start,ab)/dot(ab,ab),0.,1.));
}
vec3 gem(vec3 base,vec2 d,float radius,vec3 pigment) {
    vec2 v=d/radius;
    float outer=length(d)-radius;
    float spec=length(v+vec2(.33,.38));
    vec3 enamel=pigment*(.89-.27*v.y)+vec3(.75,.66,.53)*(1.-smoothstep(.05,.34,spec));
    float bezel=smoothstep(-.94,-.12,outer);
    return mix(base,mix(enamel,vec3(.97,.75,.43),bezel),1.-smoothstep(-.5,.5,outer));
}
vec3 charm(vec3 base,vec2 a,float joy,float spell,float near) {
    vec2 u=(a-vec2(.698,.185))*vec2(270.,160.);
    if (abs(u.x)>38. || abs(u.y)>46.) return base;
    float s=.048*sin(time*1.65)+.32*joy*sin(19.*pat)+near*.14;
    u=mat2(cos(s),sin(s),-sin(s),cos(s))*u;
    vec3 brass=vec3(.93,.65,.27);
#if THEME == 0
    // 黑葡萄与一片卷叶。
    vec2 v=u-vec2(4.,-3.);
    vec2 f=vec2(.8*v.x-.6*v.y,.6*v.x+.8*v.y);
    float leaf=length(vec2(f.x/7.9,(f.y+.032*f.x*f.x)/3.2));
    base=mix(base,vec3(.19,.46,.24)+vec3(.26,.24,.08)*smoothstep(-.35,.42,f.y),1.-smoothstep(.85,1.1,leaf));
    base=mix(base,brass,1.-smoothstep(.42,1.22,strokeDistance(u,vec2(-4.,-5.),vec2(.6,4.))));
    vec3 grape=vec3(.56,.098,.266)+spell*vec3(.23,.04,.018);
    base=gem(base,u-vec2(-4.4,3.4),4.8,grape*.87);
    base=gem(base,u-vec2(4.,3.4),4.7,grape);
    base=gem(base,u-vec2(.5,10.1),4.6,grape*.82);
#elif THEME == 1
    // 双极电子管，屏幕扫过时接通指示灯。
    float wave=fract(time*.68);
    vec2 bulb=u-vec2(9.,-17.);
    float d=strokeDistance(u,vec2(1.,1.),vec2(9.,-17.));
    base=mix(base,mix(vec3(.11,.29,.25),brass,1.-smoothstep(.0,.83,d)),1.-smoothstep(1.25,2.1,d));
    base=gem(base,u,6.9,vec3(.18,.33,.28));
    base=gem(base,u,3.7,vec3(.96,.35,.16));
    float on=.4+.55*pow(.5+.5*sin(time*4.),6.)+.43*spell;
    base=gem(base,bulb,4.,mix(vec3(.03,.5,.28),cool,on));
    base+=cool*(.38*on*exp(-.026*dot(bulb,bulb)));
    float ring=abs(length(bulb)-5.-14.*wave);
    base+=cool*(.32+.46*near)*(1.-wave)*(1.-smoothstep(.24,1.1,ring));
#elif THEME == 2
    // 铜扣、红绳与三股流苏，穗尾比猫头晚半拍。
    vec3 red=vec3(.84,.128,.085);
    float t=max(0.,u.y);
    u.x-=.3*t+.0035*t*t*sin(2.5*time-.103*t)*(1.+spell);
    base=mix(base,brass,1.-smoothstep(.55,1.42,strokeDistance(u,vec2(0.),vec2(0.,16.))));
    for (int i=-1;i<2;i++) {
        float j=float(i);
        float d=strokeDistance(u,vec2(j,14.),vec2(j*3.6,32.-abs(j)*3.));
        base=mix(base,red*(1.+.2*j+.19*spell),1.-smoothstep(1.12,1.75,d));
    }
    base=gem(base,u-vec2(0.,12.),3.6,red);
    base=gem(base,u,5.4,brass);
    base=gem(base,u,3.9,red*.85);
#elif THEME == 3
    // 革命时期的三色帽章，绸带摆动的相位略晚于耳尖。
    float v=clamp((u.y-4.)/17.,0.,1.);
    u.x-=v*(3.+2.*sin(time*2.2-1.2*v));
    float ribbon=abs(abs(u.x)-2.7-1.1*v);
    float tip=u.y+abs(ribbon)*1.27;
    base=mix(base,u.x<0.?vec3(.15,.43,.8):vec3(.9,.17,.15),
        (1.-smoothstep(2.1,3.3,ribbon))*smoothstep(2.,3.,u.y)*(1.-smoothstep(21.,22.,tip)));
    float flutes=cos(16.*atan(u.y,u.x));
    float r=length(u)+.38*flutes;
    vec3 silk=mix(vec3(.11,.30,.63),vec3(.99,.93,.8),smoothstep(3.8,4.6,r));
    silk=mix(silk,vec3(.85,.2,.16),smoothstep(6.4,7.1,r))*(.86+.14*flutes);
    base=mix(base,silk,1.-smoothstep(9.,10.,r));
    base=gem(base,u,2.7,warm);
#endif
    return base;
}

// 以原始矢量图为纹理。眨眼只在眼窝内取样，猫头呼吸时字标保持不动。
vec4 eye(vec2 q, vec4 body, float x, float open) {
    vec2 d = q - vec2(x,.391);
    if (abs(d.x)>.049 || abs(d.y)>.083) return body;
    float window = (1.-smoothstep(.038,.049,abs(d.x)))*(1.-smoothstep(.068,.083,abs(d.y)));
    vec3 fur = mix(texture(mark,vec2(x,.305)).rgb,texture(mark,vec2(x,.49)).rgb,smoothstep(.305,.49,q.y));
    vec2 pixel = vec2(d.x,d.y/open);
    float ellipse = length(pixel/vec2(.04,.068));
    vec3 iris = texture(mark,vec2(q.x,.391+pixel.y)).rgb;
    fur = mix(fur,iris,1.-smoothstep(.93,1.06,ellipse));
    float blush = smoothstep(.13,.20,body.r-body.g)*smoothstep(.55,.66,body.r);
    return vec4(mix(body.rgb,fur,window*(1.-blush)),body.a);
}
vec3 mascot(vec2 p, vec2 mouse, vec3 base, float spell) {
    vec2 q = (p-cat.xy)/cat.zw;
    if (any(greaterThan(abs(q-.5),vec2(.62,.56)))) return base;
    vec2 localMouse = (mouse-cat.xy)/cat.zw;
    vec2 m = localMouse-vec2(.50,.38);
    float near = hover*(1.-smoothstep(.23,.56,length(m*vec2(1.65,1.))));
    float head = 1.-smoothstep(.611,.665,q.y);
    float joy = exp(-4.3*pat);
    float bob = .004*(1.-cos(time*1.65))+.049*joy*sin(15.*pat);
    float lean = near*m.x;
    vec2 a = q+head*vec2(-.013*lean,bob+.007*near+.014*lean*(q.x-.5));
    vec4 body = texture(mark,a);
    float phase = mod(time,4.8);
    float blink = smoothstep(1.05,1.12,phase)*(1.-smoothstep(1.16,1.27,phase));
    blink = max(blink,smoothstep(.0,.09,pat)*(1.-smoothstep(.34,.52,pat)));
    if (blink>.002) {
        body = eye(a,body,.408,1.-.91*blink);
        body = eye(a,body,.589,1.-.91*blink);
    }
    float blue = smoothstep(.035,.18,body.b-body.r)*smoothstep(.01,.075,body.g-body.r);
    vec3 prism = mix(cool,warm,smoothstep(.22,.78,a.x));
    float shaft = a.x+.19*a.y - (.61+.31*sin(.82*time));
    float shine = exp(-88.*shaft*shaft);
    vec2 lamp = (localMouse-a)*vec2(1.69,1.);
    float beam = near*exp(-17.*dot(lamp,lamp));
    float edge = max(.0,body.a-texture(mark,a-vec2(.004,.007)).a);
    float coat;
    if (dark) {
    coat = smoothstep(.25,.34,body.r)*(1.-smoothstep(.47,.54,body.r))*smoothstep(.01,.04,body.b-body.r);
    body.rgb = mix(body.rgb,vec3(.255,.334,.418),coat*.64);
    body.rgb = mix(body.rgb,mix(warm,vec3(1.),.65),.75*smoothstep(.666,.696,a.y));
    prism = mix(cool,tint,smoothstep(.4,.72,a.x)*.95);
    } else {
    coat = smoothstep(.72,.97,body.r)*(1.-blue);
    body.rgb = mix(body.rgb,tint,.29*smoothstep(.666,.696,a.y));
    }
    body.rgb = mix(body.rgb,mix(cool,tint,.23+.38*spell),blue*.66);
    body.rgb += prism*coat*(.044*shine+.092*beam+.044*spell);
    body.rgb = mix(body.rgb,mix(prism,vec3(1.),.37),edge*.84*head);
    float cheek = max(.0,body.r-body.g)*smoothstep(.52,.63,body.r);
    body.rgb += vec3(.24,.026,.025)*cheek*joy;
    float dist = length((q-vec2(.5,.496))*vec2(2.52,1.42));
    float wash = (1.-smoothstep(.18,.80,dist))*(.56+.07*shine+.13*near);
    float under = 1.-smoothstep(.08,.18,abs(q.y-.788));
    vec3 haloTone=paper;
#if THEME == 0
    haloTone=mix(paper,vec3(.28,.085,.1),spell*under);
    body.rgb = mix(body.rgb,vec3(1.,.91,.71),spell*smoothstep(.66,.679,a.y));
#endif
    base = mix(base,haloTone,min(.74,wash*(1.+.68*under)));
    vec2 shadow = (q-vec2(.5,.936))/vec2(.238,.018);
    base = mix(base,tint,.23*exp(-dot(shadow,shadow)));
    if (q.y>.925 && q.y<1.) {
        float h = q.y-.925;
        vec4 reflected = texture(mark,vec2(q.x+.004*sin(h*60.+time*2.),.925-4.45*h));
        base = mix(base,mix(reflected.rgb,prism,.45),reflected.a*.24*(1.-smoothstep(.006,.073,h)));
    }
    vec3 result = mix(base,body.rgb,body.a);
    if (!plain) result = charm(result,a,joy,spell,near);
    return result;
}
void main() {
    vec2 screen = vec2(gl_FragCoord.x,resolution.y-gl_FragCoord.y)/resolution;
    vec2 uv = screen*crop.xy+crop.zw;
    vec2 p = screen*viewport;
    vec2 mouse = (pointer-crop.zw)*viewport/crop.xy;
    vec3 rgb = plain ? paper : paint(uv,scene(uv));
    if (!plain && fade<.32) {
        vec3 lastFrame = texture(previous,screen*oldCrop.xy+oldCrop.zw).rgb;
        rgb = mix(lastFrame,rgb,smoothstep(.0,.32,fade));
    }
    float spell = plain ? 0. : magic();
    vec3 unfiltered = rgb;
    // 沿用原七景的阅读区曲线。根据实际行尾和背景亮度调节，留出通透的空白区。
    if (!plain && reading.y>0.) {
        vec4 curve = dark ? vec4(.72,.42,.10,.78) : vec4(.82,.56,.06,.72);
        vec2 pt = vec2((p.x-reading.x)/reading.y,screen.y);
        float r = length((pt-vec2(.52,.24))/vec2(.90,curve.w));
        float a = mix(mix(curve.x,curve.y,smoothstep(0.,.56,r)),curve.z,smoothstep(.56,1.,r));
        float tail = 1.-smoothstep(reading.z-16.,reading.z+min(260.,viewport.y*.34),p.y);
        float side = 1.-smoothstep(.43,.69,abs(pt.x-.5));
        float lum = dot(rgb,vec3(.2126,.7152,.0722));
        float demand = dark ? lum : 1.-lum;
        float protection = mix(.27,.77,smoothstep(.12,.77,demand));
        float weight = max(a*(.24+.49*tail),protection*tail*side);
        rgb = mix(rgb,paper,weight);
    }
    if (cat.z>0.) rgb = mascot(p,mouse,rgb,spell);
    if (!plain && !solid && tray.z>0.) rgb = glass(p,uv,mouse,rgb,spell);
#if THEME == 3
    rgb = mix(rgb,unfiltered,spell);
#endif
    color = vec4(clamp(rgb,0.,1.),1.);
}
`;
