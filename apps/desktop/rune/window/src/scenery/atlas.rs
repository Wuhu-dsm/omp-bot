//! 两张同布局图集只解码当前一张。图块、命中和遮挡共用变换。
use super::Camera;
use rune::{BlendMode, Color, El, ImageCache, Pixels, Shape, el};
use std::sync::Arc;

#[derive(PartialEq, Clone, Copy, Debug)]
pub(super) enum Target {
    Palm,
    Grove,
    Window(usize),
    Sea,
    Crane(usize),
    Air,
    Gull(usize),
    Bridge,
    Rain,
    Cloud(usize),
    Route(bool),
    Car(usize),
    Mast,
    Street,
    House,
    Shore,
    Other,
}

#[derive(Clone, Copy, Debug)]
pub(super) enum Tile {
    Palm,
    Grove,
    Hotel,
    Sky,
    Coast,
    Road,
    Apartments,
    Wet,
    Cloud,
    Shadow,
    Mast,
    Air,
    Crane,
    Tug,
    Stern,
    Gull,
    West,
    East,
    Keeper,
    Storm,
    Car(usize, bool),
    Pane(usize),
}
const FRAMES: [[u32; 4]; 21] = [
    [2, 2, 852, 1024],
    [858, 2, 378, 883],
    [1240, 2, 740, 831],
    [1984, 2, 1240, 800],
    [2, 1030, 2912, 316],
    [2, 1350, 1978, 214],
    [1984, 1350, 514, 478],
    [1984, 806, 822, 143],
    [1240, 837, 512, 126],
    [2, 1569, 496, 120],
    [2918, 1030, 162, 289],
    [2918, 1350, 170, 68],
    [3086, 1030, 60, 130],
    [1089, 1569, 118, 78],
    [1211, 1569, 67, 77],
    [1282, 1569, 43, 28],
    [1329, 1569, 63, 36],
    [1398, 1569, 61, 36],
    [1514, 1569, 62, 98],
    [505, 1569, 375, 130],
    [886, 1569, 196, 128],
];
impl Tile {
    fn index(self) -> usize {
        use Tile::*;
        match self {
            Palm => 0,
            Grove => 1,
            Hotel => 2,
            Sky => 3,
            Coast => 4,
            Road => 5,
            Apartments => 6,
            Wet => 7,
            Cloud => 8,
            Shadow => 9,
            Mast => 10,
            Air => 11,
            Crane => 12,
            Tug => 13,
            Stern => 14,
            Gull => 15,
            West => 16,
            East => 17,
            Keeper => 18,
            Storm => 19,
            Car(i, turn) => 20 + i * 2 + turn as usize,
            Pane(i) => 34 + i,
        }
    }
    fn frame(self) -> [u32; 4] {
        match self {
            Self::Pane(i) => [2 + 90 * i as u32, 1702, 88, 128],
            Self::Car(_, turn) => FRAMES[19 + turn as usize],
            Self::Storm => FRAMES[8],
            other => FRAMES[other.index()],
        }
    }
    pub fn at(self, x: f32, y: f32) -> Sprite {
        let [_, _, w, h] = self.frame();
        Sprite {
            tile: self,
            x,
            y,
            w: w as f32,
            h: h as f32,
            ax: 0.,
            ay: 0.,
            angle: 0.,
            sway: 0.,
            alpha: 1.,
        }
    }
}

pub(super) struct Atlas {
    tiles: Vec<Pixels>,
    mask: Vec<u8>,
    stride: usize,
    glow: Pixels,
}

fn decode(bytes: &'static [u8]) -> (u32, u32, Vec<u8>) {
    let source = ImageCache::new(Arc::new(|| {})).load(bytes);
    source.wait().expect("Vice 图集解码");
    source.to_rgba().expect("Vice RGBA")
}

fn crop(rgba: &[u8], stride: u32, [x, y, w, h]: [u32; 4], tint: u32) -> Vec<u8> {
    let mut frame = Vec::with_capacity((w * h * 4) as usize);
    for row in y..y + h {
        let start = ((row * stride + x) * 4) as usize;
        frame.extend_from_slice(&rgba[start..start + w as usize * 4]);
    }
    if tint != 0xffffff {
        let [_, r, g, b] = tint.to_be_bytes();
        for px in frame.as_chunks_mut::<4>().0 {
            for (p, c) in px.iter_mut().zip([r, g, b]) {
                *p = ((u16::from(*p) * u16::from(c) + 127) / 255) as u8;
            }
        }
    }
    frame
}

type Reload = (Pixels, [u32; 4], u32);

// Rune 在上传后释放 CPU 副本。重置设备等情况会在 UI 线程索取图块，
// 同批请求共用一次后台解码。最后一个图块释放时，发送端也一并释放。
fn reloader(bytes: &'static [u8]) -> std::sync::mpsc::Sender<Reload> {
    let (tx, rx) = std::sync::mpsc::channel::<Reload>();
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let (stride, _, rgba) = decode(bytes);
            for (pixels, rect, tint) in std::iter::once(first).chain(rx.try_iter()) {
                pixels.set_gpu_only(rect[2], rect[3], crop(&rgba, stride, rect, tint));
            }
        }
    });
    tx
}

impl Atlas {
    pub fn load(dark: bool) -> Self {
        let bytes: &[u8] = if dark {
            include_bytes!("dark.webp")
        } else {
            include_bytes!("light.webp")
        };
        let (stride, height, rgba) = decode(bytes);
        let size = (stride * height / 4) as usize;
        let mut mask = vec![0; size.div_ceil(8)];
        let mut bit = 0;
        let width = stride as usize * 4;
        for rows in rgba.chunks_exact(2 * width) {
            for x in (0..width).step_by(8) {
                let sum = [3, 7, width + 3, width + 7]
                    .iter()
                    .map(|i| u16::from(rows[x + i]))
                    .sum::<u16>();
                if (sum + 2) / 4 > 54 {
                    mask[bit / 8] |= 1 << (bit % 8);
                }
                bit += 1;
            }
        }
        let reload = reloader(bytes);
        let mut tiles = Vec::with_capacity(52);
        let mut add = |rect: [u32; 4], tint: u32| {
            let pixels =
                Pixels::from_rgba_gpu_only(rect[2], rect[3], crop(&rgba, stride, rect, tint));
            let tx = reload.clone();
            pixels.on_reload(move |tile| {
                let _ = tx.send((tile.clone(), rect, tint));
            });
            tiles.push(pixels);
        };
        for (i, rect) in FRAMES[..19].iter().enumerate() {
            add(
                *rect,
                if i != 15 {
                    0xffffff
                } else if dark {
                    0xc3c9ec
                } else {
                    0x58626d
                },
            );
        }
        add(Tile::Storm.frame(), 0x6c738c);
        for tint in [
            0xffffff, 0xffad89, 0xffdf89, 0xd9f5ff, 0xafd3dd, 0xd2e0ff, 0xffbf75,
        ] {
            add(FRAMES[19], tint);
            add(FRAMES[20], tint);
        }
        for i in 0..18 {
            add(Tile::Pane(i).frame(), 0xffffff);
        }
        let mut glow = Vec::with_capacity(128 * 128 * 4);
        for y in -64..64 {
            for x in -64..64 {
                let r = (x as f32 + 0.5).hypot(y as f32 + 0.5) / 64.;
                let a = if r < 0.24 {
                    1. - r * 0.38 / 0.24
                } else if r < 0.56 {
                    0.62 - (r - 0.24) * 0.46 / 0.32
                } else {
                    0.16 * (1. - r) / 0.44
                };
                glow.extend_from_slice(&[255, 255, 255, (a * 255.) as u8]);
            }
        }
        Self {
            tiles,
            mask,
            stride: stride as usize / 2,
            glow: Pixels::from_rgba(128, 128, glow),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Sprite {
    tile: Tile,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    ax: f32,
    ay: f32,
    angle: f32,
    sway: f32,
    alpha: f32,
}
impl Sprite {
    pub fn anchor(mut self, x: f32, y: f32) -> Self {
        self.ax = x;
        self.ay = y;
        self
    }
    pub fn scale(mut self, xy: f32) -> Self {
        self.w *= xy;
        self.h *= xy;
        self
    }
    pub fn size(mut self, w: f32, h: f32) -> Self {
        self.w = w;
        self.h = h;
        self
    }
    pub fn rotate(mut self, a: f32) -> Self {
        self.angle = a;
        self
    }
    pub fn skew(mut self, a: f32) -> Self {
        self.sway = a;
        self
    }
    pub fn alpha(mut self, a: f32) -> Self {
        self.alpha = a;
        self
    }
}

pub(super) struct Hit(Sprite, Target);
impl Hit {
    pub fn pick(&self, [x, y]: [f32; 2], atlas: &Atlas) -> Option<Target> {
        let Self(s, target) = *self;
        let [left, top, w, h] = s.tile.frame();
        let (sin, cos) = s.angle.sin_cos();
        let (dx, dy) = (x - s.x, y - s.y);
        let v = dy * cos - dx * sin;
        let u = (dx * cos + dy * sin - v * s.sway.tan()) / s.w + s.ax;
        let v = v / s.h + s.ay;
        if !(0.0..1.).contains(&u) || !(0.0..1.).contains(&v) {
            return None;
        }
        let col = (left + (u * w as f32) as u32) as usize / 2;
        let row = (top + (v * h as f32) as u32) as usize / 2;
        let bit = row * atlas.stride + col;
        if atlas.mask[bit / 8] & (1 << (bit % 8)) == 0 {
            return None;
        }
        if target != Target::Shore {
            return Some(target);
        }
        Some(if y < 803. || x > 1410. {
            Target::Other
        } else if (380.0..1390.).contains(&x)
            && ((y - (854. + (x - 910.).abs() * 0.025)).abs() <= 12.
                || (x - 815.).abs() < 7. && y > 805. && y < 855.
                || y < 894.
                    && [408., 495., 640., 787., 1122., 1230.]
                        .iter()
                        .any(|p| (x - p).abs() < 12.))
        {
            Target::Bridge
        } else if x < 1320. - (y - 894.).max(0.) * 3. {
            Target::Sea
        } else {
            Target::Other
        })
    }
}

pub(super) struct Stage<'a> {
    pub view: Camera,
    pub art: &'a Atlas,
    pub hits: &'a mut Vec<Hit>,
    pub layers: Vec<El>,
}
impl Stage<'_> {
    pub fn add(&mut self, s: Sprite, target: Option<Target>) {
        let k = self.view.scale;
        let [cx, cy] = self.view.screen(s.x, s.y);
        let w = s.w.abs() * k;
        let h = s.h * k;
        let x = cx - s.ax * w;
        let y = cy - s.ay * h;
        let pad = s.sway.abs() * h + s.angle.abs() * (w + h);
        if x + w + pad < 0.
            || x - pad > self.view.width
            || y + h + pad < 0.
            || y - pad > self.view.height
        {
            return;
        }
        if let Some(t) = target {
            self.hits.push(Hit(s, t));
        }
        if s.alpha <= 0. {
            return;
        }
        let mut sprite = el()
            .absolute(x, y)
            .size(w, h)
            .pixels(&self.art.tiles[s.tile.index()])
            .origin(s.ax, s.ay)
            .opacity(s.alpha);
        if s.sway != 0. {
            sprite = sprite.skew_xy(s.sway, 0.);
        }
        if s.angle != 0. {
            sprite = sprite.rotate(s.angle);
        }
        if s.w < 0. {
            sprite = sprite.scale_xy(-1., 1.);
        }
        self.layers.push(sprite);
    }
    pub fn glow(&mut self, [x, y, w, h]: [f32; 4], rgb: u32, a: f32) {
        if a < 0.001 {
            return;
        }
        let k = self.view.scale;
        let [x, y] = self.view.screen(x - w * 0.5, y - h * 0.5);
        if x + w * k < 0. || x > self.view.width {
            return;
        }
        let glow = el()
            .absolute(x, y)
            .size(w * k, h * k)
            .pixels(&self.art.glow)
            .pixels_tint(Color::srgb(rgb).alpha(a));
        self.layers.push(if rgb == 0x090811 {
            glow
        } else {
            glow.blend_mode(BlendMode::PlusLighter)
        });
    }
    pub fn draw(&mut self, shape: Shape) {
        self.layers.push(
            el().absolute(0., 0.)
                .size(self.view.width, self.view.height)
                .shape(shape),
        );
    }
}
