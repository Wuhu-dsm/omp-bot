//! 欢迎页 540×264 虚拟画布。固定玻璃、光池和粒子初值只计算一次，扫光和倒影随帧更新。
use super::Rng;
use rune::Pixels;
use std::f32::consts::TAU;

const W: usize = 540;
const H: usize = 264;
// 合成只写中间 368 列。倒影在有效区间的波幅不超过 0.6 + 4.2 像素。
const MARGIN: usize = 86;
const PAD: usize = MARGIN - 5;
const STRIDE: usize = W - 2 * PAD;
const FACE: usize = 150;
const FACE_WIDTH: usize = W - 2 * FACE;
const FACE_HEIGHT: usize = 205;
const WATER: usize = 132;

fn at(x: usize, y: usize) -> usize {
    y * STRIDE + x - PAD
}

const EDGE: f32 = 166.;
const OX: f32 = 187.;
const OY: f32 = 16.;
const FLOOR: f32 = OY + EDGE * 0.905;
const VIOLET: u32 = 0x9362f4;
const PINK: u32 = 0xf84fcc;
const BLUE: u32 = 0x00dbe4;
const TEAL: u32 = 0x00ccda;

#[derive(Default, Copy, Clone)]
struct Ink {
    r: f32,
    g: f32,
    b: f32,
    a: f32,
}
impl Ink {
    fn rgb(c: u32, a: f32) -> Self {
        let [_, r, g, b] = c.to_be_bytes();
        Self {
            r: r as f32,
            g: g as f32,
            b: b as f32,
            a,
        }
    }
    fn mix(self, c: Self, t: f32) -> Self {
        let t = t.clamp(0., 1.);
        let mix = |a: f32, b: f32| a + (b - a) * t;
        Self {
            r: mix(self.r, c.r),
            g: mix(self.g, c.g),
            b: mix(self.b, c.b),
            a: mix(self.a, c.a),
        }
    }
    fn over(self, below: Self) -> Self {
        if self.a >= 1. {
            return self;
        }
        if self.a <= 0. {
            return below;
        }
        let a = self.a + below.a * (1. - self.a);
        Self {
            a,
            ..below.mix(self, self.a / a)
        }
    }
    fn opacity(self, x: f32) -> Self {
        Self {
            a: self.a * x,
            ..self
        }
    }
    fn lighter(self, below: Self) -> Self {
        let a = (self.a + below.a).min(1.);
        if a == 0. {
            return self;
        }
        let plus = |x: f32, y: f32| (x * self.a + y * below.a) / a;
        Self {
            r: plus(self.r, below.r),
            g: plus(self.g, below.g),
            b: plus(self.b, below.b),
            a,
        }
    }
    fn write(self, p: &mut [u8]) {
        p.copy_from_slice(&[
            self.r as u8,
            self.g as u8,
            self.b as u8,
            (self.a * 255.) as u8,
        ]);
    }
}

fn ramp(t: f32, stops: &[(f32, u32, f32)]) -> Ink {
    let mut prev = stops[0];
    for &next in &stops[1..] {
        if t <= next.0 {
            return Ink::rgb(prev.1, prev.2)
                .mix(Ink::rgb(next.1, next.2), (t - prev.0) / (next.0 - prev.0));
        }
        prev = next;
    }
    Ink::rgb(prev.1, prev.2)
}

fn prism(t: f32, dark: bool) -> Ink {
    ramp(
        t,
        &[
            (0., PINK, 1.),
            (0.5, VIOLET, 1.),
            (1., if dark { BLUE } else { TEAL }, 1.),
        ],
    )
}

/// 梁和两腿的并集。实体左腿在 0.58 收尾，粒子轨迹延伸至 0.80。
fn inside(x: f32, y: f32, leg: f32, pad: f32) -> bool {
    let x = x - (0.5 - y) * 0.08;
    let in_range = |x: f32, l: f32, r: f32| x >= l - pad && x <= r + pad;
    (in_range(x, 0.1, 0.9) && in_range(y, 0.1, 0.255))
        || (in_range(x, 0.58, 0.745) && in_range(y, 0.15, 0.88))
        || (in_range(x, 0.255, 0.42) && in_range(y, 0.15, leg))
}

struct Glass {
    idx: usize,
    shine: f32,
    rim: Ink,
}
fn glass(x: f32, y: f32, dark: bool) -> (Ink, Option<Glass>) {
    let u = (x - OX) / EDGE;
    let v = (y - OY) / EDGE;
    let t = (u + v) * 0.5;
    let l = ((u - 0.34).hypot(v - 0.38) * EDGE - 6.) / 80.;
    let r = ((u - 0.72).hypot(v - 0.62) * EDGE - 6.) / 76.;
    let mut ink = if dark {
        ramp(l, &[(0., PINK, 0.34), (0.5, VIOLET, 0.14), (1., 0, 0.)])
    } else {
        ramp(
            l,
            &[
                (0., 0x7c3aed, 0.22),
                (0.55, 0x4f46e5, 0.08),
                (1., 0xffffff, 0.),
            ],
        )
    };
    ink = if dark {
        ramp(r, &[(0., BLUE, 0.32), (1., 0, 0.)])
    } else {
        ramp(r, &[(0., 0x0284c7, 0.20), (1., 0xffffff, 0.)])
    }
    .over(ink);
    if !inside(u, v, 0.58, 1.18 / EDGE) {
        return (ink, None);
    }
    let mut rim = 0.;
    let mut cover = 0.;
    for dx in [-0.25, 0.25] {
        for dy in [-0.25, 0.25] {
            let hit = |pad: f32| inside(u + dx / EDGE, v + dy / EDGE, 0.58, pad / EDGE);
            if hit(0.) {
                cover += 0.25;
            }
            if hit(0.675) && !hit(-0.675) {
                rim += 0.25;
            }
        }
    }
    let cyan = if dark {
        (1., BLUE, 0.95)
    } else {
        (1., TEAL, 0.94)
    };
    ink = ramp(t, &[(0., PINK, 0.92), (0.48, VIOLET, 0.90), cyan])
        .opacity(cover)
        .over(ink);
    let scan = (y - OY) % 3.5;
    if scan <= 1. {
        ink = if dark {
            Ink::rgb(0x05050a, 0.16)
        } else {
            Ink::rgb(0xffffff, 0.14)
        }
        .opacity(cover)
        .over(ink);
    }
    let rim = if dark {
        ramp(
            t,
            &[
                (0., 0xffc4f4, 0.92),
                (0.5, 0xffffff, 0.65),
                (1., 0xaafcff, 0.96),
            ],
        )
    } else {
        ramp(
            t,
            &[
                (0., 0xffffff, 0.85),
                (0.5, 0xc7d2fe, 0.72),
                (1., 0xbae6fd, 0.95),
            ],
        )
    }
    .opacity(rim);
    let shine = ((x - OX + 42.) * 84. + (y - OY) * EDGE) / (84. * 84. + EDGE * EDGE);
    let idx = at(x as usize, y as usize);
    (ink, Some(Glass { idx, shine, rim }))
}

fn pool(x: f32, y: f32, dark: bool) -> Ink {
    let t = ((x - 270.).hypot((y - FLOOR - 4.) / 0.22) - 6.) / 149.;
    let g = if dark {
        ramp(
            t,
            &[
                (0., VIOLET, 0.44),
                (0.45, BLUE, 0.22),
                (0.75, PINK, 0.12),
                (1., 0, 0.),
            ],
        )
    } else {
        ramp(
            t,
            &[
                (0., VIOLET, 0.22),
                (0.45, PINK, 0.13),
                (0.75, TEAL, 0.10),
                (1., 0xffffff, 0.),
            ],
        )
    };
    if (y - FLOOR).abs() > 1. {
        return g;
    }
    let t = (x / W as f32 - 0.16) / 0.68;
    let line = if dark {
        ramp(
            t,
            &[
                (0., PINK, 0.),
                (0.28, PINK, 0.38),
                (0.5, BLUE, 0.72),
                (0.72, VIOLET, 0.38),
                (1., BLUE, 0.),
            ],
        )
    } else {
        ramp(
            t,
            &[
                (0., 0x4f46e5, 0.),
                (0.28, 0x4f46e5, 0.24),
                (0.5, 0x0284c7, 0.48),
                (0.72, 0x7c3aed, 0.24),
                (1., 0x0284c7, 0.),
            ],
        )
    };
    line.opacity(1. - (y - FLOOR).abs()).over(g)
}

enum Kind {
    Solid,
    Half,
    Dust,
    Loose,
}
struct Grain {
    home: [f32; 2],
    pos: [f32; 2],
    velocity: [f32; 2],
    size: f32,
    phase: f32,
    speed: f32,
    diag: f32,
    ink: Ink,
    kind: Kind,
}

fn particles(dark: bool) -> Vec<Grain> {
    let mut rng = Rng(19608881);
    let mut grains = Vec::with_capacity(1770);
    for _ in 0..32000 {
        if grains.len() == 1450 {
            break;
        }
        let x = 0.08 + rng.next() * 0.84;
        let y = 0.08 + rng.next() * 0.82;
        let hit = |u, v| inside(u, v, 0.80, 0.);
        if !hit(x, y) {
            continue;
        }
        let edge =
            !hit(x + 0.015, y) || !hit(x - 0.015, y) || !hit(x, y + 0.015) || !hit(x, y - 0.015);
        let half = y > 0.56 && x - (0.5 - y) * 0.08 < 0.42;
        let fade = 1. - (y - 0.56) / 0.24;
        if half && rng.next() > fade * 0.95 || !half && !edge && rng.next() > 0.34 {
            continue;
        }
        let home = [OX + x * EDGE, OY + y * EDGE];
        let size = if edge {
            1.15 + rng.next() * 1.1
        } else if half {
            1.45 + rng.next() * 1.15
        } else {
            0.85 + rng.next() * 0.95
        };
        let alpha = if half {
            0.45 + fade * 0.55
        } else if edge {
            0.92
        } else {
            0.52
        };
        let diag = (x + y) / 2.;
        grains.push(Grain {
            home,
            pos: home,
            velocity: [0.; 2],
            size,
            phase: rng.next() * TAU,
            speed: 0.5 + rng.next() * 1.1,
            diag,
            ink: prism(diag, dark).opacity(alpha),
            kind: if half { Kind::Half } else { Kind::Solid },
        });
    }
    for i in 0..320 {
        let dust = i < 190;
        let x = if dust {
            0.22 + rng.next() * 0.24
        } else {
            0.06 + rng.next() * 0.88
        };
        let y = if dust {
            0.55 + rng.next() * 0.36
        } else {
            0.08 + rng.next() * 0.84
        };
        let home = [
            OX + x * EDGE + (rng.next() - 0.5) * 14.,
            OY + y * EDGE + (rng.next() - 0.5) * 14.,
        ];
        let diag = (x + y) / 2.;
        grains.push(Grain {
            home,
            pos: home,
            velocity: [0.; 2],
            size: 0.75 + rng.next() * 1.25,
            phase: rng.next() * TAU,
            speed: 0.6 + rng.next() * 1.3,
            diag,
            ink: prism(diag, dark).opacity(if dust { 0.68 } else { 0.44 }),
            kind: if dust { Kind::Dust } else { Kind::Loose },
        });
    }
    grains
}

impl Grain {
    fn tick(&mut self, t: f32, mouse: Option<[f32; 2]>) {
        let p = self.phase;
        let d = t * self.speed;
        let drift = match self.kind {
            Kind::Solid => [(t * 1.1 + p).sin() * 0.55, 0.],
            Kind::Half => [(t * 1.4 + p).sin() * 1.8, (t * 1.6 + p).cos() * 1.4],
            Kind::Dust => [(d + p).sin() * 6.5, (d * 14. + p * 9.) % 28. - 6.],
            Kind::Loose => [(d + p).sin() * 10.5, (d + p).cos() * 8.],
        };
        if let Some([x, y]) = mouse {
            let dx = self.pos[0] - x;
            let dy = self.pos[1] - (y - (t * 1.45).sin() * 2.4);
            let d2 = dx * dx + dy * dy;
            if d2 > 0.1 && d2 < 3600. {
                let d = d2.sqrt();
                let f = (1. - d / 60.) * 2.4 / d;
                self.velocity[0] += dx * f;
                self.velocity[1] += dy * f;
            }
        }
        for (i, offset) in drift.iter().enumerate() {
            self.velocity[i] =
                (self.velocity[i] + (self.home[i] + offset - self.pos[i]) * 0.14) * 0.78;
            self.pos[i] += self.velocity[i];
        }
    }
    fn draw(&self, pixels: &mut [Ink], dark: bool, t: f32, blade: f32) {
        let hit = (1. - (self.diag - blade).abs() / 0.18).max(0.);
        let twinkle = 0.62 + 0.38 * (t * 2.6 * self.speed + self.phase).sin();
        let ink = self
            .ink
            .mix(Ink::rgb(0xffffff, self.ink.a), hit * 0.75)
            .opacity(twinkle);
        let r = self.size * (1. + hit * 0.45) * 0.5;
        let [x, y] = self.pos;
        let overlap = |v: f32| (v + 0.5 + r).min(0.5 + r - v).min(1.).min(2. * r).max(0.);
        for j in (y - r) as usize..((y + r).ceil() as usize).min(H) {
            let dy = overlap(j as f32 + 0.5 - y);
            for i in ((x - r) as usize).max(PAD)..((x + r).ceil() as usize).min(W - PAD) {
                let c = ink.opacity(dy * overlap(i as f32 + 0.5 - x));
                let px = &mut pixels[at(i, j)];
                *px = if dark { c.lighter(*px) } else { c.over(*px) };
            }
        }
    }
}

pub(super) struct Sculpture {
    pub mouse: Option<[f32; 2]>,
    dark: bool,
    time: f32,
    grains: Vec<Grain>,
    glass: Vec<Glass>,
    base: Vec<Ink>,
    surface: Vec<Ink>,
    floor: Vec<Ink>,
    floor_u8: Vec<u8>,
    frame: Vec<u8>,
    image: Pixels,
    drawn: Option<(f32, bool)>,
}
impl Sculpture {
    pub fn new(dark: bool) -> Self {
        let mut base = Vec::with_capacity(FACE_WIDTH * FACE_HEIGHT);
        let mut floor = Vec::with_capacity((W - 2 * MARGIN) * (H - WATER));
        let mut material = Vec::new();
        for y in 0..FACE_HEIGHT {
            for x in FACE..W - FACE {
                let (ink, body) = glass(x as f32 + 0.5, y as f32 + 0.5, dark);
                base.push(ink);
                if let Some(body) = body {
                    material.push(body);
                }
            }
        }
        let mut floor_u8 = vec![0u8; (W - 2 * MARGIN) * (H - WATER) * 4];
        for y in WATER..H {
            for x in MARGIN..W - MARGIN {
                let ink = pool(x as f32 + 0.5, y as f32 + 0.5, dark);
                let i = (y - WATER) * (W - 2 * MARGIN) + x - MARGIN;
                ink.write(&mut floor_u8[4 * i..4 * i + 4]);
                floor.push(ink);
            }
        }
        Self {
            mouse: None,
            dark,
            time: 0.,
            grains: particles(dark),
            glass: material,
            surface: vec![Ink::default(); STRIDE * H],
            base,
            floor,
            floor_u8,
            frame: Vec::new(),
            image: Pixels::new(),
            drawn: None,
        }
    }
    #[cfg(test)]
    pub fn signature(&self) -> (u64, u64) {
        self.image.signature()
    }
    pub fn advance(&mut self, dt: f32) {
        let frames = ((dt * 60.).round() as usize).clamp(1, 4);
        for _ in 0..frames {
            self.time += dt / frames as f32;
            for grain in &mut self.grains {
                grain.tick(self.time, self.mouse);
            }
        }
    }
    pub fn render(&mut self, reduced: bool) -> Pixels {
        if self.drawn == Some((self.time, reduced)) {
            return self.image.clone();
        }
        self.drawn = Some((self.time, reduced));
        let t = self.time;
        let blade = (t * 0.34) % 1.8 - 0.35;
        for y in 0..H {
            if y < FACE_HEIGHT {
                self.surface[at(PAD, y)..at(FACE, y)].fill(Ink::default());
                let src = &self.base[y * FACE_WIDTH..(y + 1) * FACE_WIDTH];
                self.surface[at(FACE, y)..at(W - FACE, y)].copy_from_slice(src);
                self.surface[at(W - FACE, y)..at(W - PAD, y)].fill(Ink::default());
            } else {
                self.surface[at(PAD, y)..at(W - PAD, y)].fill(Ink::default());
            }
        }
        let offset = (blade - 0.1) * EDGE * 1.45 * 84. / (84. * 84. + EDGE * EDGE);
        let peak = if self.dark { 0.78 } else { 0.88 };
        for g in &self.glass {
            let c = g.shine - offset;
            let a = if c < 0.45 {
                0.18 * c / 0.45
            } else if c < 0.50 {
                0.18 + (peak - 0.18) * (c - 0.45) / 0.05
            } else if c < 0.56 {
                peak + (0.16 - peak) * (c - 0.50) / 0.06
            } else {
                0.16 * (1. - c) / 0.44
            };
            let px = &mut self.surface[g.idx];
            if a > 0. {
                *px = Ink::rgb(0xffffff, a).over(*px);
            }
            if g.rim.a > 0. {
                *px = g.rim.over(*px);
            }
        }
        for grain in &self.grains {
            grain.draw(&mut self.surface, self.dark, t, blade);
        }
        self.composite();
        self.image.clone()
    }

    fn composite(&mut self) {
        const INNER: usize = W - 2 * MARGIN;
        self.frame.resize(W * H * 4, 0);
        let drift = (self.time * 1.45).sin() * 2.4;
        let refl_scale = if self.dark { 0.46 } else { 0.34 };
        for y in 0..H {
            let dy = y as f32 - FLOOR;
            let progress = dy / (H as f32 - FLOOR - 6.);
            let reflection = if (0.0..=1.).contains(&progress) {
                (1. - progress).powf(1.85) * refl_scale
            } else {
                0.
            };
            let body = ((y as f32 - drift).round() as usize).min(H - 1);
            let body_row = &self.surface[at(MARGIN, body)..at(MARGIN, body) + INNER];
            let dst_row = &mut self.frame[(y * W + MARGIN) * 4..(y * W + MARGIN + INNER) * 4];
            if y < WATER {
                dst_row.fill(0);
            } else {
                let row = y - WATER;
                dst_row.copy_from_slice(&self.floor_u8[row * INNER * 4..(row + 1) * INNER * 4]);
            }
            let floor_row = (y >= WATER).then(|| {
                let row = y - WATER;
                &self.floor[row * INNER..(row + 1) * INNER]
            });
            if reflection <= 0.01 {
                for (i, bp) in body_row.iter().enumerate() {
                    if bp.a > 0. {
                        let px = floor_row.map_or(*bp, |fr| bp.over(fr[i]));
                        px.write(&mut dst_row[4 * i..4 * i + 4]);
                    }
                }
                continue;
            }
            let wave = (dy * 0.22 - self.time * 2.4).sin() * (0.6 + progress * 4.2);
            let sy =
                ((FLOOR - (dy / 2.5).floor() * 2.8 + dy % 2.5 - drift).round() as usize).min(H - 1);
            // x ∈ [86, 454) 的 f32 最大 ULP 为 2^-15 ≈ 3.1e-5。远离半整数时整行偏移严格相同。
            let safe_row = ((wave.abs().fract() - 0.5).abs() > 1e-4).then(|| {
                let s0 = (MARGIN as f32 - wave).round() as usize;
                &self.surface[at(s0, sy)..at(s0, sy) + INNER]
            });
            for (i, bp) in body_row.iter().enumerate() {
                let rp = safe_row.map_or_else(
                    || self.surface[at(((MARGIN + i) as f32 - wave).round() as usize, sy)],
                    |row| row[i],
                );
                if bp.a > 0. || rp.a > 0. {
                    let base = floor_row.map_or(Ink::default(), |fr| fr[i]);
                    let ink = if rp.a > 0. {
                        rp.opacity(reflection).over(base)
                    } else {
                        base
                    };
                    bp.over(ink).write(&mut dst_row[4 * i..4 * i + 4]);
                }
            }
        }
        self.frame = self
            .image
            .replace(W as u32, H as u32, std::mem::take(&mut self.frame));
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glass_particles_respond_to_pointer_and_return_to_their_original_positions() {
        let mut pi = Sculpture::new(true);
        assert_eq!(pi.grains.len(), 1770);
        let before = pi.render(false).signature();
        assert_eq!(before, pi.render(false).signature());
        let i = pi
            .grains
            .iter()
            .position(|p| matches!(p.kind, Kind::Solid))
            .unwrap();
        let [x, y] = pi.grains[i].home;
        pi.mouse = Some([x + 2., y]);
        for _ in 0..12 {
            pi.advance(1. / 60.);
        }
        assert_ne!(before, pi.render(false).signature());
        assert!(pi.grains[i].pos[0] < x - 5.);
        pi.mouse = None;
        for _ in 0..90 {
            pi.advance(1. / 60.);
        }
        let [a, b] = pi.grains[i].pos;
        assert!((a - x).hypot(b - y) < 0.6);
        let frozen = pi.render(true).signature();
        assert_eq!(frozen, pi.render(true).signature());
    }
}
