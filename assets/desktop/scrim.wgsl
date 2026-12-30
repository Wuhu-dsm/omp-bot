fn panel_distance(p: vec2<f32>, box: vec4<f32>, radius: f32) -> f32 {
    let r = min(radius,min(box.z,box.w));
    let q = abs(p-box.xy)-box.zw+r;
    return length(max(q,vec2<f32>(0.0))) + min(max(q.x,q.y),0.0)-r;
}

// 合并重叠轮廓，保留左栏、底栏和托盘各自的迎光位置。
fn surface_coverage(p: vec2<f32>) -> vec4<f32> {
    let edges = u_rune.params[8];
    if (edges.w < 0.5) { return vec4<f32>(0.0); }
    let d = panel_distance(p,u_rune.params[7],edges.y);
    let editor = 1.0-smoothstep(-9.0,0.0,d);
    let rail = 1.0-smoothstep(edges.x-16.0,edges.x,p.x);
    let footer = smoothstep(0.0,9.0,p.y-u_rune.size.y+edges.z);
    var coverage = max(editor,max(rail,footer));
    for (var i = 0; i < i32(edges.w)-1; i = i+1) {
        let box = u_rune.params[9+2*i];
        let style = u_rune.params[10+2*i];
        let edge = panel_distance(p,box,style.x);
        coverage = max(coverage,style.y*(1.0-smoothstep(-8.0,0.0,edge)));
    }
    return vec4<f32>(coverage,rail,footer,d);
}

fn surface_light(p: vec2<f32>, rgb: vec3<f32>, surfaces: vec4<f32>) -> vec3<f32> {
    let coverage = surfaces.x;
    if (coverage <= 0.0) { return rgb; }
    if (u_rune.params[4].w < 0.5) {
        // 日景同时压住白云和抬起树影，保留冷暖色差。
        let paper = u_rune.params[5].rgb;
        let scene = clamp(rgb,vec3<f32>(0.0),vec3<f32>(1.0));
        let glare = smoothstep(0.36,1.0,dot(scene,vec3<f32>(0.2126,0.7152,0.0722)));
        return mix(rgb,0.61*paper+0.34*scene-0.10*glare,coverage);
    }
    let peak = max(rgb.r,max(rgb.g,rgb.b));
    let over = max(peak-0.19,0.0);
    let rolloff = over-over/(1.0+4.8*over);
    let base = rgb*(1.0-coverage*rolloff/max(peak,0.001));
    let sun = u_rune.params[0].x;
    if (sun <= 0.0) { return base; }
    let edges = u_rune.params[8];
    let box = u_rune.params[7];
    let rail = surfaces.y;
    let footer = surfaces.z;
    let d = surfaces.w;
    let editor = 1.0-smoothstep(-9.0,0.0,d);

    // 将原景的光柱投到真实面板边界，收起侧栏、移动托盘时光斑随之离开。
    let art = p/u_rune.size*crop.xy+crop.zw;
    let dx = art.x-u_rune.params[6].w;
    let axis = exp(-18.0*dx*dx);
    let horizon = art.y-0.39;
    let wash = exp(-7.0*horizon*horizon);
    let bevel = exp(-abs(p.x-edges.x)/40.0);
    let side = rail*axis*(0.06+0.25*bevel)*(0.38+0.62*wash);
    let foot = footer*axis*exp(-abs(p.y-u_rune.size.y+edges.z)/15.0)*0.22;
    let leading = 1.0-smoothstep(0.0,0.95,(p.x-box.x+box.z)/max(1.0,box.z));
    let tray = editor*axis*leading*exp(-abs(d)/23.0)*0.32;
    let bounce = max(side,max(foot,tray))*(0.22+0.78*sun);
    let champagne = u_rune.params[6].rgb;
    return base+(1.0-base)*champagne*champagne*bounce;
}

fn reading_light(screen: vec2<f32>, rgb: vec3<f32>, surfaces: vec4<f32>) -> vec3<f32> {
    let p = screen*u_rune.size;
    let base = surface_light(p,rgb,surfaces);
    let reading = u_rune.params[4];
    if (reading.y <= 0.0) { return base; }
    let distance_x = abs(p.x - reading.x - 0.5*reading.y);
    let dark = reading.w > 0.5;
    let feather = min(0.28*reading.y,select(208.0,84.0,dark));
    let side = 1.0-smoothstep(0.5*reading.y-0.28*feather,0.5*reading.y+feather,distance_x);
    let tail = 1.0-smoothstep(reading.z,reading.z+min(230.0,u_rune.size.y*0.34),p.y);
    let lum = dot(rgb,vec3<f32>(0.2126,0.7152,0.0722));
    // 红灯笼的亮度低于同强度天光，按最强色道保护行尾和复制区。
    let peak = max(rgb.r,max(rgb.g,rgb.b));
    let strength = select(mix(0.50,0.78,smoothstep(0.18,0.80,1.0-lum)),
                          mix(0.45,0.84,smoothstep(0.18,0.84,peak)),dark);
    return mix(base,u_rune.params[5].rgb,strength*side*tail);
}
