window.gameScenes.unity = {
  hotspot: [.802, .301, .093],
  hint: '点击塔楼木梁，纵身一跃',
  shader: `
const vec2 ledge = vec2(.798,.303);
const vec2 wagon = vec2(.681,.811);
const vec3 sunset = vec3(1.,.62,.255);
const vec3 moon = vec3(.46,.81,1.);

float segment(vec2 p, vec2 a, vec2 b, float ra, float rb) {
    vec2 u=b-a;
    float t=clamp(dot(p-a,u)/max(dot(u,u),1e-7),0.,1.);
    return length(p-a-u*t)-mix(ra,rb,t);
}
float patchLight(vec2 p, vec2 center, vec2 extent) {
    vec2 q=(p-center)/extent;
    return exp2(-dot(q,q));
}

// 鸽翼的根部先抬起，翼尖滞后。近处的两羽横穿镜头，其余越过屋顶飞远。
vec3 scatter(vec3 rgb, vec2 p, vec2 scale, float px) {
    if (egg>3.24 || p.y>.43) return rgb;
    for (int i=0;i<6;i++) {
        float k=float(i), r=fract(k*.618+.09);
        float t=max(0.,egg-.694-.046*k);
        float speed=(i==2 || i==4 ? 1. : -1.)*(.045+.156*r+.021*sin(k*19.));
        vec2 bird=ledge+vec2(.024+k*.018,-.004-k*.0019)
                +vec2(speed*t,-(.063+.159*r+.026*cos(k*.86))*t+.018*sin(k+5.*t)*min(1.,t));
        vec2 d=(p-bird)*scale;
        float lift=smoothstep(.0,.18,t);
        float reach=.013+.008*r+smoothstep(.0,1.22,t)*(i==2 || i==3 ? .017 : .003);
        if (max(abs(d.x),abs(d.y))>reach*1.28) continue;
        vec2 v=d/reach;
        v.x*=speed>0. ? -1. : 1.;
        float beat=(18.+2.6*r)*t+k;
        v.y-=v.x*(.27+.19*sin(3.*t+k));
        float body=segment(v,vec2(-.137,-.041),vec2(.214,.02),.143,.054);
        body=min(body,segment(v,vec2(-.236,-.17),vec2(-.143,-.054),.089,.105));
        body=min(body,segment(v,vec2(-.29,-.162),vec2(-.411,-.148),.037,.001));
        body=min(body,segment(v,vec2(.144,.019),vec2(.421,-.031),.047,.077));
        for (int j=0;j<2;j++) {
            float side=j==0 ? -1. : 1.;
            vec2 joint=vec2(side*.356-.04,.294*sin(beat)-.106)*lift;
            vec2 tip=vec2(side*(.79+.061*sin(beat))+.074,.57*sin(beat-.61)+.081*side)*lift;
            float wing=segment(v,vec2(.0),joint,.082*lift,.147*lift);
            wing=min(wing,segment(v,joint,tip,.132*lift,.009*lift));
            wing=min(wing,segment(v,joint+vec2(.011,.102)*lift,tip+vec2(.0,.105)*lift,.071*lift,.003));
            float shape=j==0 ? wing : min(body,wing);
            float ink=1.-smoothstep(-px*.61,px*.77,shape*reach);
            float sun=.33+.27*sin(beat-v.x)+.17*side;
            vec3 feathers=mix(vec3(.33,.384,.491),vec3(1.,.88,.711),sun);
            if (body<wing && j==1) feathers=mix(vec3(.38,.412,.53),vec3(.96,.854,.69),smoothstep(.0,.16,-v.y));
            float alpha=smoothstep(.065,.33,egg)*(1.-smoothstep(1.27,2.19,t));
            rgb=mix(rgb,feathers,ink*alpha);
        }
    }
    return rgb;
}

// 三维关节使用正交相机投影，整体按纵深缩小。双脚先压住木梁，腾空后依次收膝、展臂、翻身。
vec3 jumper(vec3 rgb, vec2 p, vec2 center, vec2 scale, float px, float flight) {
    float height=.158/(1.+.94*flight);
    vec2 v=(p-center)*scale/height;
    if (max(abs(v.x),abs(v.y))>.77 || egg>3.62) return rgb;
    float aa=px/height;
    float load=smoothstep(.27,.65,egg)*(1.-smoothstep(.69,.89,egg));
    float launch=smoothstep(.85,1.23,egg);
    float openArms=smoothstep(.69,1.48,egg)*(1.-smoothstep(2.56,3.08,egg));
    float tuck=smoothstep(2.42,2.97,egg)*(1.-smoothstep(3.,3.4,egg));
    float land=smoothstep(3.02,3.51,egg);
    float pitch=.235+.58*load+1.29*smoothstep(.79,1.78,egg)
               +.52*smoothstep(1.77,2.72,egg)+2.59*smoothstep(2.59,3.48,egg);
    float yaw=.79-.27*openArms+.27*land;
    float elevation=.49+.41*openArms+.15*land;
    vec3 axisX=vec3(cos(yaw),0.,-sin(yaw));
    vec3 axisY=vec3(-sin(yaw)*sin(elevation),-cos(elevation),-cos(yaw)*sin(elevation));
    mat3x2 project=transpose(mat2x3(axisX,axisY));
    vec2 up=project*vec3(0.,cos(pitch),sin(pitch));
    vec2 front=project*vec3(0.,-sin(pitch),cos(pitch));
    vec2 side=project*vec3(1.,0.,0.);
    float roll=.21*openArms-.27*tuck;
    vec2 shoulderLine=side*cos(roll)+front*sin(roll);
    front=front*cos(roll)-side*sin(roll);
    vec2 chest=up*.293;
    vec2 neck=up*.362;
    vec2 head=up*.430+front*(.025+.041*tuck);
    float body=segment(v,up*.061,chest,.068,.103);
    body=min(body,segment(v,neck+front*.018,neck-front*.037,.058,.067));
    body=min(body,segment(v,head-front*.02,head+front*.062,.049,.021));
    body=min(body,segment(v,neck*.89,head,.048,.035));
    body=min(body,segment(v,head-up*.026,head+up*.012,.052,.061));
    body=min(body,segment(v,-up*.007,up*.079,.087,.081));
    float limbs=1., cloth=1., hands=1.;
    for (int i=0;i<2;i++) {
        float s=i==0 ? -1. : 1.;
        vec2 hip=side*.049*s;
        float wind=.015*openArms+.024*sin(egg*5.78+s*1.22);
        vec2 hem=hip*.95-(.021+wind*.31)*front-up*(.035+.014*launch+.009*s);
        cloth=min(cloth,segment(v,hip*.72+up*.05,hem,.052,.039));
        float bend=.13+.83*load;
        float thigh=mix(pitch+bend,.053+s*.11+.94*tuck,launch);
        float calf=mix(pitch-bend,-.23+s*.175-.34*tuck+.25*land,launch);
        vec2 knee=hip+.224*(front*sin(thigh)-up*cos(thigh))+side*s*.017*openArms;
        vec2 ankle=knee+.224*(front*sin(calf)-up*cos(calf));
        vec2 toe=ankle+.098*mix(vec2(-.71,-.034),-up*.91+front*.36,launch*(1.-land*.72));
        limbs=min(limbs,segment(v,hip,knee,.057,.039));
        limbs=min(limbs,segment(v,knee,ankle,.041,.025));
        limbs=min(limbs,segment(v,ankle,toe,.031,.019));
        vec2 shoulder=chest+shoulderLine*.105*s;
        body=min(body,segment(v,shoulder,chest,.049,.095));
        float reach=.189+1.281*openArms+.26*land;
        float sweep=-.69-1.136*load+.32*openArms+1.54*tuck+.31*land;
        vec2 elbow=shoulder+.178*(shoulderLine*s*sin(reach)
                  +cos(reach)*(sin(sweep)*front-cos(sweep)*up));
        vec2 wrist=elbow+.148*(shoulderLine*s*sin(reach-.12)
                  +cos(reach-.12)*(sin(sweep+.74)*front-cos(sweep+.74)*up));
        vec2 hand=wrist+(wrist-elbow)*.595+front*.012;
        vec2 thumb=wrist+(wrist-elbow)*.27+.035*front;
        hands=min(hands,segment(v,wrist,hand,.019,.012));
        hands=min(hands,segment(v,wrist,thumb,.014,.006));
        limbs=min(limbs,segment(v,shoulder,elbow,.046,.031));
        limbs=min(limbs,segment(v,elbow,wrist,.035,.021));
        limbs=min(limbs,segment(v,mix(elbow,wrist,.18),mix(elbow,wrist,.79),.033,.026));
    }
    float shape=min(min(body,limbs),min(hands,cloth));
    float sun=clamp((dFdy(shape)-dFdx(shape))*.78/aa,.0,1.);
    vec3 shade=mix(vec3(.028,.042,.085),vec3(.10,.152,.245),.43+.38*sun-.33*v.y);
    shade+=sunset*(.76*sun+.092)*smoothstep(-.015-aa,.0,shape);
    shade+=vec3(.089,.053,.021)*(1.-smoothstep(-.003,.004,hands))*smoothstep(-.01,.0,body);
    shade+=moon*.066*(1.-smoothstep(.0,.026,abs(cloth)))*smoothstep(-.03,.0,body);
    float rim=exp2(-175.*abs(shape)*height);
    float alpha=1.-smoothstep(-aa*.68,aa*.77,shape);
    float behind=smoothstep(.808,.828,p.y+.19*(p.x-wagon.x));
    float fadeIn=smoothstep(.065,.32,egg)*(1.-behind);
    return mix(rgb+sunset*rim*.12*fadeIn,shade,alpha*fadeIn);
}

// 空气沿下落轨迹被推开，越接近草车，两侧气流越窄。
vec3 slipstream(vec3 rgb, vec2 p, vec2 center, vec2 scale, float t, float px) {
    vec2 d=(p-center)*scale;
    if (d.y>0. || d.y<-.25 || abs(d.x)>.22) return rgb;
    float visibility=smoothstep(.36,.64,t)*(1.-smoothstep(.93,1.,t));
    float progress=clamp(-d.y*4.,0.,1.);
    float edge=abs(d.x+(.124-.103*t)*d.y+.004*sin(d.y*22.+egg*14.))-.063+.031*t+.42*d.y*d.y+.161*d.y;
    float mist=sin(48.*d.y-32.*egg+sign(d.x)*1.571);
    float stream=1.-smoothstep(.0,.001+px,abs(edge));
    stream+=.61*(1.-smoothstep(.0,.0006+px,abs(edge+.012+.025*d.y)));
    return rgb+moon*visibility*(4.*progress*(1.-progress))*(.137+.089*mist)*(stream+.97*exp2(-381.*abs(edge)));
}

vec3 chaff(vec3 rgb, vec2 p, vec2 scale, float px) {
    float t=egg-3.474;
    vec2 v=(p-wagon)*scale;
    if (t<0. || t>1.39 || abs(v.x)>.26 || v.y<-.19 || v.y>.136) return rgb;
    // 接触时压低草尖，草屑向两侧抛出，车架和车轮保持静止。
    float pile=patchLight(v,vec2(0.,.008),vec2(.052,.034));
    float dip=sin(t*14.)*exp(-5.05*t)*pile*.021;
    if (pile>.001) rgb=mix(rgb,scene(p-vec2(.0,dip)),smoothstep(0.,.065,t)*(1.-smoothstep(.33,.8,t))*smoothstep(.02,.16,pile));
    vec2 dust=(v-vec2(.04,-.074)*t)/(vec2(.059,.027)+t*.094);
    float haze=exp2(-dot(dust,dust))*smoothstep(.0,.26,t)*(1.-smoothstep(.31,1.28,t));
    rgb+=sunset*haze*(.239+.264*noise(43.*v-vec2(.38*t,-t)));
    float glint=0., tintY=0.;
    for (int i=0;i<31;i++) {
        float j=float(i), r=hash21(vec2(j,13.)), h=hash21(vec2(j,41.));
        float dt=max(.0,t-.115*r);
        float side=2.*h-1.;
        vec2 pos=vec2(side*(.017+.281*dt),.005+dt*(.64*dt-.19-.405*r));
        float angle=j*11.7+dt*(h-.5)*19.;
        vec2 straw=(.001+.006*r)*vec2(cos(angle),sin(angle));
        float s=segment(v,pos-straw,pos+straw,.00098,.00045);
        float seed=1.-smoothstep(-.0002,px,s);
        glint+=seed;
        tintY+=seed*r;
    }
    float alpha=min(glint,1.)*smoothstep(.0,.065,t)*(1.-smoothstep(.59,1.25,t))*(1.-smoothstep(.073,.127,v.y));
    vec3 strawTone=mix(vec3(.79,.45,.114),vec3(1.,.871,.487),min(1.,tintY));
    return mix(rgb,strawTone,alpha);
}

vec3 paint(vec2 uv, vec3 col) {
    vec2 scale=vec2(aspect,1.);
    float shot=smoothstep(.0,.87,egg)*(1.-smoothstep(4.03,5.23,egg));
    float t=clamp((egg-.89)/2.66,0.,1.);
    float crouch=smoothstep(.27,.65,egg)*(1.-smoothstep(.69,.89,egg));
    vec2 center=vec2(mix(ledge.x,wagon.x,t*(1.31-.31*t)),
                     mix(.239+.026*crouch,.856,t*t)-.273*t*(1.-t));
    vec2 p=uv;
    float zoom=1.+shot*(.39+.228*smoothstep(.2,.96,t));
    if (shot>0.) {
        vec2 size=crop.xy/zoom;
        vec2 aim=center+vec2(.0,(.073-.162*t)*min(1.,size.y/.44));
        vec2 corner=clamp(aim-size*vec2(.57,.49),vec2(.0),1.-size);
        p=mix(crop.zw,corner,shot)+(uv-crop.zw)/zoom;
    }
    float px=max(fwidth(p.y),.00017);
    vec3 rgb=shot>0. ? scene(p) : col;
    vec2 cursor=(p-pointer)*scale;
    float beam=hover*exp2(-48.*dot(cursor,cursor))*(1.-shot);
    float timber=patchLight(p,ledge,vec2(.035,.016));
    rgb+=sunset*timber*(.079+.061*sin(time*2.89)+.32*beam)*(1.-shot);
    float flicker=sin(2.8*time+p.x*31.)+.38*sin(6.37*time-p.x*44.);
    float edge=smoothstep(.02,.264,fwidth(dot(rgb,vec3(.26,.63,.11))));
    if (p.x>.835 && p.x<.925 && p.y<.23) {
        float fabric=smoothstep(.0,.07,.921-p.x)*(1.-smoothstep(.186,.217,p.y));
        float phase=(.921-p.x)*106.-4.72*time+3.7*p.y;
        float breeze=sin(phase)+.36*sin(phase*1.9+.4*time);
        rgb=scene(p+vec2(.0023,.0058)*breeze*fabric*(1.+beam));
    }
    if (p.y>.61 && p.y<.87 && p.x>.35 && p.x<.8) {
        float bank=.90-.436*p.x;
        float water=smoothstep(max(.651,bank),max(.651,bank)+.012,p.y)
                   *(1.-smoothstep(1.068,1.089,p.y+.538*p.x))
                   *smoothstep(.372,.41,p.x)*(1.-smoothstep(.766,.792,p.x));
        float wave=sin(664.*p.y+18.*p.x-4.12*time+1.39*sin(71.*p.x+time))
                 +.48*sin(293.*p.y-22.*p.x+2.71*time)+beam*sin(137.*length(cursor)-6.*time);
        rgb=scene(p+vec2(.00042,.0011)*water*wave);
        rgb+=sunset*water*smoothstep(.526,.87,rgb.r)*wave*.085;
    }
    float lamps=smoothstep(.54,.94,rgb.r)*smoothstep(.09,.44,rgb.r-rgb.b)*smoothstep(.41,.49,p.y);
    float lantern=patchLight(p,vec2(.889,.751),vec2(.023,.039));
    float rose=patchLight(p,vec2(.279,.471),vec2(.018,.033));
    rgb+=sunset*(lamps*(.092*flicker+.42*beam)+(lantern+rose)*(.088+.07*flicker+.34*beam));
    rgb+=moon*beam*(.051+.21*edge);
    if (click.z<1.88 && abs(click.z-egg)>.045) {
        float ring=length((p-click.xy)*scale)-click.z*.66;
        float sweep=exp2(-61.*ring*ring)*(1.-smoothstep(1.22,1.88,click.z));
        vec3 pulseColor=mix(vec3(.055,.18,.315),moon,.17+edge*.65);
        rgb=mix(rgb,pulseColor,sweep*.53)+moon*sweep*.24*exp2(-81.*abs(ring));
        rgb+=sunset*sweep*lamps*.46;
    }
    if (shot>0.) {
        vec2 border=(uv-crop.zw)/crop.xy-.5;
        rgb*=1.-shot*.41*dot(border,border);
        rgb=scatter(rgb,p,scale,px);
        if (egg<3.6) {
            rgb=slipstream(rgb,p,center,scale,t,px);
            rgb=jumper(rgb,p,center,scale,px,t);
        }
        rgb=chaff(rgb,p,scale,px);
    }
    return clamp(rgb,0.,1.);
}
`
};
