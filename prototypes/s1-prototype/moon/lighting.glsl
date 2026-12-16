// 探照灯来自视口上方。灯头随指向小幅偏航，光轴始终穿过目标；只有尘埃把光路显出来。
vec2 lampOrigin() {
  return uRes*vec2(.44+.27*uProbe.x,-.17);
}
vec3 lightShaft(vec2 px, float unit, float mote) {
  vec2 origin = lampOrigin();
  vec2 direction = uProbe.xy*uRes-origin;
  vec2 axis = normalize(direction);
  vec2 ray = px-origin;
  float travel = dot(ray,axis)/length(direction);
  float span = max(.065,travel);
  float u = dot(ray,vec2(axis.y,-axis.x))/(unit*92.*span);
  if (abs(u)>2.1 || travel>1.23) return vec3(0.);
  float plume = smoothstep(.05,.44,travel)*(1.-smoothstep(.90,1.20,travel));
  float mist = .081+.051*valueAt(15.*u)+.027*valueAt(64.*u);
  float motes = smoothstep(.933,1.,mote)*(.17+.14*sin(uTime*2.6+mote*683.));
  float aperture = (1.-smoothstep(.68,1.16,abs(u)))*(.58+.42*bell(u/.50));
  float haze = .037*bell(u/1.20)+.023*bell((abs(u)-.87)/.08);
  return vec3(.49,.79,1.)*plume*((mist+motes)*aperture+haze);
}

// 光斑沿球面切平面展开。只对锥内地形作第二次遮蔽采样，保留坑壁投下的冷色阴影。
vec3 landingLight(vec2 px, vec2 q, vec2 uv, float z, vec2 gradient, float meridian,
                  float unit, float grain, float fleck) {
  vec2 radial = normalize(q), tangent = vec2(-radial.y,radial.x);
  vec2 delta = (px-uRes*uProbe.xy)/unit;
  vec2 axis = normalize(lampOrigin()-uRes*uProbe.xy);
  vec2 dir = vec2(dot(axis,tangent),-dot(axis,radial));
  vec2 local = vec2(dot(delta,tangent),-dot(delta,radial));
  local.y *= mix(1.54,1.,sat(meridian));
  local += dir*z*.43;
  float r = length(local)/103.;
  if (r>2.35) return vec3(0.);
  float falloff = .5*bell(r/.51)+.46*(1.-smoothstep(.60,1.04,r))+.24*bell(r/1.25);
  float shadow = eclipse(uv,dir,z,.59);
  vec3 normal = normalize(vec3(-gradient,1.));
  float diffuse = sat(dot(normal,normalize(vec3(dir,.72))));
  float reflectance = (.21+.86*diffuse)*(1.-.81*shadow);
  vec3 white = vec3(.75,.93,1.);
  vec3 cool = mix(uDyes[0],vec3(.28,.54,1.),.56);
  vec3 color = mix(white,cool,smoothstep(.19,1.08,r));
  vec3 spot = color*falloff*reflectance*(.35+.81*grain+.66*fleck);
  return spot + cool*(.058*bell(r/1.36)+.038*bell((r-.83)/.085));
}

// 空闲时点击月面，脉冲传到整条月缘。先看见明暗交界上的日出，再看见月尘脱离地表。
vec3 corona(vec2 q, vec2 pole, float radius, float unit, float depth, float mote) {
  float t = uImpact.z;
  vec2 n = normalize(pole);
  vec2 tangent = vec2(-n.y,n.x);
  float along = dot(q,tangent)/unit;
  float age = t-.36-.00086*abs(along);
  float release = smoothstep(0.,.46,age)*(1.-smoothstep(1.44,3.12,age));
  float dawn = smoothstep(.24,.84,t)*(1.-smoothstep(.93,2.47,t));
  float front = 330.*(1.-exp(-max(0.,age)*.91));
  float scatter = .65+.35*valueAt(along*.035);
  float dust = .58+1.2*mote*mote+1.8*step(.978,mote);
  vec3 ice = mix(uDyes[0],vec3(1.),.36);
  vec3 violet = uDyes[1];
  vec3 rose = uDyes[2];
  float inner = 1.-.74*smoothstep(-6.,54.,depth);
  vec3 light = (ice*.32+violet*.18)*exp(-abs(depth)*.022)*release;
  light += mix(ice,rose,.55)*.125*release*exp(-abs(depth)*.005);
  if (depth<0.) {
    float d = -depth-front;
    float sheet = (.19*bell(d/32.)+.092*bell((d+28.)/76.))*scatter;
    float filigree = .21*bell((d+2.*sin(along*.016))/2.3)+.06*bell((d+21.)/1.35);
    light += release*dust*(sheet*mix(violet,rose,.42)+filigree*ice);
  }
  // 月缘切点的高亮与横向镜头衍射在同一位置，弧面与天空共享光源。
  vec2 star = (q-n*radius)/unit - tangent*(t-.84)*68.;
  float rr = length(star);
  float flash = bell((t-.89)/.34);
  vec3 bloom = ice*(.57*bell(rr/35.)+.16*bell(rr/132.));
  bloom += rose*.084*bell(rr/234.);
  bloom += vec3(1.,.96,.99)*(.87+flash)*bell(rr/12.);
  bloom += vec3(.44,.79,1.)*(.41+.56*flash)*bell(star.y/1.52)*bell(star.x/236.);
  bloom += vec3(.36,.62,1.)*.17*bell(star.y/8.)*bell(star.x/305.);
  return inner*(light+dawn*bloom);
}

// 冲击首先照亮坑唇和矿物射纹，再展开成数百像素的推进面；没有持续循环的发射口。
vec3 impactWave(vec2 offset, float shade, float grain, float hash, float fleck) {
  float t = uImpact.z;
  float r = length(offset);
  float life = smoothstep(0.,.18,t)*(1.-smoothstep(1.85,3.85,t));
  float sweep = r-645.*t;
  float front = bell(sweep/43.)+.38*bell((sweep+126.)/15.);
  float afterglow = smoothstep(-1600.,-245.,sweep)*(1.-smoothstep(-55.,28.,sweep));
  float streaks = filaments(offset,hash)*smoothstep(65.,157.,r)*exp(-r*.00195);
  float rays = streaks*(.96*afterglow+.35*bell(sweep/154.));
  float rim = bell((r-148.)/20.)*(1.-smoothstep(.46,1.54,t));
  float onset = bell((t-.29)/.25)*bell(r/195.);
  vec3 silver = mix(uDyes[0],vec3(1.),.62);
  vec3 wave = mix(uDyes[2],silver,smoothstep(-110.,43.,sweep));
  vec3 emission = wave*front*.78+mix(uDyes[2],silver,.26)*rays;
  emission += vec3(1.,.52,.92)*rim*.74+vec3(1.,.82,1.)*onset*.54;
  emission += mix(uDyes[1],uDyes[2],.49)*afterglow*.18;
  return emission*life*(.32+.64*shade)*(.24+.81*grain+.43*fleck);
}

// 沿月缘向深空弥散的三段棱镜光污染：青/紫/品红宽幅散射霞光，并温和避让中央阅读区。
vec3 prismPollution(vec2 px, float edge, float theta, float glint, float t) {
  vec3 cyan = uDyes[0], violet = uDyes[1], pink = uDyes[2];
  vec3 frost = mix(cyan,vec3(1.),.54);
  vec3 rimTint = mix(cyan,violet,.18);
  float dEdge = abs(edge);
  float outDist = max(0.,-edge);
  float outMask = 1.-smoothstep(-18.,38.,edge);
  float band = .5+.5*sin(theta*2.4+t*.22);
  float drift = .5+.5*cos(theta*3.7-t*.18+.9);
  float wave = .76+.24*sin(theta*5.2-t*.32+outDist*.007);
  vec2 uv = px/uRes;
  float proseGuard = 1.-.38*(1.-smoothstep(.30,.76,uv.x))*(1.-smoothstep(.10,.94,uv.y));
  vec3 air = rimTint*(.22*exp(-dEdge*.030)+.25*exp(-dEdge*.125))*(.78+glint);
  air += mix(frost,vec3(1.),glint)*bell((edge-.64)/1.32)*(1.02+.58*glint);
  vec3 nearPlume = mix(cyan,violet,band)*.165*exp(-outDist*.0075)*wave;
  vec3 farGlow = mix(violet,pink,drift)*.125*exp(-outDist*.0034)*(.80+.20*sin(theta*2.1+t*.19));
  vec3 prismVeil = mix(pink,cyan,band*drift)*.058*exp(-outDist*.0019);
  return air+(nearPlume+farGlow+prismVeil)*outMask*proseGuard;
}
