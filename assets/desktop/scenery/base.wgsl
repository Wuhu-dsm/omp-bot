// 绘制函数使用原画坐标和 sRGB 值。Rune 的图集坐标、预乘及色域转换只在入口处理。
var<private> time: f32;
var<private> aspect: f32;
var<private> hover: f32;
var<private> egg: f32;
var<private> pointer: vec2<f32>;
var<private> resolution: vec2<f32>;
var<private> click: vec3<f32>;
var<private> crop: vec4<f32>;
var<private> scene_lod: f32;

fn scene(uv: vec2<f32>) -> vec3<f32> {
    let rect = u_rune.tex[0].atlas_uv;
    // 右栏展开后取景向地标移动，超出原画的部分仅在磨砂玻璃下镜像延展。
    let p = vec2<f32>(1.0-abs(1.0-uv.x), uv.y);
    let pos = rect.xy + clamp(p*rect.zw, vec2<f32>(0.5), rect.zw-0.5);
    let tc = pos / vec2<f32>(textureDimensions(t_tex0, 0));
    return rune_linear_to_srgb(textureSampleLevel(t_tex0, s_src, tc, scene_lod).rgb);
}

fn hash21(p: vec2<f32>) -> f32 {
    var s = fract(p.xyx*vec3<f32>(0.1031,0.1030,0.0973));
    s += vec3<f32>(dot(s,s.yzx+33.33));
    return fract((s.x+s.y)*s.z);
}

fn noise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    var t = fract(p);
    t = t*t*(3.0-2.0*t);
    return mix(mix(hash21(i), hash21(i+vec2<f32>(1.0,0.0)), t.x),
               mix(hash21(i+vec2<f32>(0.0,1.0)), hash21(i+vec2<f32>(1.0)), t.x), t.y);
}
