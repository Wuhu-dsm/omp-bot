// 月面、地平线和星尘共用球心、半径与时钟，离线实验也使用这一份材质。
uniform highp sampler2D uRelief;
uniform bool uRunning;
uniform vec4 uProbe;    // 指针、靠近程度、编辑衰减
uniform vec3 uImpact;   // 碰撞中心和经过秒数
uniform vec3 uStudio;   // 材质种子、辉光强度、地形倍率
uniform vec3 uDyes[3];
uniform vec2 uAnchor;

float sat(float x) { return clamp(x,0.,1.); }
float bell(float x) { return exp2(-x*x); }
float field(vec2 p) {
  vec2 uv = (p + vec2(1200.,1024.)) / vec2(1920.,2048.);
  return textureLod(uRelief, uv, 0.).r * 68. - 45.;
}
float salt(vec2 xy, uint id) { return hashF(uvec2(floor(xy+4096.)), id+uint(uStudio.x)); }
float valueAt(float t) {
  float a = floor(t);
  return mix(salt(vec2(a,0.),7u), salt(vec2(a+1.,0.),7u), smoothstep(0.,1.,fract(t)));
}

// 反投影到月面弧长坐标。越靠近地平线，圆形撞击坑被压得越扁。
vec2 projectMoon(vec2 delta, float r, vec2 pole) {
  float a = atan(delta.y,delta.x) - atan(pole.y,pole.x);
  // 略放宽低掠角的纵深，保留近侧坑唇与远侧阶梯壁之间的暗部。
  return vec2(a*length(pole), (acos(min(1.,length(delta)/r))-acos(length(pole)/r))*r*.78);
}

// 沿视线由近及远找首个交点；近侧坑唇遮住坑底，避免深坑像叠加的椭圆贴纸。
vec2 displace(vec2 uv, float grazing) {
  float end = -38.;
  float h = 17.;
  float oldDiff = 0.;
  float previous = h;
  for (int i=0;i<12;i++) {
    float delta = h-field(uv+vec2(0.,grazing*h));
    if (delta<=0.) {
      h = mix(h,previous,delta/(delta-oldDiff-.0001));
      break;
    }
    previous = h;
    oldDiff = delta;
    h -= max(1.8,delta*.65);
    if (h<end) break;
  }
  return uv+vec2(0.,grazing*h);
}

// 短基线法线保留岩屑，长基线还原大坑的阶梯壁。
vec2 slope(vec2 p, float stepLength) {
  vec2 d = vec2(stepLength,0.);
  return vec2(field(p+d)-field(p-d), field(p+d.yx)-field(p-d.yx))/(2.*stepLength);
}
float eclipse(vec2 p, vec2 source, float z, float sun) {
  float horizon = -.4;
  float r = 4.;
  for (int i=0; i<8; i++) {
    float blocker = field(p+source*r);
    horizon = max(horizon, (blocker-z-.46)/r);
    r *= 1.74;
  }
  return smoothstep(sun-.105,sun+.08,horizon);
}

// 角域上不同尺度的断裂构成射纹；窄束分叉而不是均匀的放射线。
float filaments(vec2 p, float grit) {
  float a = atan(p.y,p.x)+3.15;
  float r = length(p);
  float f = a+.018*sin(r*.012+a*6.)+.006*(grit-.5);
  float coarse = valueAt(7.64*f);
  float fine = valueAt(71.3*f);
  float split = valueAt(188.9*f);
  return (.25*coarse + 1.55*pow(coarse,3.) + .8*pow(fine,5.)) * (.45+fine*.55+split*.67);
}

#include "lighting.glsl"

vec3 lunar(vec2 px) {
  float s = clamp(sqrt(uRes.x*uRes.y/2073600.),.55,1.85);
  float unit = sqrt(uRes.x*uRes.y/1320000.);
  vec2 center = uRes*vec2(1.18,1.38)+vec2(740.,1060.)*s+(uMouse-.5)*vec2(26.,18.)*s;
  float radius = length(center-vec2(.58,.68)*uRes);
  vec2 q = px-center;
  float theta = atan(q.y,q.x);
  float depth = (radius-length(q))/unit;
  float t = uTime;
  bool scan = uRunning;
  bool burst = !scan && uImpact.z<4.15;
  float lamp = scan ? 0. : uProbe.z;
  // 爆发的头一拍让探照灯暂时让光，指针不动也能自然恢复照明。
  if (burst) lamp *= .28+.72*smoothstep(.42,1.58,uImpact.z);
  vec3 cyan = uDyes[0], violet = uDyes[1], pink = uDyes[2];
  vec3 sky = vec3(.0275,.0275,.0314);
  float edge = depth + .94*sin(31.*theta-.54*t)+.58*cos(67.*theta+t*.32)
               + .55*sin(256.*theta)+.26*cos(471.*theta)+.23*sin(1551.*theta);
  float glint = uShimmer * bell((theta+2.26-.22*sin(.44*t))/.063);
  float mote = salt(px,3163u);
  float spark = .72+.28*cos(t*1.8+62.*mote);
  vec3 frost = mix(cyan,vec3(1.),.54);
  vec3 rimTint = mix(cyan, violet, .1);
  vec3 air = rimTint * (.145*exp(-abs(edge)*.037)+.18*exp(-abs(edge)*.14))*(.68+glint);
  air += violet * .045*exp(-abs(edge)*.012);
  air += mix(frost,vec3(1.),glint) * bell((edge-.64)/1.27)*(.88+.52*glint);
  sky += (mote>.989 ? .064*spark : .0)*mix(cyan,vec3(1.),mote);
  vec2 pole = uRes*uAnchor-center;
  if (lamp>.002) air += lamp*lightShaft(px,unit,mote);
  if (burst) air += corona(q,pole,radius,unit,depth,mote);
  if (edge < 0.) return sky+air*uStudio.y;

  vec2 plane = projectMoon(q,radius,pole)/unit;
  vec2 probe = scan ? projectMoon(uProbe.xy*uRes-center,radius,pole)/unit : vec2(0.);
  vec2 hit = projectMoon(uImpact.xy*uRes-center,radius,pole)/unit;
  float elapsed = uImpact.z;
  float front = length(plane-hit);
  float wake = front - elapsed*360.;
  float fade = scan ? 1.-smoothstep(.32,2.1,elapsed) : 0.;
  float echo = fade*(bell(wake/10.)+.33*bell((wake+39.)/5.));
  float plume = fade * bell(front/(35.+elapsed*140.)) * exp(-elapsed*2.5);
  float lens = scan ? uProbe.z*bell(length(plane-probe)/195.) : 0.;
  float meridian = sqrt(max(1.,depth)*2.*unit/radius);
  float parallax = min(2.1,.59/meridian)*smoothstep(1.,76.,depth);
  vec2 drift = vec2(14.*sin(t*.11),12.*sin(t*.155)) + (uMouse-.5)*vec2(19.,28.);
  vec2 uv = plane + drift;
  uv += normalize(plane-hit+.0001)*fade*bell(wake/46.)*sin(wake*.059)*7.;
  uv = displace(uv,parallax*uStudio.z);
  float z = field(uv);
  vec2 gradient = mix(slope(uv,1.35),slope(uv,4.2),.48)*uStudio.z;
  vec2 source = vec2(-.67 + .25*sin(t*.17),-1.);
  if (scan) source += uProbe.z*(uProbe.xy-vec2(.85,.45))*vec2(5.,1.6);
  source = normalize(source);
  float sun = .221 + .043*sin(.27*t) + .19*lens;
  float occ = eclipse(uv,source,z,sun);
  float lambert = dot(normalize(vec3(-gradient,1.)),normalize(vec3(source,sun)));
  float light = (1.-occ)*sat(lambert*1.87);
  float slopeLight = smoothstep(.12,.81,length(gradient));
  float floorFill = smoothstep(-25.,-2.,z);
  float shade = .10+.18*floorFill+.80*light;
  float crest = smoothstep(3.8,13.,z);
  float cyanEdge = exp(-depth*.041);
  float slopeFade = .14+.99*exp(-depth*.0042);
  float roll = .91 + .09*cos(uv.x*.014+t*.76);
  float hash = salt(px/max(1.,unit*1.23),6799u);
  float pixel = salt(px,883u);
  float grain = .06 + 1.60*pow(hash,2.3)+.27*pixel;
  float fleck = step(.968,pixel)*spark;
  float highlight = (light*.72+crest*.72+slopeLight*.25)*(1.-.74*occ);
  float blink = .89+.11*cos(t*2.05+hash*81.);
  float pulse = .5+.5*cos(t*1.06+.013*uv.x-.011*uv.y);
  vec3 hue = mix(pink,violet,.075+.27*(1.-light)+.13*cos(.011*uv.x-.005*uv.y));
  vec3 body;
  if (!scan) {
    // 地照光从主光反方向照亮坑底。低洼处保留颗粒与中央峰，而不是把黑位整体抬灰。
    float basin = 1.-smoothstep(-25.,-2.,z);
    float bounce = sat(dot(normalize(vec3(-gradient,1.)),vec3(.56,.71,.43)));
    float reflectance = .086+.79*shade+.19*crest;
    vec3 dust = mix(hue, mix(frost,vec3(1.,.73,.97),.72),sat((highlight-.79)*1.36));
    dust = mix(dust,cyan,cyanEdge*.83);
    body = dust*reflectance*roll*(.14+.93*grain*blink)*slopeFade;
    body += (.42*fleck+.046)*highlight*frost;
    // 保留原稿大面积品红颗粒，让灰尘遮住细碎沟壑，但不填平大坑的暗部。
    float veil = smoothstep(-18.,-.3,z) * (.83-.34*occ);
    body += pink*(.08+.27*grain+.07*pulse*light)*slopeFade*veil;
    // 主坑内壁遮住部分地照光，沿半径平滑过渡到坑唇；不压低外侧月面和探照灯。
    float fill = mix(.34,1.,smoothstep(100.,148.,length(uv)));
    float ambient = .066+.029*occ+basin*(.032+.205*bounce);
    body += mix(pink,violet,.29+.52*basin)*ambient*fill*(.26+.85*grain*blink)*(.61+.53*slopeFade);
    body += frost*basin*(.052+.26*fleck)*bounce*fill;
    // 坑缘接受冷色侧光，保留原有坑底地照光，避免细颗粒淹没主坑轮廓。
    body += mix(violet,frost,.58)*crest*(.16+.34*light)*(.46+.54*grain)*smoothstep(8.,60.,depth);
    if (lamp>.002) body += lamp*landingLight(px,q,uv,z,gradient,meridian,unit,grain,fleck);
    if (burst) body += impactWave(uv-drift-hit,shade,grain,hash,fleck);
  } else {
    // 测绘：从深处向弧顶逐排读出。离散点列在陨坑台阶上随位移场弯折。
    vec2 texel = (uv+vec2(1200.,1024.))/vec2(1920.,2048.);
    float low = textureLod(uRelief,texel,2.7).r*68.-45.;
    float v = plane.y+drift.y - low*2.65*uStudio.z;
    float stripe = fract(v/16.);
    float row = bell((stripe-.5)/.105);
    float points = bell((fract((uv.x+.1*v)/3.8)-.5)/.235);
    float contour = bell((fract(low*.16+.48)-.5)/.088);
    float sweep = v-660.+mod(t*137.+458.,1610.);
    float band = bell(sweep/89.) + .73*lens;
    float line = bell(sweep/4.8)+.31*bell((sweep-20.)/3.);
    float ink = sat(.39+.41*sin(.008*uv.x-.005*uv.y+t*.26)+.18*light);
    vec3 base = mix(violet,pink,ink);
    vec3 beam = mix(cyan,vec3(.81,1.,1.),sat(band*.28+highlight*.26));
    float mapping = row*(.28+.94*points)+contour*.51*slopeLight;
    body = (.27+.56*light)*base*(.57*grain+.64*mapping)*slopeFade;
    body += mix(violet,cyan,.78)*shade*(mapping*.81+grain*.185*highlight);
    body += beam*band*(.08+shade*(mapping*.7+grain*.28));
    body += beam*line*.75*(.36+shade) + mix(cyan,pink,.3+.28*sin(.12*wake))*echo*(.45+.67*shade);
    body += mix(cyan,pink,hash)*fleck*(.08+.42*highlight);
  }
  body += plume*vec3(1.,.65,1.)*(.18+.69*grain);
  body = mix(body, mix(violet,cyan,.82)*(.27+.53*grain*blink+.21*glint), .91*exp(-depth*.077));
  body += (pink*.068+violet*.04)*exp(-depth*.012);
  // 高光按峰值压缩，避免三通道独立截断把品红矿尘漂成白色。
  float peak = max(body.r,max(body.g,body.b));
  body /= 1.+.71*max(0.,peak-.88);
  float edgeFade = 1.-.34*smoothstep(.78,1.19,length(px/uRes-vec2(.38,.24)));
  return sky + (body*edgeFade+air)*uStudio.y;
}
