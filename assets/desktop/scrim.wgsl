// 正文附近按背景亮度垫色，末行之后渐隐。整窗取样，列边界没有色块。
fn reading_light(screen: vec2<f32>, rgb: vec3<f32>) -> vec3<f32> {
    let reading = u_rune.params[4];
    let paper = u_rune.params[5].rgb;
    let dark = reading.w > 0.5;
    if (reading.y <= 0.0) { return rgb; }
    let p = screen*u_rune.size;
    let curve = select(vec4<f32>(0.82,0.56,0.06,0.72),vec4<f32>(0.72,0.42,0.10,0.78),dark);
    let pt = vec2<f32>((p.x-reading.x)/reading.y,screen.y);
    let r = length((pt-vec2<f32>(0.52,0.24))/vec2<f32>(0.90,curve.w));
    let a = mix(mix(curve.x,curve.y,smoothstep(0.0,0.56,r)),curve.z,smoothstep(0.56,1.0,r));
    let tail = 1.0-smoothstep(reading.z-16.0,reading.z+min(260.0,u_rune.size.y*0.34),p.y);
    let side = 1.0-smoothstep(0.43,0.69,abs(pt.x-0.5));
    let lum = dot(rgb,vec3<f32>(0.2126,0.7152,0.0722));
    let demand = select(1.0-lum,lum,dark);
    let protection = mix(0.27,0.77,smoothstep(0.12,0.77,demand));
    return mix(rgb,paper,max(a*(0.24+0.49*tail),protection*tail*side));
}
