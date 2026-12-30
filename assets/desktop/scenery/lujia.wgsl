// 所有光照在原画坐标中计算。只改变入射光和反射，不挪动底图。
fn evening_air(uv: vec2<f32>, col: vec3<f32>, offset: f32, sun: f32) -> vec3<f32> {
    let gold = u_rune.params[6].rgb;
    let dx = offset*aspect;
    let dy = uv.y-0.356;
    let reach = 1.0-smoothstep(0.27,0.63,abs(dx));
    var rgb = col;
    if (uv.y < 0.54 && reach > 0.0) {
        // 云隙透出的斜光随雾缓移，远处仍是冷色山影。
        let radius = sqrt(dx*dx+dy*dy+0.0001);
        let ray = vec2<f32>(dx,dy)/radius;
        let drift = noise(uv*vec2<f32>(6.0,14.0)-vec2<f32>(time*0.125,time*0.035));
        let wind = vec2<f32>(0.12*time,0.23*drift-0.17*time);
        let rays = 0.74*noise(ray*5.8+wind)+0.26*noise(ray*17.0+wind*1.6);
        let air = exp(-41.0*dy*dy)*(1.0-smoothstep(0.465,0.54,uv.y))*reach;
        let beams = smoothstep(0.055,0.13,radius)*smoothstep(0.33,0.84,rays);
        let gauze = 0.28+0.44*drift+0.52*beams;
        let corona = exp(-34.0*(dx*dx+dy*dy));
        let light = air*gauze*(0.055+0.25*sun)+corona*(0.05+0.14*sun);
        rgb += (1.0-col)*gold*gold*light;
    }
    if (uv.y > 0.64) {
        // 风掠过芦穗，循着亮梢从左向右送出金色反光。
        let fringe = smoothstep(0.66,0.83,uv.y+0.13*abs(uv.x-0.48));
        let hair = smoothstep(0.30,0.63,col.g)*smoothstep(0.14,0.36,col.r-col.b);
        let breeze = noise(uv*vec2<f32>(11.0,5.0)-vec2<f32>(0.61*time,0.18*time));
        let lit = fringe*hair*(0.30+0.70*reach);
        rgb += gold*lit*(0.24*sun+0.24*breeze-0.17);
    }
    return rgb;
}

fn paint(uv: vec2<f32>, col: vec3<f32>) -> vec3<f32> {
    let gold = u_rune.params[6].rgb;
    let offset = uv.x-u_rune.params[6].w;
    let sun = u_rune.params[0].x;
    var rgb = evening_air(uv,col,offset,sun);
    if (click.z < 0.68 && abs(click.z - egg) > 0.04) {
        let dist = length((uv - click.xy)*vec2<f32>(aspect, 1.0));
        let ring = dist - click.z*0.095;
        rgb += gold*0.095*exp(-63000.0*ring*ring)*(1.0-smoothstep(0.08,0.68,click.z));
    }
    if (uv.y < 0.508 || uv.y > 0.753) { return rgb; }
    let lake = smoothstep(0.508,0.525,uv.y)*(1.0-smoothstep(0.635,0.753,uv.y));
    // 短波和长波分别漂移。压住背光的波谷，让高亮水面也能看出波峰掠过。
    let breadth = 0.063+0.22*(uv.y-0.508);
    let path = exp(-offset*offset/(breadth*breadth));
    let waterline = smoothstep(0.07,0.17,uv.x)*(1.0-smoothstep(0.48,0.56,uv.x));
    let flow = noise(uv*vec2<f32>(24.0,93.0)+vec2<f32>(-time*0.42,time*0.55));
    let threads = noise(uv*vec2<f32>(82.0,488.0)+vec2<f32>(time*0.93,flow*1.36-time*0.87));
    let wave = sin(uv.y*680.0+flow*5.0+time*3.5);
    let glints = smoothstep(0.51,0.91,threads+0.14*wave);
    let reflection = lake*waterline*(0.12+0.88*path);
    let sparkle = glints*glints*(0.30+0.39*sun);
    let trough = (0.5-0.5*wave)*(1.0-glints);
    rgb += reflection*(gold*(sparkle+0.10*sun)-col*(0.20*trough+0.04));
    if (egg < 2.8) {
        // 避开木桩，光从船下的倒影散入开阔湖面。
        let open = 1.0-smoothstep(0.535,0.575,uv.x);
        let near = smoothstep(0.696,0.73,uv.x)*(1.0-smoothstep(0.779,0.806,uv.x))
                 * smoothstep(0.605,0.624,uv.y)*(1.0-smoothstep(0.632,0.648,uv.y));
        let far = (1.0-smoothstep(0.518,0.534,uv.y))*(1.0-smoothstep(0.68,0.73,uv.x));
        let water = max(max(open,near),far)*lake*smoothstep(0.095,0.20,uv.x);
        let d = length((uv-u_rune.params[3].zw)*vec2<f32>(aspect,3.2));
        let crest = d-egg*0.48;
        let envelope = smoothstep(0.0,0.14,egg)*(1.0-smoothstep(1.38,2.8,egg));
        let broken = glints*glints*(0.68+0.32*sin(uv.y*608.0+time*5.0));
        rgb += gold*water*envelope*broken*(0.36*exp(-47.0*crest*crest)+0.09*exp(-9.0*crest*crest));
    }
    return clamp(rgb,vec3<f32>(0.0),vec3<f32>(1.0));
}
