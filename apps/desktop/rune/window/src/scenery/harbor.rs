//! 沿岸建筑、船闸、街道与树冠依次绘制。世界坐标统一投影到 Rune 窗口。
use super::{
    Rng, World,
    atlas::{Stage, Target, Tile},
};
use rune::{Color, El, Shape, el};
use std::f32::consts::{FRAC_PI_2, PI, TAU};

const WINDOWS: [[f32; 2]; 18] = [
    [2554., 315.],
    [2569., 298.],
    [2592., 280.],
    [2626., 273.],
    [2667., 267.],
    [2778., 264.],
    [2827., 268.],
    [2879., 274.],
    [2554., 479.],
    [2570., 473.],
    [2593., 460.],
    [2626., 456.],
    [2667., 453.],
    [2778., 448.],
    [2827., 452.],
    [2879., 457.],
    [135., 708.],
    [141., 881.],
];
pub(super) const SIGNS: [[f32; 2]; 2] = [[1616., 770.], [1630., 884.]];

impl World {
    pub(super) fn paint(&mut self) -> El {
        let v = self.view;
        let shift = v.pan - 688.;
        let t = self.time;
        let mut hits = std::mem::take(&mut self.hits);
        hits.clear();
        let mut z = Stage {
            view: v,
            art: self.atlas.as_ref().unwrap(),
            hits: &mut hits,
            layers: Vec::with_capacity(96),
        };
        self.air(&mut z, shift);
        z.add(Tile::Coast.at(0., 708.), Some(Target::Shore));
        self.water(&mut z);
        self.channel(&mut z);
        z.add(Tile::Mast.at(60., 381.), Some(Target::Mast));
        z.add(Tile::Apartments.at(0., 546.), Some(Target::House));
        z.add(Tile::Hotel.at(2172., 83.), Some(Target::House));
        for (i, [x, y]) in WINDOWS.into_iter().enumerate() {
            z.add(
                Tile::Pane(i)
                    .at(x, y)
                    .alpha(if self.windows[i] { 0.92 } else { 0. }),
                Some(Target::Window(i)),
            );
        }
        let strength = if !v.welcome && !v.explore { 0.36 } else { 1. };
        let sway = strength * 0.004 * (t * 1.32).sin() + self.wind * 0.035 * (4. * t).cos();
        self.boulevard(&mut z, sway);
        z.add(
            Tile::Grove
                .at(2912., 883.)
                .anchor(1., 1.)
                .skew(0.003 * (1.3 * t).sin() + self.grove * 0.031 * (4. * t).cos()),
            Some(Target::Grove),
        );
        z.add(
            Tile::Palm
                .at(1510. - shift * 0.034, 1024.)
                .anchor(746. / 852., 1.)
                .skew(sway),
            Some(Target::Palm),
        );
        let [x, y, a, w] = self.flash;
        let strong = w == 184.;
        z.glow(
            [x, y, w, if strong { 85. } else { 44. }],
            if strong { 0xffbe7e } else { 0xf6d4ae },
            a,
        );
        if self.traffic.rain >= 0.015 {
            let mut streaks = Shape::new();
            let mut rng = Rng(12);
            let ink = Color::srgb(0xb4d3f2).alpha(self.traffic.rain * 0.39);
            for _ in 0..540 {
                let offset = rng.next() * 1520. - 760.;
                let y = (rng.next() * 1090. + t * (rng.next() * 253. + 464.)) % 1090. - 30.;
                let x = self.storm + offset - y * 0.18;
                streaks = streaks.stroke(
                    [v.screen(x, y), v.screen(x - 3., y + 18.)],
                    1.3 * v.scale,
                    ink,
                );
            }
            z.draw(streaks);
        }
        if v.explore && self.traffic.at_fork() {
            let mut signs = Shape::new();
            for [x, y] in SIGNS {
                let k = v.scale;
                let dy = if y == 770. { 24. } else { -24. };
                let [a, b] = v.screen(x - 35., y - 35.);
                signs = signs
                    .rounded_rect([a, b, k * 70., k * 70.], k * 35., Color::srgb(0xffcd93))
                    .rounded_rect(
                        [a + 2. * k, b + 2. * k, k * 66., k * 66.],
                        k * 33.,
                        Color::srgb(0x101326),
                    )
                    .stroke(
                        [
                            v.screen(x + 12., y + dy * 0.48),
                            v.screen(x - 11., y - dy * 0.48),
                            v.screen(x - 11., y + dy * 0.18),
                        ],
                        4. * k,
                        Color::srgb(0xffdfa4),
                    )
                    .stroke(
                        [
                            v.screen(x - 11., y - dy * 0.48),
                            v.screen(x + 5., y - dy * 0.48),
                        ],
                        4. * k,
                        Color::srgb(0xffdfa4),
                    );
            }
            z.draw(signs);
        }
        let mut layers = el()
            .absolute(0., 0.)
            .size(v.width, v.height)
            .clip_rounded(0.)
            .inert();
        for layer in z.layers {
            layers = layers.child(layer);
        }
        self.hits = hits;
        layers
    }

    fn air(&self, z: &mut Stage, shift: f32) {
        let t = self.time;
        let wet = self.traffic.rain;
        z.add(
            Tile::Sky.at(-48. + shift * 0.052, 0.).size(3010., 810.),
            Some(Target::Rain),
        );
        for i in 0..5 {
            let i = i as f32;
            let x = (i * 727. + t * (4. + i) + 455.) % 3730. - 710. + shift * 0.042;
            let cloud = if wet > 0.5 { Tile::Storm } else { Tile::Cloud };
            z.add(
                cloud
                    .at(x, 604. + 64. * (2. * i).sin())
                    .size(512. * (0.85 + i * 0.11), 126. * (0.47 + i * 0.05))
                    .alpha(0.14 + wet * 0.42),
                Some(Target::Cloud(i as usize)),
            );
        }
        let x = (t * 33. + 1188.) % 3096. - 100. + shift * 0.025;
        let y = 548. + 27. * (t * 0.6).sin() + self.dive * 99.;
        z.add(
            Tile::Air
                .at(x, y)
                .anchor(0.5, 0.5)
                .scale(0.41)
                .rotate(0.024 * t.sin() + self.dive * 0.21)
                .alpha(if self.view.dark { 0.7 } else { 0.64 }),
            Some(Target::Air),
        );
        for j in 0..7 {
            let i = j as f32;
            let d = i - self.first as f32;
            let x = 2912. - ((t * 24. + 4178. + i * 36.) % 3280. - 180.)
                + shift * 0.035
                + self.scatter * d * 17.;
            let y = 667. + (i * 4. + t * 0.8).sin() * 21. - self.scatter * (56. + 50. * d.cos());
            let s = 0.32 + 0.08 * i.sin();
            z.add(
                Tile::Gull
                    .at(x, y)
                    .anchor(0.5, 0.5)
                    .size(43. * s, 28. * s * (1. + 0.74 * (5. * t + i * 1.8).sin())),
                Some(Target::Gull(j)),
            );
        }
    }

    fn water(&self, z: &mut Stage) {
        let v = self.view;
        let t = self.time;
        let k = v.scale;
        let mut water = Shape::new();
        let ink = Color::srgb(if v.dark { 0x342a45 } else { 0x486270 });
        for (i, cx) in [1099., 1161., 1969.].into_iter().enumerate() {
            let s = if i == 1 { 0.64 } else { 0.46 };
            z.add(
                Tile::Crane
                    .at(cx, 802.)
                    .anchor(0.5, 1.)
                    .scale(s)
                    .alpha(0.77),
                Some(Target::Crane(i)),
            );
            let x = cx - 60. * s * 0.42;
            let y = 808. - 130. * s;
            let hook = 790. - 32. * (self.hoist[i] * PI).sin() - 3. * (t + 5. * i as f32).sin();
            let [a, b] = v.screen(x, y);
            water = water
                .stroke([[a, b], v.screen(x, hook)], k, ink)
                .rect([a - 6. * k, v.screen(x, hook)[1], 12. * k, 6. * k], ink)
                .rounded_rect(
                    [a - 1.6 * k, b - 1.6 * k, 3.2 * k, 3.2 * k],
                    1.6 * k,
                    Color::srgb(0xff897b).alpha(0.61 + 0.39 * (t * 3. + i as f32).sin()),
                );
        }
        for &[x, y, age] in &self.waves {
            let w = (x - 388.).min(1310. - (y - 894.).max(0.) * 3.1 - x);
            let h = (y - 804.).min((y - 867.).abs() - 13.);
            if w <= 0. || h <= 0. {
                continue;
            }
            for j in 0..3 {
                let r = age * 53. - j as f32 * 9. + 8.;
                if r > 0. {
                    let points = (0..=32)
                        .map(|i| {
                            let a = TAU * i as f32 / 32.;
                            v.screen(x + r.min(w) * a.cos(), y + (r * 0.21).min(h) * a.sin())
                        })
                        .collect::<Vec<_>>();
                    water = water.stroke(
                        points,
                        1.7 * k,
                        Color::srgb(0xffe9be).alpha(0.63 * (1. - age / 2.)),
                    );
                }
            }
        }
        z.draw(water);
        let mut rng = Rng(735);
        for i in 0..76 {
            let y = 894. + rng.next() * 128.;
            let x = 419. + rng.next() * (884. - (y - 895.) * 2.85);
            let a = (0.09 + 0.08 * (t * 2. + i as f32 * 3.7).sin()) * (1. + self.traffic.rain);
            z.glow(
                [x, y, 14. + rng.next() * 56., 2. + rng.next() * 3.],
                if v.dark { 0xea8b84 } else { 0xf1fcff },
                a,
            );
        }
    }

    fn channel(&self, z: &mut Stage) {
        let v = self.view;
        let t = self.time;
        let k = v.scale;
        let traffic = &self.traffic;
        z.add(
            Tile::West
                .at(652., 860.)
                .anchor(0., 16. / 36.)
                .rotate(-1.03 * traffic.lift),
            Some(Target::Bridge),
        );
        z.add(
            Tile::East
                .at(776., 860.)
                .anchor(1., 16. / 36.)
                .rotate(1.03 * traffic.lift),
            Some(Target::Bridge),
        );
        let stop = traffic.gate > 0.;
        z.glow(
            [815., 841., 24., 24.],
            if stop { 0xff2414 } else { 0x69f6be },
            if stop {
                0.8
            } else if v.dark {
                0.36
            } else {
                0.13
            },
        );
        let [a, b] = v.screen(811., 841.);
        let (sin, cos) = (FRAC_PI_2 * traffic.gate).sin_cos();
        let arm = |d: f32| v.screen(815. - d * sin, 843. - d * cos);
        let mut gate = Shape::new()
            .rect([a, b, 8. * k, 13. * k], Color::srgb(0x293747))
            .rect([a + 2. * k, b + k, 3. * k, 9. * k], Color::srgb(0xcab7a1))
            .stroke([arm(0.), arm(36.)], 3.2 * k, Color::srgb(0xe8d5b3));
        for d in [9., 18., 27., 36.] {
            gate = gate.stroke([arm(d - 5.), arm(d)], 3.2 * k, Color::srgb(0xc94639));
        }
        let u = traffic.boat.min(1.);
        let f = (traffic.boat - 1.).max(0.);
        let x = 849. - 132. * u - f * 2.;
        let y = 997. - 56. * u - 55. * f.min(2.) - 25. * (f - 2.).max(0.) + 1.2 * (t * 3.).sin();
        let (tile, w, h) = if traffic.boat < 0.68 {
            let s = 0.92 - 0.39 * u;
            (Tile::Tug, -118. * s, 78. * s)
        } else {
            let s = 0.89 - 0.17 * f;
            (Tile::Stern, 67. * s, 77. * s)
        };
        let ink = Color::srgb(0xc7edfa).alpha(if v.dark { 0.25 } else { 0.58 });
        for i in 0..6 {
            let width = w.abs() * (0.6 + 0.1 * i as f32);
            let sy = y - 4. + i as f32 * 3. + (i as f32 + t * 3.).sin();
            gate = gate
                .stroke(
                    [v.screen(x - width, sy), v.screen(x - width * 0.21, sy - 1.)],
                    1.3 * k,
                    ink,
                )
                .stroke(
                    [v.screen(x + width, sy), v.screen(x + width * 0.32, sy - 1.)],
                    1.3 * k,
                    ink,
                );
        }
        z.draw(gate);
        z.add(
            tile.at(x, y)
                .anchor(0.5, 1.)
                .size(w, h)
                .rotate(0.018 * (2. * t).sin()),
            Some(Target::Bridge),
        );
    }

    fn boulevard(&self, z: &mut Stage, sway: f32) {
        let dark = self.view.dark;
        let wet = self.traffic.rain;
        z.add(Tile::Road.at(934., 810.), Some(Target::Street));
        z.add(
            Tile::Wet
                .at(2090., 881.)
                .alpha(if dark { 0.24 } else { 0.04 } + 0.45 * wet),
            None,
        );
        z.add(
            Tile::Shadow
                .at(1387., 892.)
                .alpha(if dark { 0.56 } else { 0.38 })
                .skew(sway * 4.5),
            None,
        );
        for (i, car) in self.traffic.cars.iter().enumerate() {
            let [x, y, w] = self.traffic.pose(i);
            let h = w * if car.turning() { 0.65 } else { 0.35 };
            z.glow([x, y - h * 0.025, w * 1.58, h * 0.55], 0x090811, 1.);
            z.add(
                Tile::Car(i, car.turning())
                    .at(x, y)
                    .anchor(0.5, 0.89)
                    .size(w, h),
                Some(Target::Car(i)),
            );
            let tail = if car.braking {
                1.
            } else if car.parked {
                0.
            } else if dark {
                0.63
            } else {
                0.1
            };
            z.glow(
                [
                    x + w * 0.46,
                    y - h * 0.29,
                    (w * 0.18).max(8.),
                    (h * 0.32).max(6.),
                ],
                0xff260d,
                tail,
            );
            if !car.turning() && !car.parked {
                z.glow(
                    [
                        x - w * 0.48,
                        y - h * 0.34,
                        w * (0.22 + wet * 0.42),
                        h * 0.42,
                    ],
                    0xffde9c,
                    if dark { 0.75 } else { 0.09 } + 0.25 * wet,
                );
            }
        }
        z.add(Tile::Keeper.at(924., 792.), Some(Target::Bridge));
    }
}
