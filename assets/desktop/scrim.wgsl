// 只在阅读列压低景物反差。随最后一行淡出，空会话和纯风景保留原画。
fn reading_light(screen: vec2<f32>, rgb: vec3<f32>) -> vec3<f32> {
    let reading = u_rune.params[4];
    if (reading.y <= 0.0) { return rgb; }

    let p = screen*u_rune.size;
    let distance_x = abs(p.x - reading.x - 0.5*reading.y);
    let feather = min(0.28*reading.y, 208.0);
    let side = 1.0-smoothstep(0.5*reading.y-0.28*feather,0.5*reading.y+feather,distance_x);
    let tail = 1.0-smoothstep(reading.z,reading.z+min(230.0,u_rune.size.y*0.34),p.y);
    let dark = reading.w > 0.5;
    let lum = dot(rgb,vec3<f32>(0.2126,0.7152,0.0722));
    let demand = select(1.0-lum,lum,dark);
    let strength = mix(select(0.50,0.45,dark),0.78,smoothstep(0.18,0.80,demand));
    return mix(rgb,u_rune.params[5].rgb,strength*side*tail);
}
