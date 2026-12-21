//! Vice 的时钟、相机和点击状态只属于当前窗口。工作台负责指定允许响应的空白区域。
#[path = "scenery/atlas.rs"]
mod atlas;
#[path = "scenery/harbor.rs"]
mod harbor;
#[path = "scenery/pi.rs"]
mod pi;
#[path = "scenery/traffic.rs"]
mod traffic;

use atlas::{Atlas, Hit, Target};
use rune::{El, Phase, Tx, WakeKey, el};
use std::{cell::RefCell, rc::Rc};
use traffic::Traffic;

#[derive(Default)]
pub struct Scene(Rc<RefCell<World>>);

#[derive(Default)]
struct World {
    atlas: Option<Atlas>,
    hits: Vec<Hit>,
    view: Camera,
    traffic: Traffic,
    pi: Option<pi::Sculpture>,
    time: f32,
    next: f64,
    last_pi: Option<f64>,
    last: Option<f64>,
    interactive: f32,
    suspended: bool,
    previous_x: Option<f32>,
    press: Option<Target>,
    wind: f32,
    grove: f32,
    scatter: f32,
    first: usize,
    dive: f32,
    hoist: [f32; 3],
    waves: Vec<[f32; 3]>,
    flash: [f32; 4],
    storm: f32,
    windows: [bool; 18],
}

#[derive(Clone, Copy, Default)]
struct Camera {
    width: f32,
    height: f32,
    scale: f32,
    pan: f32,
    dest: f32,
    welcome: bool,
    explore: bool,
    reduced: bool,
    dark: bool,
}

impl Camera {
    fn span(self) -> f32 {
        self.width / self.scale
    }
    fn limit(self) -> f32 {
        (2912. - self.span()).max(0.)
    }
    fn project(&mut self, old: Self) {
        let ambient = !self.welcome && !self.explore;
        self.scale = (self.height / if ambient { 870. } else { 984. })
            .max(self.width / 2912.)
            .max(0.001);
        self.dest = if ambient {
            930. - self.span() * 0.62
        } else if !self.explore || !old.explore {
            2700. - self.span() * 0.863
        } else {
            old.dest
        };
        self.dest = self.dest.clamp(0., self.limit());
        self.pan = if old.scale == 0. || ambient || self.reduced {
            self.dest
        } else {
            old.pan.min(self.limit())
        };
    }
    fn world(self, x: f32, y: f32) -> [f32; 2] {
        [
            self.pan + x / self.scale,
            1014. + (y - self.height) / self.scale,
        ]
    }
    fn screen(self, x: f32, y: f32) -> [f32; 2] {
        [
            (x - self.pan) * self.scale,
            self.height + (y - 1014.) * self.scale,
        ]
    }
}

#[derive(Clone, Copy)]
struct Rng(u32);
impl Rng {
    fn next(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(1664525).wrapping_add(1013904223);
        self.0 as f32 / 4294967296.
    }
}

impl Scene {
    pub fn focused(&self, active: bool) {
        let mut world = self.0.borrow_mut();
        world.suspended = !active;
        if !active {
            world.press = None;
            world.previous_x = None;
        }
    }

    pub fn tick(&self, tx: &mut Tx) -> bool {
        const TIMER: WakeKey = WakeKey::new(0x56494345);
        let mut world = self.0.borrow_mut();
        if world.suspended || world.view.reduced || !tx.window_visible() {
            world.last = None;
            world.last_pi = None;
            tx.cancel_wake(TIMER);
            return false;
        }
        let now = tx.clock();
        let due = world.last.is_none() || now + 0.001 >= world.next;
        if due {
            let dt = world
                .last
                .map_or(0., |prev| (now - prev).clamp(0., 0.067) as f32);
            world.last = Some(now);
            world.advance(dt);
            let fps = if world.view.explore || world.time < world.interactive {
                60.
            } else if world.view.welcome {
                30.
            } else {
                20.
            };
            world.next = now + 1. / fps;
        }
        // 空闲欢迎页 π 与背景同步 30 fps，悬停或交互时恢复 60 fps，物理子步仍按 60 Hz 推进。
        let mut next = world.next;
        let interactive = world.time < world.interactive;
        let last_pi = world.last_pi;
        if let Some(pi) = world.pi.as_mut() {
            let active = pi.mouse.is_some() || interactive;
            if active {
                let previous = last_pi.unwrap_or(now);
                let dt = (now - previous).clamp(0., 0.067);
                if dt + 0.001 >= 1. / 60. {
                    pi.advance(dt as f32);
                    pi.render(false);
                    world.last_pi = Some(now);
                    next = next.min(now + 1. / 60.);
                } else {
                    world.last_pi = Some(previous);
                    next = next.min(previous + 1. / 60.);
                }
            } else if due {
                if let Some(previous) = last_pi {
                    pi.advance((now - previous).clamp(0., 0.067) as f32);
                    pi.render(false);
                }
                world.last_pi = Some(now);
            }
        }
        tx.wake_at_key(TIMER, next);
        due
    }

    pub(crate) fn plain(&self, dark: bool, reduced: bool, welcome: bool) {
        let mut world = self.0.borrow_mut();
        if world.view.dark != dark || !welcome {
            world.pi = None;
            world.last_pi = None;
        }
        if world.view.dark != dark {
            world.atlas = None;
        }
        world.view.dark = dark;
        world.view.welcome = welcome;
        world.view.reduced = reduced;
        world.view.explore = false;
        world.press = None;
        world.previous_x = None;
        world.traffic.follow = None;
    }

    pub fn backdrop(
        &self,
        width: f32,
        height: f32,
        dark: bool,
        welcome: bool,
        reduced: bool,
        explore: bool,
    ) -> El {
        let mut world = self.0.borrow_mut();
        let mut old = world.view;
        if world.atlas.is_none() || old.dark != dark {
            world.atlas = Some(Atlas::load(dark));
            world.reset(dark);
            old = Camera::default();
        }
        if old.explore != explore || old.welcome != welcome {
            world.press = None;
            if !explore {
                world.traffic.follow = None;
            }
        }
        if !welcome || explore {
            world.pi = None;
            world.last_pi = None;
        }
        let mut view = Camera {
            width,
            height,
            dark,
            welcome,
            reduced,
            explore,
            ..Default::default()
        };
        view.project(old);
        world.view = view;
        world.paint()
    }

    pub fn sculpture(&self, width: f32, dark: bool, reduced: bool) -> El {
        let mut world = self.0.borrow_mut();
        let logo = world.pi.get_or_insert_with(|| pi::Sculpture::new(dark));
        let image = logo.render(reduced);
        let pointer = self.0.clone();
        let leave = self.0.clone();
        el().key("pi-hero")
            .size(width, width * 264. / 540.)
            .pixels(&image)
            .on_pointer_move_any(move |event, _| {
                if let Some(pi) = pointer.borrow_mut().pi.as_mut() {
                    pi.mouse = Some([event.x * 540. / event.w, event.y * 264. / event.h]);
                }
            })
            .on_hover_change_any(move |inside, _| {
                if !inside && let Some(pi) = leave.borrow_mut().pi.as_mut() {
                    pi.mouse = None;
                }
            })
    }

    pub fn action(&self, action: &str) {
        let mut w = self.0.borrow_mut();
        if !w.view.explore {
            return;
        }
        let target = match action {
            "car" => Target::Car(0),
            "bridge" => Target::Bridge,
            "coast" => Target::Route(true),
            "canal" => Target::Route(false),
            "rain" => Target::Rain,
            _ => return,
        };
        let v = w.view;
        w.activate(target, v.world(v.width / 2., v.height / 2.));
    }

    /// 只在同一精灵按下并释放才触发。拖出 5 点后即使回到原位也不能点击。
    pub fn receptive(&self, el: El) -> El {
        let drag = self.0.clone();
        let pointer = self.0.clone();
        el.wheel_passes_below()
            .on_pointer_move_any(move |p, _| {
                let mut w = pointer.borrow_mut();
                if !p.pressing && !w.view.reduced {
                    let [x, y] = w.view.world(p.window_x, p.window_y);
                    let dx = p.window_x - w.previous_x.replace(p.window_x).unwrap_or(p.window_x);
                    if y < 450. && (x - 1410.).abs() < 420. {
                        w.wind = (w.wind + dx.abs() / 140.).min(0.36);
                    }
                    w.interactive = w.time + 0.6;
                }
            })
            .on_drag_any(move |d, _| {
                let mut w = drag.borrow_mut();
                let [x, y] = d.window_point();
                let at = w.view.world(x, y);
                let moved = d.dx.hypot(d.dy) > 5.;
                match d.phase {
                    Phase::Down => {
                        w.press = w.pick(at);
                        d.data = w.view.pan;
                    }
                    Phase::Move => {
                        if moved {
                            w.press = None;
                        }
                        if w.press.is_none() && w.view.explore {
                            w.traffic.follow = None;
                            w.view.pan = (d.data - d.dx / w.view.scale).clamp(0., w.view.limit());
                            w.view.dest = w.view.pan;
                        }
                    }
                    Phase::Up => {
                        if let Some(target) = w.press.take()
                            && !d.cancelled()
                            && !moved
                            && d.x >= 0.
                            && d.x < d.w
                            && d.y >= 0.
                            && d.y < d.h
                            && Some(target) == w.pick(at)
                        {
                            w.activate(target, at);
                        }
                    }
                }
            })
    }
}

impl World {
    fn reset(&mut self, dark: bool) {
        let atlas = self.atlas.take();
        let suspended = self.suspended;
        *self = Self {
            atlas,
            suspended,
            storm: 2150.,
            ..Default::default()
        };
        self.windows[4] = dark;
        self.windows[11] = dark;
    }

    fn advance(&mut self, dt: f32) {
        self.time += dt;
        self.traffic.advance(dt);
        if let Some(i) = self.traffic.follow {
            self.view.dest = self.traffic.pose(i)[0] - self.view.span() * 0.64;
        }
        let v = &mut self.view;
        v.dest = v.dest.clamp(0., v.limit());
        v.pan += (v.dest - v.pan) * (1. - (-dt * 10.).exp());
        if (v.pan - v.dest).abs() <= 1. {
            v.pan = v.dest;
        }
        self.wind *= (-dt * 0.86).exp();
        self.grove *= (-dt * 0.91).exp();
        self.scatter *= (-dt * 0.56).exp();
        self.dive *= (-dt * 0.72).exp();
        self.flash[2] *= (-dt * 2.5).exp();
        for x in &mut self.hoist {
            *x = (*x - dt * 0.29).max(0.);
        }
        self.waves.retain_mut(|w| {
            w[2] += dt;
            w[2] <= 2.
        });
    }

    fn pick(&self, at: [f32; 2]) -> Option<Target> {
        if self.view.explore && self.traffic.at_fork() {
            for (i, [x, y]) in harbor::SIGNS.into_iter().enumerate() {
                if (x - at[0]).hypot(y - at[1]) <= 34. {
                    return Some(Target::Route(i == 1));
                }
            }
        }
        let atlas = self.atlas.as_ref()?;
        self.hits.iter().rev().find_map(|hit| hit.pick(at, atlas))
    }

    fn activate(&mut self, target: Target, [x, y]: [f32; 2]) {
        let v = self.view;
        self.interactive = self.time + 0.6;
        match target {
            Target::Window(i) => self.windows[i] = !self.windows[i],
            Target::Palm => self.wind = 1.,
            Target::Grove => self.grove = 1.,
            Target::Sea => {
                if self.waves.len() == 7 {
                    self.waves.remove(0);
                }
                self.waves.push([x, y, 0.]);
            }
            Target::Crane(i) => self.hoist[i] = 1.,
            Target::Air => self.dive = 1.,
            Target::Gull(i) => {
                self.scatter = 1.;
                self.first = i;
            }
            Target::Bridge => {
                self.traffic.request(v.reduced);
                if v.explore {
                    self.view.dest = 714. - v.span() / 2.;
                }
            }
            Target::Rain | Target::Cloud(_) => {
                self.storm = x;
                self.traffic.raining = !self.traffic.raining;
                if v.reduced {
                    self.traffic.rain = u8::from(self.traffic.raining) as f32;
                }
            }
            Target::Route(coast) => {
                self.traffic.choose(coast);
                if v.reduced {
                    self.view.dest = if coast { 1220. } else { 0. };
                }
            }
            Target::Car(i) => {
                if v.explore && !v.reduced {
                    self.traffic.track(i);
                } else {
                    if v.welcome && !v.reduced {
                        self.traffic.cars[i].parked = false;
                    }
                    let [cx, cy, w] = self.traffic.pose(i);
                    self.flash = [cx - w * 0.46, cy - w * 0.12, 0.92, 184.];
                }
            }
            Target::Mast => self.flash = [140., 391., 0.92, 184.],
            Target::Street => {
                self.flash = [x, y, 0.92, 184.];
                if v.explore {
                    self.traffic.follow = None;
                    self.view.dest = x - v.span() / 2.;
                }
            }
            Target::House => self.flash = [x, y, 0.92, 184.],
            Target::Shore | Target::Other => self.flash = [x, y, 0.58, 103.],
        }
    }
}
#[cfg(test)]
#[path = "scenery/tests.rs"]
mod tests;
