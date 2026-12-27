use std::cell::RefCell;
use std::sync::LazyLock;

use rune::image::{Image, ImageCache};
use rune::{ElementShader, OwnedIcon, ShaderSpec, ShaderUniforms, Waker};

use super::gallery::rgb;
use super::scenery::{ASPECT, SceneFrame};
use super::tokens::{LandscapeId, ShellTokens};

pub const CATBOY_LIGHT_SVG: &[u8] = include_bytes!("../../assets/catboy-light.svg");
pub const CATBOY_DARK_SVG: &[u8] = include_bytes!("../../assets/catboy-dark.svg");
pub const CATBOY_HOME_SVG: &str = include_str!("../../assets/catboy-home.svg");
pub const APP_ICON_PNG: &[u8] = include_bytes!("../../assets/catboy-app.png");
pub const TRAY_ICON_PNG: &[u8] = include_bytes!("../../assets/catboy-tray-48.png");
pub const CATBOY_WGSL: &str = include_str!("../../assets/catboy.wgsl");
pub const GEIST_TTF: &[u8] = include_bytes!("../../assets/Geist.ttf");
pub const IOSKELEY_MONO_TTF: &[u8] = include_bytes!("../../assets/IoskeleyMono.ttf");
pub const APP_FONTS: &[&[u8]] = &[GEIST_TTF, IOSKELEY_MONO_TTF];
pub const APP_FAMILIES: (&str, &str) = (
    "Geist, Segoe UI Variable Text, Microsoft YaHei UI, sans-serif",
    "Ioskeley Mono, Consolas, monospace",
);

macro_rules! scene_shader {
    ($file:literal) => {
        LazyLock::new(|| ShaderSpec::new(concat!(
            include_str!("../../assets/scenery/base.wgsl"),
            include_str!(concat!("../../assets/", $file, ".wgsl")),
            include_str!("../../assets/scrim.wgsl"),
            include_str!("../../assets/scenery/finish.wgsl")
        )))
    };
}

// 只编译当前风景的程序，切换与逐帧更新共用缓存的源码和内容键。
static CLASSICS: LazyLock<ShaderSpec> = scene_shader!("landscape");
static TOUSSAINT: LazyLock<ShaderSpec> = scene_shader!("scenery/toussaint");
static COMMONWEALTH: LazyLock<ShaderSpec> = scene_shader!("scenery/commonwealth");
static WULIN: LazyLock<ShaderSpec> = scene_shader!("scenery/wulin");
static UNITY: LazyLock<ShaderSpec> = scene_shader!("scenery/unity");
static CAT: LazyLock<ShaderSpec> = LazyLock::new(|| ShaderSpec::new(CATBOY_WGSL));
static GLASS: LazyLock<ShaderSpec> = LazyLock::new(|| ShaderSpec::new(include_str!("../../assets/glass.wgsl")));
const COUNT: usize = LandscapeId::ALL_SCENES.len();

struct AssetCacheInner {
    cache: std::rc::Rc<ImageCache>,
    catboy_light: Option<Image>,
    catboy_dark: Option<Image>,
    landscapes: [Option<Image>; COUNT],
    previews: [Option<Image>; COUNT],
    cached_scale_bits: u32,
}

pub struct BrandAssets {
    home_icon: Option<OwnedIcon>,
    inner: RefCell<AssetCacheInner>,
}

impl BrandAssets {
    pub fn new(waker: Waker) -> Self {
        let home_icon = OwnedIcon::from_restricted_svg("catboy-home", CATBOY_HOME_SVG).ok();
        Self {
            home_icon,
            inner: RefCell::new(AssetCacheInner {
                cache: std::rc::Rc::new(ImageCache::new(waker)),
                catboy_light: None,
                catboy_dark: None,
                landscapes: [const { None }; COUNT],
                previews: [const { None }; COUNT],
                cached_scale_bits: 0,
            }),
        }
    }

    pub fn rebind_waker(&mut self, waker: Waker) {
        let mut inner = self.inner.borrow_mut();
        inner.cache = std::rc::Rc::new(ImageCache::new(waker));
        inner.catboy_light = None;
        inner.catboy_dark = None;
        inner.landscapes.fill(None);
        inner.previews.fill(None);
        inner.cached_scale_bits = 0;
    }

    pub fn media_cache(&self)->std::rc::Rc<ImageCache>{self.inner.borrow().cache.clone()}

    pub fn load_media(&self,bytes:std::sync::Arc<[u8]>)->Image{self.inner.borrow().cache.load(bytes)}

    pub fn home_icon(&self) -> Option<&OwnedIcon> {
        self.home_icon.as_ref()
    }

    pub fn catboy_image(&self, dark: bool, scale: f32) -> Image {
        let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
        let bits = scale.to_bits();
        let mut inner = self.inner.borrow_mut();
        if inner.cached_scale_bits != bits {
            inner.catboy_light = None;
            inner.catboy_dark = None;
            inner.cached_scale_bits = bits;
        }
        let existing = if dark {
            inner.catboy_dark.clone()
        } else {
            inner.catboy_light.clone()
        };
        if let Some(img) = existing {
            return img;
        }
        let bytes = if dark { CATBOY_DARK_SVG } else { CATBOY_LIGHT_SVG };
        let img = inner.cache.svg(bytes, 540.0, scale);
        if dark {
            inner.catboy_dark = Some(img.clone());
        } else {
            inner.catboy_light = Some(img.clone());
        }
        img
    }

    pub fn landscape_image(&self, id: LandscapeId) -> Option<Image> {
        let idx = id.shader_index()?;
        let mut inner = self.inner.borrow_mut();
        if let Some(img) = &inner.landscapes[idx] {
            return Some(img.clone());
        }
        let img = inner.cache.load(id.scene()?.artwork);
        inner.landscapes[idx] = Some(img.clone());
        Some(img)
    }

    pub fn landscape_preview(&self, id: LandscapeId) -> Option<Image> {
        let idx = id.shader_index()?;
        let mut inner = self.inner.borrow_mut();
        if inner.previews[idx].is_none() {
            inner.previews[idx] = Some(inner.cache.load(id.scene()?.preview));
        }
        inner.previews[idx].clone()
    }

    fn material(tok: ShellTokens, frame: SceneFrame, cat: Option<(bool, [f32; 2])>, focused: bool, tray: bool) -> ShaderUniforms {
        let m = frame.motion;
        let [warm, tint, cool] = tok.landscape.welcome_prism(tok.dark);
        let stock = tok.landscape.scene().map(|s| rgb(s.palette[0])).unwrap_or_else(|| rgb(if tok.dark { 0x1b1d20 } else { 0xf6eee2 }));
        let strength = if tok.landscape == LandscapeId::None { 0.0 } else { 0.85 };
        let flag = |b| if b { 1.0 } else { 0.0 };
        let mut u = ShaderUniforms::new()
            .vec4([warm[0], warm[1], warm[2], flag(tok.dark)])
            .vec4([tint[0], tint[1], tint[2], strength])
            .vec4([cool[0], cool[1], cool[2], 1.0])
            .live_f32(&m.time);
        u = if let Some((hovered, uv)) = cat {
            u.vec2(uv).f32(flag(hovered))
        } else {
            u.live_vec2(&m.mouse).live_f32(&m.hover)
        };
        u.f32(tok.landscape.shader_index().map_or(-1.0, |v| v as f32))
            .live_f32(&m.egg).live_f32(&m.pat).live_f32(&m.flash)
            .vec4([flag(focused), flag(tray), 0.0, 0.0])
            .vec4([stock[0], stock[1], stock[2], 1.0])
    }

    pub(super) fn catboy_shader(tok: ShellTokens, frame: SceneFrame, hovered: bool, uv: [f32; 2]) -> ElementShader {
        ElementShader::new(&*CAT)
            .uniforms(Self::material(tok, frame, Some((hovered, uv)), false, false))
            .clock(frame.running)
    }

    pub(super) fn glass_shader(tok: ShellTokens, frame: SceneFrame, focused: bool, tray: bool) -> ElementShader {
        let [x, y, width, height] = frame.glass_rects[usize::from(tray)];
        let [w, h] = frame.viewport;
        let transform = if width > 0.0 && height > 0.0 {
            [w / width, h / height, -x / width, -y / height]
        } else { [0.0, 0.0, -1.0, -1.0] };
        let [cx, cy, cw, ch] = frame.glass_rects[0];
        let inside = if tray { [cx - x, cy - y, cw, ch] } else { [0.0; 4] };
        ElementShader::new(&*GLASS)
            .uniforms(Self::material(tok, frame, None, focused, tray).vec4(transform).vec4(inside))
    }

    pub(super) fn landscape_shader(&self, tok: &ShellTokens, frame: SceneFrame, image: &Image) -> ElementShader {
        let id = tok.landscape;
        let spec = match id {
            LandscapeId::Toussaint => &*TOUSSAINT,
            LandscapeId::Commonwealth => &*COMMONWEALTH,
            LandscapeId::Wulin => &*WULIN,
            LandscapeId::Unity => &*UNITY,
            _ => &*CLASSICS,
        };
        let m = frame.motion;
        let [x, width, bottom] = frame.reading;
        let paper = rgb(id.scene().expect("landscape has artwork").palette[0]);
        let u = ShaderUniforms::new()
            .f32(id.shader_index().unwrap_or_default() as f32)
            .live_f32(&m.time).live_f32(&m.hover).live_f32(&m.egg)
            .vec4(m.crop.get())
            .live_vec2(&m.mouse).vec2(m.click)
            .live_f32(&m.tap).f32(ASPECT).live_f32(&m.fade).live_f32(&m.pan)
            .vec4([x, width, bottom, if tok.dark { 1.0 } else { 0.0 }])
            .vec4([paper[0], paper[1], paper[2], 1.0])
            .vec4(m.previous.map_or([0.0; 4], |(_, crop)| crop));
        // pixels_fit 是编译等待期间的可见底图。WGSL 纹理槽需要单独绑定。
        let mut shader = ElementShader::new(spec).texture(image.pixels()).uniforms(u).clock(frame.running);
        if frame.running && let Some((old, _)) = m.previous && let Some(previous) = self.landscape_image(old) {
            shader = shader.texture(previous.pixels());
        }
        shader
    }
}
