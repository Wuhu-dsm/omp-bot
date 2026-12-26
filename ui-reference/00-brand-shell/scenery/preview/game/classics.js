// 原七景共用一段 GLSL，classic 与 LandscapeId::shader_index 的 0–6 顺序一致。
// 基础取样、风景位移和响应均移植自 app-webp/landscape.wgsl。额外彩蛋仅按需执行。
(() => {
  const shader = `
float spot(vec2 p, vec2 radius) {
    vec2 q = p / radius;
    return max(0., 1. - dot(q,q));
}

float waves(vec2 p, float t) {
    float swell = sin(86.*p.y + 7.*p.x - 1.12*t);
    float crest = sin(235.*p.y + 13.*p.x + swell*1.7 + 1.6*t);
    return .55*crest + .3*swell + .15*sin(451.*p.y - 23.*p.x + crest - 2.3*t);
}

// 纹理本身是独立的 sRGB WebP。位移后用显式 LOD，避免草叶和窗户边缘闪烁。
vec3 postcard(vec2 p) {
    vec2 size = vec2(textureSize(landscape, 0));
    float footprint = size.y * crop.y / resolution.y;
    if (footprint > 1.35) {
        vec2 d = vec2(.375,.125) * footprint;
        vec2 a = d/size;
        vec2 b = vec2(-d.y,d.x)/size;
        float lod = max(0.,log2(footprint)-1.);
        return .25*(textureLod(landscape,p-a,lod).rgb + textureLod(landscape,p+a,lod).rgb
                  + textureLod(landscape,p-b,lod).rgb + textureLod(landscape,p+b,lod).rgb);
    }
    // 与原稿一致的五点 Catmull-Rom 近似，限制高反差边界的过冲。
    vec2 pos = p*size;
    vec2 base = floor(pos-.5)+.5;
    vec2 f = pos-base;
    vec2 k = -.5*f*(1.-f);
    vec2 left = k*(1.-f);
    vec2 right = k*f;
    vec2 mid = base + f*(.5+f*(2.-1.5*f))/(1.-k);
    vec3 center = textureLod(landscape,mid/size,0.).rgb;
    vec3 l = textureLod(landscape,vec2(base.x-1.,mid.y)/size,0.).rgb;
    vec3 r = textureLod(landscape,vec2(base.x+2.,mid.y)/size,0.).rgb;
    vec3 up = textureLod(landscape,vec2(mid.x,base.y-1.)/size,0.).rgb;
    vec3 down = textureLod(landscape,vec2(mid.x,base.y+2.)/size,0.).rgb;
    vec3 cubic = left.x*(l-center)+right.x*(r-center)+left.y*(up-center)+right.y*(down-center);
    float luma = dot(cubic,vec3(.213,.715,.072));
    float gain = (1.-smoothstep(.018,.06,abs(luma)))*.84;
    return center + clamp(cubic+gain*luma,-.055,.055);
}

// 霓虹港。轨道从右岸塔楼伸向远方，水面反光沿倒影起伏。
vec3 lastTrain(vec2 p, vec3 c, float coast, float windowLight) {
    vec3 azure = vec3(.07,.76,1.);
    vec3 coral = vec3(1.,.23,.39);
    float departure = smoothstep(.48,3.85,egg);
    float carriage = p.x - (.787+.339*departure);
    float rail = abs(p.y-(.584-.471*(p.x-.855)));
    float span = smoothstep(-.145,-.106,carriage)*(1.-smoothstep(.002,.022,carriage));
    float metal = span*smoothstep(.851,.864,p.x)*exp(-130.*rail);
    float cabin = .28+.72*smoothstep(.12,.26,fract(93.*carriage));
    float bands = .5+.5*sin(p.y*33.+p.x*9.+egg*5.);
    float lights = exp(-4.7*abs(1.-p.x-egg*.208))*(.49+.51*bands)
                 * max(smoothstep(.17,.40,c.r),smoothstep(.49,.69,c.g));
    float glimmer = exp(-50.*abs(p.x+.016*waves(p,time)-.811-.217*departure));
    vec2 antenna = (p-vec2(.818,.289))*vec2(aspect,1.);
    float mast = exp(-42.*length(antenna))+.55*exp(-412.*abs(antenna.y)-24.*abs(antenna.x));
    return azure*(lights*windowLight*.73 + mast*.83)
         + coral*metal*(.76+cabin) + vec3(.93,.84,.94)*metal*metal*cabin
         + coast*mix(azure,coral,departure)*glimmer*(.17+.14*waves(p,time)) + c*windowLight*lights*.30;
}

// 月球表面。在地球背面隐去轨道和卫星，掠过明暗交界处时泛起短暂眩光。
vec3 flyby(vec2 earth, vec2 p, float soil, float rim) {
    float a = -1.97+1.63*egg;
    vec2 axis = vec2(.179,.044);
    vec2 q = mat2(.927,.375,-.375,.927)*earth;
    vec2 d = q-axis*vec2(cos(a),sin(a));
    float depth = smoothstep(.094,.099,length(earth));
    float radius = length(q/axis);
    float path = abs(radius-1.)*radius/max(.0001,length(q/(axis*axis)));
    float orbit = (1.-smoothstep(.0003,.002,path))*max(depth,step(0.,q.y));
    float front = max(depth,step(0.,sin(a)));
    float flare = exp(-430.*length(d)) + .35*exp(-47.*length(d));
    flare += .8*exp(-1050.*abs(d.y)-61.*abs(d.x)) + .69*exp(-816.*abs(d.x)-125.*abs(d.y));
    float atmosphere = exp(-41.*abs(length(earth)-.098)) * (.63+.37*cos(a));
    float shadow = exp(-41.*abs(p.y-.53-.45*p.x+.13*cos(a)));
    return vec3(.26,.59,1.)*(atmosphere*.61 + orbit*.42 + soil*rim*shadow*.44)
         + vec3(1.,.93,.72)*flare*front*1.83;
}

// 暮色穹顶。三次钟声从铜穹顶传出，沿途窗灯依次亮起。
vec3 vespers(vec2 p, float windows, vec3 c) {
    vec2 q = (p-vec2(.894,.396))*vec2(aspect,1.);
    float r = length(q);
    float beat = 0.;
    for (int i=0; i<3; ++i) {
        float lag = egg-float(i)*.72-r*1.68;
        beat += exp(-8.5*abs(lag))+.29*exp(-53.*abs(lag));
    }
    float dusk = 1.-smoothstep(.42,.72,p.y);
    float dome = spot(p-vec2(.892,.559),vec2(.08,.145));
    float shine = exp(-44.*abs(p.x-.80-.20*fract(.34*egg)+p.y*.025));
    float bell = exp(-33.*r)+.69*exp(-380.*abs(q.x)-30.*abs(q.y))
               + .87*exp(-441.*abs(q.y)-23.*abs(q.x));
    vec3 amber = vec3(1.,.55,.17);
    return amber*(windows*(.29+.95*beat) + bell*(.57+.48*beat)
                + dome*shine*.37 + dusk*beat*exp(-2.*r)*.064)
         + (vec3(.055,.011,.068)-.39*c)*dusk;
}

// 春日农场。彩虹和河中映色沿用像素画的阶梯边缘，山脊遮住两端。
vec3 orchard(vec2 p, float water, float leaves) {
    vec2 px = vec2(768.,432.);
    vec2 q = (floor(p*px)+.5)/px;
    float field = length((q-vec2(.49,.704))*vec2(aspect,1.));
    float ribbon = (.596-field)*62.;
    float visible = step(0.,ribbon)*(1.-step(6.,ribbon));
    float mountains = 1.-smoothstep(.37,.58,abs(p.x-.483)*.59+p.y-.145);
    float sweep = smoothstep(.0,.19,.63*egg + q.x - .99);
    vec3 band = .62+.36*cos(vec3(0.,-2.09,-4.18)+floor(ribbon)*.89);
    float ripples = .5+.5*sin(163.*q.y-egg*5.6);
    vec3 caustic = .68+.31*cos(vec3(0.,-2.09,-4.18)+q.x*52.+q.y*31.+ripples);
    return visible*sweep*mountains*(band-vec3(.61,.80,.78))*.65
         + caustic*water*(.084+.11*ripples)
         + vec3(.15,.077,.015)*leaves*exp(-56.*abs(q.x-.84+.19*egg));
}

// 风之旷野。沿破拱内沿点亮，微光被下方草坡截住。
vec3 gateWind(vec2 p, vec3 c, float gust) {
    vec2 q = (p-vec2(.837,.549))*vec2(aspect,1.);
    q.x += .23*q.y;
    float arch = length(vec2(q.x,min(q.y,0.))/vec2(.087,.139));
    float foot = 1.-smoothstep(.603,.623,p.y+.31*(p.x-.835));
    float edgeLight = exp(-9.*abs(arch-1.));
    float wisps = .5+.5*sin(q.x*326.+4.*sin(43.*q.x+1.4*egg)+7.*q.y);
    float inside = 1.-smoothstep(.88,1.04,arch);
    float veil = inside*(.07+.21*wisps)*smoothstep(-.124,.028,q.y);
    float wind = exp(-48.*abs(p.y-.596-.107*(.84-p.x)-.027*sin(p.x*12.+egg*3.)));
    vec3 filterLight = (vec3(.04,.51,.52)-c)*inside*.64;
    return foot*(vec3(.51,1.,.75)*(.47*edgeLight + veil) + filterLight)
         + vec3(.96,.78,.33)*(wind*gust*.27 + .061*spot(q,vec2(.189,.229)));
}

// 蘑菇浅滩。每一粒泡泡折射自己的背景，边缘的色散和顶面高光跟随法线。
vec3 bubbles(vec2 p, vec3 rgb, float amount) {
    if (p.x < .37 || p.y > .81) return rgb;
    for (int i=0; i<5; ++i) {
        float k = float(i);
        float f = (egg - .37*k)/3.32;
        if (f <= 0. || f >= 1.) continue;
        float r = (.019+.024*fract(.34+.65*k))*smoothstep(.0,.14,f);
        vec2 start = i%2 == 0 ? vec2(.887,.54) : vec2(.792,.664);
        vec2 center = start - vec2(.28*f+.032*sin(f*9.+k),.493*f+.087*f*f);
        vec2 d = (p-center)*vec2(aspect,1.);
        if (length(d) > r+.002) continue;
        vec2 n = d/max(.0001,r);
        float edge = length(n);
        float fresnel = smoothstep(.68,1.,edge);
        float bounce = 1.-smoothstep(.067,.245,length(n+vec2(.35,.54)));
        vec3 bent = textureLod(landscape,mix(center,p,.69+.115*edge),0.).rgb;
        vec3 hue = .71+.28*cos(vec3(.9,2.7,5.1)+n.y*3.8+.84*k);
        vec3 surface = mix(bent,hue,.56*fresnel+.08);
        surface += .15*fresnel + .4*bounce;
        float cover = (1.-smoothstep(r-.0015,r+.001,length(d)))*(1.-smoothstep(.86,1.,f));
        rgb = mix(rgb,surface,amount*cover);
    }
    return rgb;
}

// 西部牧场。日轮沉到台地背后，河面上的碎金被水波拉长。
vec3 sundown(vec2 p, vec3 c) {
    vec2 sun = vec2(.723+.027*egg,.274+.441*smoothstep(0.,4.15,egg));
    vec2 d = (p-sun)*vec2(aspect,1.);
    float sky = (1.-smoothstep(.652,.703,p.y))*smoothstep(.54,.713,c.g)
              * max(1.-smoothstep(.45,.61,p.y),smoothstep(.044,.156,c.r-c.b));
    float disc = 1.-smoothstep(.073,.078,length(d));
    float rays = exp(-5.6*length(d));
    vec3 copper = vec3(1.,.52,.22);
    float river = smoothstep(.739,.859,p.y)*(1.-smoothstep(.025,.12,c.r-c.b))
                * smoothstep(.55,.78,c.b);
    float water = river*(.69+.31*waves(p,time))*exp(-2.8*abs(d.x));
    vec3 skyLight = c*mix(vec3(.71,.60,.77),vec3(.99,.78,.50),smoothstep(.01,.601,p.y));
    skyLight += vec3(.19,.064,.017)*smoothstep(-.13,.22,c.r-c.b) + copper*rays*.41;
    skyLight = mix(skyLight,vec3(1.,.955,.741),disc);
    vec3 ground = c*vec3(1.,.789,.701) + vec3(.024,.0,.033);
    return mix(ground,skyLight,sky) + copper*water;
}

vec3 paint(vec2 p, vec3 c) {
    // 交互半径以画布高度计；特效地标全部按原图坐标定位。
    vec2 screen = (p-crop.zw)/crop.xy;
    vec2 scale = vec2(aspect,1.)/crop.y;
    vec2 cursor = (p-pointer)*scale;
    vec2 touch = (p-click.xy)*scale;
    float pen = hover*spot(cursor,vec2(.24));
    float age = max(0.,click.z);
    float hit = 1.-smoothstep(.05,2.35,age);
    float ring = hit*(1.-smoothstep(0.,.10,abs(length(touch)-age*.32)));
    float pool = hit*spot(touch,vec2(.28 + age*.1));
    float beam = pen*pen + pool*.78 + ring*.56;
    float sky = 1.-smoothstep(.32,.54,p.y);
    float edge = smoothstep(0.,.035,min(min(screen.x,screen.y),min(1.-screen.x,1.-screen.y)));
    float surprise = smoothstep(0.,.55,egg)*(1.-smoothstep(3.35,4.8,egg));
    vec2 coord = p;
    vec3 rgb = vec3(0.);
    vec3 light = vec3(1.,.8,.48);

    if (classic == 0) {
        light = vec3(.28,.82,1.);
        float coast = smoothstep(.828,.845,p.y)*smoothstep(.207,.233,p.x-1.06*(p.y-.83));
        if (coast > 0.) {
            float d = length(touch*vec2(1.,2.65))-age*.43;
            float ripple = hit*(1.-smoothstep(0.,.19,abs(d)))*sin(99.*d);
            float w = waves(p,time)+ripple*1.8+pen*sin(107.*length(cursor)-3.*time);
            coord += vec2(.0024,.0011)*w*edge*coast;
            rgb = light*coast*(.036*w+.11*max(ripple,0.));
        }
        float tower = smoothstep(.32,.8,max(c.g,c.r))*smoothstep(.2,.6,c.b);
        float trail = fract(.061*time);
        float track = spot(p-vec2(.855+trail*.155,.584-.073*trail),vec2(.041,.013));
        rgb += tower*c*(.12*sin(13.*p.x-1.35*time)+.42*beam) + vec3(1.,.38,.34)*track*track*.52;
        if (surprise > 0.) rgb += surprise*lastTrain(p,c,coast,tower);
    } else if (classic == 1) {
        light = vec3(.46,.69,1.);
        float soil = smoothstep(.53,.75,p.y);
        vec2 earth = (p-vec2(.697,.33))*vec2(1.777,1.);
        float corona = spot(earth,vec2(.161));
        float glint = 1.-smoothstep(0.,.009,abs(length(earth)-.097));
        float terminator = smoothstep(-.02,.08,earth.x);
        float sun = .5+.5*sin(.32*time+11.*p.x-4.*p.y);
        vec2 px = vec2(1.7,0.)/vec2(textureSize(landscape,0));
        vec2 grad = vec2(scene(p+px).b-c.b,scene(p+px.yx).b-c.b);
        vec3 n = normalize(vec3(grad*7.,1.));
        vec3 ray = normalize(vec3(1.-2.*sun,.45,.25)+vec3(cursor*beam*7.,beam));
        float rim = max(dot(n,ray),0.);
        rgb += light*(soil*(.17*rim+.22*beam)*c.b
            + corona*terminator*(.073+.058*sun+glint*(.14+.22*hit)));
        if (surprise > 0.) rgb += surprise*flyby(earth,p,soil,rim);
    } else if (classic == 2) {
        float lit = smoothstep(.16,.44,c.r-c.b)*smoothstep(.51,.87,c.r);
        float valley = spot(p-vec2(.49,.733),vec2(.285,.089));
        float fog = sin(24.*p.x+60.*p.y-.45*time)+sin(128.*p.y+9.*p.x+.29*time);
        float lamplight = sin(42.*p.x+22.*p.y-.83*time);
        rgb += vec3(.64,.77,1.)*valley*(.052+.025*fog)
             + vec3(1.,.62,.25)*lit*(.1*lamplight+ring*.67+.36*hit+.33*pen);
        if (surprise > 0.) rgb += surprise*vespers(p,lit,c);
    } else {
        vec2 shift = vec2(sky*sin(.143*time+1.5*p.y)*.021,0.);
        float breeze = sin(p.x*22.+p.y*34.-1.55*time+sin(15.*p.y-.7*time));
        float water = smoothstep(.03,.19,c.b-c.r)*smoothstep(.68,.81,p.y);
        float sun = sin(p.x*8.-p.y*3.-.47*time+sin(p.y*10.+.33*time));
        float w = waves(p,time);
        float sheen = 0.;
        if (classic == 3) {
            float leaves = smoothstep(.015,.14,c.g-c.b)*smoothstep(.68,.88,p.y);
            shift.x += leaves*.0017*(breeze+1.6*ring+pen);
            shift.y += water*.0024*w;
            sheen = leaves*(.068*sun+.092*ring)+water*.078*w;
            if (surprise > 0.) rgb += surprise*orchard(p,water,leaves);
        } else if (classic == 4) {
            float slope = smoothstep(.93,.98,p.y+.27*p.x);
            float grass = slope*smoothstep(0.,.23,c.g-c.b);
            float wind = breeze+.39*sin(53.*p.x+24.*p.y-2.1*time)+2.*ring+pen;
            if (surprise > 0.) {
                float gust = exp(-37.*abs(p.x-.86+egg*.254));
                wind += (2.+sin(p.y*53.))*gust*surprise;
                rgb += surprise*(gateWind(p,c,gust)+vec3(.079,.19,.095)*grass*gust);
            }
            shift += vec2(.0027,-.0013)*wind*grass;
            shift.x += water*.002*w;
            sheen = (.05*wind+.071*sun)*grass+water*(.028+.038*w);
        } else if (classic == 5) {
            float isle = smoothstep(.406,.46,p.y)*(1.-smoothstep(.55,.58,p.y))
                       * (1.-smoothstep(.198,.238,p.x));
            float bob = sin(time*1.45-11.*p.x);
            shift.y += isle*(.008*bob+.017*hit*sin(age*8.)+.009*pen);
            shift.x *= 1.-isle;
            shift.y += water*.002*w;
            float cap = spot(p-vec2(.9,.57),vec2(.078,.072));
            sheen = cap*(sun*.074+beam*.14)+water*.046*w;
            light = vec3(1.,.63,.49);
        } else {
            float valley = smoothstep(.59,.8,p.y);
            float river = valley*(1.-smoothstep(.025,.12,c.r-c.b))*smoothstep(.55,.78,c.b);
            float ridge = 1.-smoothstep(0.,.19,abs(p.y-.675));
            shift.x += w*river*.0019;
            sheen = valley*.079*sun + river*.064*w + ridge*(.034+.025*breeze+.11*hit);
        }
        coord += shift*edge;
        rgb += light*sheen;
    }
    rgb += postcard(coord) + light*beam*(classic<3 ? .12 : .078) + c*(.052*ring);
    if (classic == 5 && surprise > 0.) rgb = bubbles(p,rgb,surprise);
    if (classic == 6 && surprise > 0.) rgb = mix(rgb,sundown(p,rgb),surprise);
    return clamp(rgb,0.,1.);
}
`;

  const places = [
    ['neon', [.816,.459,.162], '点亮右岸高塔，等候末班车',
      '指尖掠过港湾，水面倒影会随波折射。轻点右岸高塔，末班车穿过高架，岸灯沿海湾依次亮起。'],
    ['lunar', [.697,.330,.128], '点击地球，寻找过境的卫星',
      '沿着陨石坑移动指针，观察月壤的亮边。轻点地球，卫星沿着冰蓝色的轨道从背面绕出。'],
    ['rooftops', [.890,.529,.136], '轻点铜穹顶，唤醒山城灯火',
      '远山雾带会沿河谷缓缓移动。轻点铜穹顶，三阵金色光波先后掠过窗棂。'],
    ['farm', [.846,.657,.117], '点击红谷仓，等一道彩虹',
      '沿溪流移动指针，看两岸的草叶摇摆。轻点红谷仓，像素彩虹从山间升起，溪面泛起彩光。'],
    ['wild', [.840,.464,.166], '点亮石拱，让风穿过旷野',
      '轻点草坡，金色草浪会从落点向外扩散。点亮山脊上的石拱，一股风从拱门吹向湖畔。'],
    ['mushroom', [.896,.570,.142], '轻点大蘑菇，让气泡升空',
      '轻点浅滩，远处的小岛随水波弹起。再点大蘑菇，观察气泡里的天空和微微弯曲的地平线。'],
    ['frontier', [.900,.579,.105], '点击牧场风车，等太阳落山',
      '试着沿河谷滑过，让薄雾染上暖色。轻点牧场风车，看落日沉入台地，碎金沿河面流动。']
  ];
  places.forEach(([id,hotspot,hint,detail],classic) => {
    window.gameScenes[id] = {classic, shader, hotspot, hint, detail};
  });
})();
