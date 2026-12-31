// 仅收拢眼窝，避免闭眼时把五官、腮红或底部字标一起拉伸。
fn blink_eye(q: vec2<f32>, body: vec4<f32>, x: f32, opening: f32) -> vec4<f32> {
    let d = q - vec2<f32>(x, 0.391);
    if (abs(d.x) > 0.049 || abs(d.y) > 0.083) { return body; }
    let window = (1.0-smoothstep(0.038, 0.049, abs(d.x)))*(1.0-smoothstep(0.068, 0.083, abs(d.y)));
    let brow = rune_sample_srgb(vec2<f32>(x, 0.305)).rgb;
    let chin = rune_sample_srgb(vec2<f32>(x, 0.49)).rgb;
    let pixel = vec2<f32>(d.x, d.y/opening);
    let ellipse = length(pixel/vec2<f32>(0.04, 0.068));
    let iris = rune_sample_srgb(vec2<f32>(q.x, 0.391+pixel.y)).rgb;
    let fur = mix(mix(brow, chin, smoothstep(0.305, 0.49, q.y)), iris, 1.0-smoothstep(0.93, 1.06, ellipse));
    let blush = smoothstep(0.13, 0.20, body.r-body.g)*smoothstep(0.55, 0.66, body.r);
    return vec4<f32>(mix(body.rgb, fur, window*(1.0-blush)), body.a);
}

@fragment
fn fs_main(input: RuneShaderIn) -> @location(0) vec4<f32> {
    let q = input.uv;
    let warm = u_rune.params[0].rgb;
    let dark = u_rune.params[0].a > 0.5;
    let tint = u_rune.params[1].rgb;
    let cool = u_rune.params[2].rgb;
    let light = u_rune.params[3];
    let time = light.x;
    let pat = u_rune.params[4].x;
    let m = light.yz - vec2<f32>(0.5, 0.38);
    let near = light.w * (1.0-smoothstep(0.23, 0.56, length(m*vec2<f32>(1.65, 1.0))));
    let head = 1.0 - smoothstep(0.611, 0.665, q.y);
    let joy = exp(-4.3*pat);
    let bob = 0.004*(1.0-cos(time*1.65))+0.049*joy*sin(15.0*pat);
    let lean = near * m.x;
    let a = q + head*vec2<f32>(-0.013*lean, bob+0.007*near+0.014*lean*(q.x-0.5));
    var body = rune_sample_srgb(a);
    let phase = time % 4.8;
    let blink = max(smoothstep(1.05, 1.12, phase)*(1.0-smoothstep(1.16, 1.27, phase)),
        smoothstep(0.0, 0.09, pat)*(1.0-smoothstep(0.34, 0.52, pat)));
    if (blink > 0.002) {
        body = blink_eye(a, body, 0.408, 1.0-0.91*blink);
        body = blink_eye(a, body, 0.589, 1.0-0.91*blink);
    }
    let blue = smoothstep(0.035, 0.18, body.b-body.r)*smoothstep(0.01, 0.075, body.g-body.r);
    var prism = mix(cool, warm, smoothstep(0.22, 0.78, a.x));
    let shaft = a.x+0.19*a.y-(0.61+0.31*sin(0.82*time));
    let shine = exp(-88.0*shaft*shaft);
    let lamp = (light.yz-a)*vec2<f32>(1.69, 1.0);
    let spotlight = near*exp(-17.0*dot(lamp, lamp));
    let edge = max(0.0, body.a-rune_sample(a-vec2<f32>(0.004, 0.007)).a);
    var coat = smoothstep(0.72, 0.97, body.r)*(1.0-blue);
    var paint = body.rgb;
    if (dark) {
        coat = smoothstep(0.25, 0.34, body.r)*(1.0-smoothstep(0.47, 0.54, body.r))
            * smoothstep(0.01, 0.04, body.b-body.r);
        paint = mix(paint, vec3<f32>(0.255, 0.334, 0.418), coat*0.64);
        paint = mix(paint, mix(warm, vec3<f32>(1.0), 0.65), 0.75*smoothstep(0.666, 0.696, a.y));
        prism = mix(cool, tint, smoothstep(0.4, 0.72, a.x)*0.95);
    } else {
        paint = mix(paint, tint, 0.29*smoothstep(0.666, 0.696, a.y));
    }
    paint = mix(paint, mix(cool, tint, 0.23), blue*0.66);
    paint += prism*coat*(0.044*shine+0.092*spotlight);
    paint = mix(paint, mix(prism, vec3<f32>(1.0), 0.37), edge*0.84*head);
    let cheek = max(0.0, paint.r-paint.g)*smoothstep(0.52, 0.63, paint.r);
    paint += vec3<f32>(0.24, 0.026, 0.025)*cheek*joy;

    return rune_from_srgb(vec4<f32>(paint, body.a));
}
