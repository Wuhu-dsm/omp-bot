window.gameScenes.wulin = {
  hotspot: [.824, .405, .092],
  hint: '点击客栈红灯，触发七星连斩',
  shader: `
const vec2 lantern = vec2(.824, .405);
const vec3 frost = vec3(.63,.85,1.);
const vec3 ember = vec3(1.,.32,.085);

// 细雨按景深分层。每条雨线一直留在自己的斜列，起落错开，速度不随行号跳变。
float rain(vec2 p, vec2 grid, float speed, float px) {
    vec2 q = vec2(p.x + .176*p.y, p.y) * grid;
    float wind = hash21(vec2(floor(q.x),grid.y));
    q.y -= speed*time*(.71 + .52*wind) + wind*17.;
    float id = hash21(floor(q));
    vec2 f = fract(q)-.5;
    float width = max(.037, .97*grid.x*px);
    float streak = 1.-smoothstep(.0, width, abs(f.x-(id-.5)*.72));
    float drop = max(0.,1.-abs(f.y)*4.7);
    return streak*drop*(.25+.75*id)*min(1.,.104/width);
}

// 以长街的消失点压缩水波。雨点只在各自格内扩散，一次撞击带一圈较弱的回波。
float paving(vec2 uv, float depth) {
    vec2 q = vec2(uv.x*aspect*11., 11.*log(1.+1.55*depth));
    float id = hash21(floor(q));
    float life = fract(time*(.64+.82*id)+id*7.);
    vec2 center = vec2(id,fract(31.*id))*.31+.345;
    float r = length(fract(q)-center) - .313*sqrt(life);
    float rings = exp2(-590.*r*r)-.42*exp2(-390.*(r+.09)*(r+.09));
    return rings*smoothstep(.0,.1,life)*(1.-smoothstep(.29,.96,life));
}

// 前缘如刀背，背侧渐薄，刀尖越过时才留下第二道暗红拖尾。
vec3 cut(vec2 offset, vec2 direction, float age, float reach, float px) {
    vec2 normal = vec2(-direction.y,direction.x);
    vec2 q = vec2(dot(offset,direction),dot(offset,normal))/reach;
    float s = .5+.5*q.x;
    if (s < .0 || s > 1.) return vec3(.0);
    float shape = 4.*s*(1.-s);
    float head = 1.-(1.-min(1.,age*4.6))*(1.-min(1.,age*4.6));
    float pass = head-s;
    float show = smoothstep(-.04,.01,pass)*(1.-smoothstep(.17,.69,age));
    float d = (q.y+.27*q.x*q.x)*reach;
    float core = 1.-smoothstep(.00025,.0017*shape+px,abs(d));
    float steel = exp2(-abs(d)*242.)*.66 + core;
    float tail = exp2(-abs(d-.013*shape)*121.)*smoothstep(.0,.02,d+.004);
    float tip = max(0.,1.-length(vec2(pass*reach*2.,d))/.022);
    return show*(shape*(frost*steel + ember*tail*.76) + vec3(.97,.84,.57)*tip*tip);
}

// 以红灯和残旗为两个锚点，七记落刀沿弧线先后出鞘，斩断倒垂的红绳。
vec3 seven(vec2 uv, vec2 scale, float px) {
    float t = (lantern.x-uv.x)/.648;
    float bow = t*(1.-t);
    float lineY = lantern.y+.008*t-.44*bow;
    float age = egg-t*1.44;
    float pull = smoothstep(-.14,.0,age)*(1.-smoothstep(.28,.94,age));
    float line = abs(uv.y-lineY+.065*bow*sin(19.*t-egg*6.));
    float thread = (1.-smoothstep(.0002,.0011+px,line))+.26*exp2(-248.*line);
    vec3 glow = vec3(1.,.125,.051)*thread*pull*smoothstep(.0,.045,bow);
    for (int i=0; i<7; i++) {
        float n = float(i)/6.;
        float stepAge = egg-1.44*n;
        if (stepAge < .0 || stepAge > .69) continue;
        vec2 point = lantern+vec2(-.648*n, .008*n-.44*n*(1.-n));
        vec2 dir = (i%2==0) ? vec2(-.6,.8) : vec2(-.8,-.6);
        glow += cut((uv-point)*scale,dir,stepAge,i==6 ? .25 : .158,px);
    }
    return glow;
}

vec3 paint(vec2 uv, vec3 col) {
    float px = max(fwidth(uv.y),.0003);
    vec2 scale = vec2(aspect,1.);
    vec2 cursor = (uv-pointer)*scale;
    vec2 lamp = (uv-lantern)*scale;
    float focus = hover*exp2(-52.*dot(cursor,cursor));
    float approach = hover*(1.-smoothstep(.051,.163,length((pointer-lantern)*scale)));
    float strike = smoothstep(0.,.17,egg)*(1.-smoothstep(1.59,2.82,egg));
    float flicker = .64*sin(3.1*time)+.36*sin(7.7*time+.49*sin(time*2.));
    float fire = .094*flicker + .35*approach + .45*strike;
    float edge = smoothstep(.01,.15,fwidth(col.b));
    float radius = length(lamp);
    float swingAngle = (.019+.036*strike+.028*approach)*sin(2.1*time);
    vec3 rgb = col;
    float ripple = 0.;
    float wet = 0.;

    // 锁住横梁、链顶和滑轮。布尾随阵风扭转，灯摆动时流苏稍晚跟上。
    if (uv.y < .674 && uv.y > .22) {
        if (uv.x < .245 && uv.x > .1) {
            float across = abs(uv.x-(.222-.135*uv.y));
            float fabric = (1.-smoothstep(.025,.048,across))*smoothstep(.25,.53,uv.y)
                         * (1.-smoothstep(.624,.672,uv.y));
            float wind = sin(13.*uv.y-time*3.)+.39*sin(34.*uv.y-time*4.7);
            rgb = scene(uv+vec2(.0038,.0009)*fabric*wind*(1.+focus+1.68*strike));
        }
        if (uv.x > .765 && uv.x < .882) {
            float zone = (1.-smoothstep(.035,.054,abs(uv.x-.825)))
                       * (1.-smoothstep(.59,.625,uv.y));
            float swing = swingAngle*max(.0,uv.y-.263);
            swing += .006*sin(2.1*time-.92)*smoothstep(.494,.599,uv.y);
            rgb = scene(uv+vec2(zone*swing/aspect,.0));
        }
    }

    // 路缘按石栏、台阶和远处巷口定界，门窗不跟着倒影晃动。
    float bank = .758 + .71*max(.0,.247-uv.x)+.104*max(.0,uv.x-.56);
    if (uv.y > bank) {
        float depth = (uv.y-.75)*4.;
        wet = smoothstep(bank,bank+.022,uv.y);
        ripple = paving(uv,depth);
        float wave = sin(473.*uv.y+8.*uv.x+3.4*time+sin(67.*uv.x+time));
        wave += .54*sin(237.*uv.y-46.*uv.x-2.79*time);
        if (click.z < 1.37) {
            vec2 center = vec2(click.x,max(click.y,.863));
            float d = length((uv-center)*vec2(aspect,4.8))-.45*click.z;
            ripple += sin(114.*d)*exp2(-180.*d*d)*(1.-smoothstep(.18,1.37,click.z));
        }
        float ring = length(cursor*vec2(1.,3.32));
        ripple += focus*.67*sin(ring*105.-3.93*time);
        float bend = wet*(.00087*wave+.0028*ripple)*(.44+depth);
        // 灯摆映入水中，亮纹相对石缝移动，岸边保持静止。
        float sway = swingAngle*.142/aspect*wet*exp2(-155.*lamp.x*lamp.x);
        rgb = scene(uv+vec2(.53*bend+sway,bend));
    }

    // 云气只提亮远山与谷底的蓝灰雾。湿石高光根据原画冷暖区在刀光、灯火间过渡。
    float fog = smoothstep(.037,.148,col.b-col.r)*(1.-smoothstep(.69,.769,uv.y));
    if (fog > .0) {
        float drift = noise(uv*vec2(4.,17.)+vec2(.16*time,-.059*time));
        rgb += frost*fog*(drift-.46)*.094;
    }
    float scarlet = smoothstep(.075,.44,rgb.r-rgb.b);
    float lampLight = exp2(-79.*radius*radius);
    float shimmer = exp2(-217.*lamp.x*lamp.x)*wet;
    float hot = scarlet*(lampLight*.71+shimmer*.76);
    rgb += ember*(lampLight*(.036+fire*.38)+hot*fire);
    rgb += mix(frost,ember,scarlet)*(wet*ripple*.19+focus*(.062+edge*.19));
    vec2 p = uv*scale;
    float streak = rain(p,vec2(83.,17.),7.3,px)*.14 + rain(p,vec2(39.,8.),6.6,px)*.21;
    rgb += mix(frost,ember,lampLight)*streak*(.76+.68*focus+.64*lampLight+.49*strike);

    if (click.z < .69 && abs(egg-click.z) > .045) {
        vec2 dir = click.x < .5 ? vec2(.8,-.6) : vec2(-.8,-.6);
        rgb += cut((uv-click.xy)*scale,dir,click.z,.195,px);
    }
    if (egg < 2.95) rgb += seven(uv,scale,px);
    return clamp(rgb,.0,1.);
}
`
};
