use std::cell::RefCell;

use rune::image::{Image, ImageCache};
use rune::{ElementShader, OwnedIcon, ShaderSpec, ShaderUniforms, Waker};

use super::tokens::LandscapeId;

pub const CATBOY_LIGHT_SVG: &[u8] = include_bytes!("../../assets/catboy-light.svg");
pub const CATBOY_DARK_SVG: &[u8] = include_bytes!("../../assets/catboy-dark.svg");
pub const CATBOY_HOME_SVG: &str = include_str!("../../assets/catboy-home.svg");
pub const APP_ICON_PNG: &[u8] = include_bytes!("../../assets/catboy-app.png");
pub const TRAY_ICON_PNG: &[u8] = include_bytes!("../../assets/catboy-tray-48.png");
pub const CATBOY_WGSL: &str = include_str!("../../assets/catboy.wgsl");
pub const LANDSCAPE_WGSL: &str = include_str!("../../assets/landscape.wgsl");
pub const SCRIM_WGSL: &str = include_str!("../../assets/scrim.wgsl");
pub const GEIST_TTF: &[u8] = include_bytes!("../../assets/Geist.ttf");
pub const IOSKELEY_MONO_TTF: &[u8] = include_bytes!("../../assets/IoskeleyMono.ttf");
pub const APP_FONTS: &[&[u8]] = &[GEIST_TTF, IOSKELEY_MONO_TTF];
pub const APP_FAMILIES: (&str, &str) = (
    "Geist, Segoe UI Variable Text, Microsoft YaHei UI, sans-serif",
    "Ioskeley Mono, Consolas, monospace",
);

const SCENE_NEON_WEBP: &[u8] = include_bytes!("../../assets/neon.webp");
const SCENE_LUNAR_WEBP: &[u8] = include_bytes!("../../assets/lunar.webp");
const SCENE_ROOFTOPS_WEBP: &[u8] = include_bytes!("../../assets/rooftops.webp");
const SCENE_FARM_WEBP: &[u8] = include_bytes!("../../assets/farm.webp");
const SCENE_WILD_WEBP: &[u8] = include_bytes!("../../assets/wild.webp");
const SCENE_MUSHROOM_WEBP: &[u8] = include_bytes!("../../assets/mushroom.webp");
const SCENE_FRONTIER_WEBP: &[u8] = include_bytes!("../../assets/frontier.webp");

struct AssetCacheInner {
    cache: ImageCache,
    catboy_light: Option<Image>,
    catboy_dark: Option<Image>,
    landscapes: [Option<Image>; 7],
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
                cache: ImageCache::new(waker),
                catboy_light: None,
                catboy_dark: None,
                landscapes: std::array::from_fn(|_| None),
                cached_scale_bits: 0,
            }),
        }
    }

    pub fn rebind_waker(&mut self, waker: Waker) {
        let mut inner = self.inner.borrow_mut();
        inner.cache = ImageCache::new(waker);
        inner.catboy_light = None;
        inner.catboy_dark = None;
        inner.landscapes = std::array::from_fn(|_| None);
        inner.cached_scale_bits = 0;
    }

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
        let bytes = match id {
            LandscapeId::Neon => SCENE_NEON_WEBP,
            LandscapeId::Lunar => SCENE_LUNAR_WEBP,
            LandscapeId::Rooftops => SCENE_ROOFTOPS_WEBP,
            LandscapeId::Farm => SCENE_FARM_WEBP,
            LandscapeId::Wild => SCENE_WILD_WEBP,
            LandscapeId::Mushroom => SCENE_MUSHROOM_WEBP,
            LandscapeId::Frontier => SCENE_FRONTIER_WEBP,
            LandscapeId::None => return None,
        };
        let img = inner.cache.load(bytes);
        inner.landscapes[idx] = Some(img.clone());
        Some(img)
    }

    pub fn catboy_shader(
        dark: bool,
        landscape: LandscapeId,
        hovered: bool,
        pointer_uv: [f32; 2],
        animate: bool,
        time_secs: f32,
    ) -> ElementShader {
        let prism = landscape.welcome_prism(dark);
        let backdrop_strength = if landscape == LandscapeId::None { 0.0 } else { 0.85 };
        let dark_flag = if dark { 1.0 } else { 0.0 };
        let hover_weight = if hovered { 1.0 } else { 0.0 };
        let uv_x = pointer_uv[0].clamp(0.0, 1.0);
        let uv_y = pointer_uv[1].clamp(0.0, 1.0);
        let uniforms = ShaderUniforms::new()
            .vec4([prism[0][0], prism[0][1], prism[0][2], dark_flag])
            .vec4([prism[1][0], prism[1][1], prism[1][2], backdrop_strength])
            .vec4([prism[2][0], prism[2][1], prism[2][2], 1.0])
            .vec4([time_secs, uv_x, uv_y, hover_weight]);
        ElementShader::new(&ShaderSpec::new(CATBOY_WGSL))
            .uniforms(uniforms)
            .clock(animate)
    }

    pub fn landscape_shader(id: LandscapeId, animate: bool, time_secs: f32) -> Option<ElementShader> {
        let idx = id.shader_index()? as f32;
        let resting = if animate { 0.0 } else { 1.0 };
        let uniforms = ShaderUniforms::new()
            .vec4([idx, resting, 0.0, 0.0])
            .vec4([1.0, 1.0, 0.0, 0.0])
            .vec4([time_secs, 0.5, 0.5, 0.0])
            .vec4([0.0, 0.0, 0.0, 0.0]);
        Some(
            ElementShader::new(&ShaderSpec::new(LANDSCAPE_WGSL))
                .uniforms(uniforms)
                .clock(animate),
        )
    }

    pub fn scrim_shader(dark: bool) -> ElementShader {
        let curve = if dark {
            [0.72, 0.42, 0.10, 0.78]
        } else {
            [0.82, 0.56, 0.06, 0.72]
        };
        let uniforms = ShaderUniforms::new().vec4(curve);
        ElementShader::new(&ShaderSpec::new(SCRIM_WGSL)).uniforms(uniforms)
    }
}
