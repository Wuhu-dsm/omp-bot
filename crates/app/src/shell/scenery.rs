//! 所有动效共享同一条可停的时间线。只更新 Live 参数，不以动画时钟重建会话树。
use std::cell::Cell;

use rune::{Key, KeyEvent, Live, Tx};

use super::{LandscapeId, OmpAppShell, ShellScreen, ShellTokens};

pub(super) const ASPECT: f32 = 1672.0 / 941.0;
const DONE: f32 = 100.0;
pub(super) const DRAWER: f32 = 286.0;
pub(super) const GAMES: [LandscapeId; 4] = [
    LandscapeId::Toussaint, LandscapeId::Commonwealth, LandscapeId::Wulin, LandscapeId::Unity,
];

#[derive(Clone, Copy)]
pub struct SceneFrame<'a> {
    pub(super) motion: &'a Scenery,
    pub(super) running: bool,
    pub(super) solid: bool,
    pub(super) viewport: [f32; 2],
    pub(super) glass_rects: [[f32; 4]; 2],
    pub(super) reading: [f32; 3],
    pub(super) immersive: bool,
}

pub(super) struct Scenery {
    pub last: LandscapeId,
    pub last_light: LandscapeId,
    pub last_dark: LandscapeId,
    pub paused: bool,
    pub solid: bool,
    pub drawer: bool,
    pub zen: bool,
    pub glass_rects: [[f32; 4]; 2],
    pub text_rect: [f32; 4],
    pub viewport: Cell<[f32; 2]>,
    pub crop: Cell<[f32; 4]>,
    pub running: Cell<bool>,
    pub pan: Live<f32>,
    pub scroll_y: f32,
    workspace_hidden: Cell<bool>,
    pub restore_scroll: Option<(String, f32)>,
    pub hide_tools: bool,
    pub last_move: f32,
    pub time: Live<f32>,
    pub hover: Live<f32>,
    pub mouse: Live<[f32; 2]>,
    pub egg: Live<f32>,
    pub pat: Live<f32>,
    pub flash: Live<f32>,
    pub tap: Live<f32>,
    pub click: [f32; 2],
    pub previous: Option<(LandscapeId, [f32; 4])>,
    pub fade: Live<f32>,
    pub target: [f32; 2],
    pub inside: bool,
    pets: u8,
    last_tick: Option<f64>,
}

impl Default for Scenery {
    fn default() -> Self {
        Self {
            last: LandscapeId::Unity, last_light: LandscapeId::Toussaint, last_dark: LandscapeId::Unity,
            paused: false, solid: false, drawer: false, zen: false,
            glass_rects: [[0.0; 4]; 2], text_rect: [0.0; 4],
            viewport: Cell::new([1280.0, 820.0]), crop: Cell::new([1.0, 1.0, 0.0, 0.0]),
            pan: Live::new(0.0), scroll_y: 0.0, workspace_hidden: Cell::new(false), restore_scroll: None, hide_tools: false, last_move: 0.0,
            running: Cell::new(false), time: Live::new(0.0), hover: Live::new(0.0),
            mouse: Live::new([0.5, 0.5]), egg: Live::new(DONE), pat: Live::new(DONE),
            flash: Live::new(DONE), tap: Live::new(DONE), click: [0.5, 0.5],
            previous: None, fade: Live::new(1.0), target: [0.5, 0.5], inside: false,
            pets: 0, last_tick: None,
        }
    }
}

// 同一组原画 UV 用于像素采样、悬停、点击。右栏下允许镜像延展。
fn framing(id: LandscapeId, [w, h]: [f32; 2], drawer: bool) -> [f32; 4] {
    let Some(art) = id.scene() else { return [1.0, 1.0, 0.0, 0.0] };
    let sx = (w / h / ASPECT).min(1.0);
    let sy = (h / w * ASPECT).min(1.0);
    let landmark = art.hotspot[0];
    let x = if id == LandscapeId::Unity {
        let beam = 0.79 + 0.12 * ((sx - 0.67) / 0.19).clamp(0.0, 1.0);
        (landmark - beam * sx).clamp(0.0, 1.0 - sx)
    } else {
        let x = (landmark - 0.84 * sx).clamp((1.0 - sx) * 0.5, 1.0 - sx);
        if drawer && art.game.is_some() { x.max(landmark - sx * (1.0 - DRAWER / w - 0.091)) } else { x }
    };
    [sx, sy, x, (1.0 - sy) * 0.46]
}

impl Scenery {
    pub fn lit(&self) -> bool {
        self.last.scene().is_some_and(|a| self.egg.get() < a.duration)
    }

    pub fn cinema(&self) -> bool { !self.zen && self.last == LandscapeId::Unity && self.lit() }

    pub fn stop(&mut self) {
        self.egg.set(DONE);
        self.tap.set(DONE);
        self.flash.set(DONE);
    }

    pub fn pulse(&self) { if !self.paused { self.flash.set(0.0); } }

    pub fn track(&mut self, x: f32, y: f32) {
        let [w, h] = self.viewport.get();
        self.last_move = self.time.get();
        self.hide_tools = false;
        self.target = [x / w, y / h];
        self.inside = true;
    }

    fn current_crop(&self) -> [f32; 4] {
        let mut c = self.crop.get();
        c[2] += self.pan.get();
        c
    }

    pub(super) fn slide(&mut self, id: LandscapeId, drawer: bool) {
        if self.drawer != drawer && !self.paused && self.running.get() {
            let next = framing(id, self.viewport.get(), drawer);
            // 收起时立即收回镜像延展区，展开时平滑移至地标。
            self.pan.set((self.current_crop()[2] - next[2]).min(0.0));
            self.crop.set(next);
        }
        self.drawer = drawer;
    }

    fn uv(&self) -> [f32; 2] {
        let [sx, sy, x, y] = self.current_crop();
        [self.target[0] * sx + x, self.target[1] * sy + y]
    }

    pub fn hot(&self) -> bool {
        if !self.inside || self.paused { return false; }
        let Some(art) = self.last.scene() else { return false };
        let [u, v] = self.uv();
        let [x, y, r] = art.hotspot;
        ((u - x) * ASPECT).hypot(v - y) < r
    }

    fn finish_fade(&mut self) {
        self.previous = None;
        self.fade.set(1.0);
    }

    pub fn tick(&mut self, now: f64) -> bool {
        if !self.running.get() || self.paused {
            self.last_tick = None;
            self.pan.set(0.0);
            // 停钟时直接落到新场景，不能让上一张底图一直覆盖当前选择。
            let changed = self.previous.is_some();
            if changed { self.finish_fade(); }
            return changed;
        }
        let dt = (now - *self.last_tick.get_or_insert(now)).clamp(0.0, 0.1) as f32;
        let from = self.mouse.get();
        let active = self.previous.is_some() || self.egg.get() < 7.4 || self.tap.get() < 2.8
            || self.pat.get() < 1.5 || self.flash.get() < 1.0
            || (from[0] - self.target[0]).abs() + (from[1] - self.target[1]).abs() > 0.001;
        if dt < if active { 0.015 } else { 0.032 } { return false; }
        self.last_tick = Some(now);
        let lit = self.lit();
        self.time.set(self.time.get() + dt);
        for clock in [&self.egg, &self.pat, &self.flash, &self.tap] {
            if clock.get() < DONE { clock.set(clock.get() + dt); }
        }
        let t = 1.0 - (-dt * 14.0).exp();
        let ease = |v: f32, to: f32| v + (to - v) * t;
        let hide = self.zen && self.time.get() - self.last_move > 1.85
            && !(self.inside && self.target[1] > 1.0 - 92.0 / self.viewport.get()[1]);
        let tools_changed = hide != self.hide_tools;
        self.hide_tools = hide;
        let pan = self.pan.get();
        if pan != 0.0 { self.pan.set(if pan.abs() < 0.0001 { 0.0 } else { ease(pan,0.0) }); }
        self.mouse.set([ease(from[0], self.target[0]), ease(from[1], self.target[1])]);
        self.hover.set(ease(self.hover.get(), if self.inside { 1.0 } else { 0.0 }));
        if self.previous.is_some() {
            self.fade.set(self.fade.get() + dt);
            if self.fade.get() >= 0.32 {
                self.finish_fade();
                return true;
            }
        }
        tools_changed || lit != self.lit()
    }
}

impl OmpAppShell {
    pub fn tokens(&self) -> ShellTokens {
        let mut tok = ShellTokens::resolve(self.dark, self.landscape, self.high_contrast.get());
        if self.reduced_transparency.get() || self.scenery.solid && self.landscape != LandscapeId::None {
            tok.popover = tok.stock;
            tok.rail_surface = tok.chrome;
            tok.user_bubble = tok.chrome;
        }
        tok
    }

    pub fn landscape_picker_open(&self) -> bool { self.landscape_picker_open }
    pub fn toggle_landscape_picker(&mut self) {
        if !self.scenery_blocked() { self.landscape_picker_open = !self.landscape_picker_open; }
    }
    pub fn close_landscape_picker(&mut self) { self.landscape_picker_open = false; }

    pub(super) fn scene_frame(&self, focused: bool, w: f32, h: f32) -> SceneFrame<'_> {
        let m = &self.scenery;
        let viewport = [w.max(1.0), h.max(1.0)];
        let immersive = (m.zen || m.cinema()) && !self.scenery_blocked();
        let running = focused && !m.paused && !self.reduced_motion.get() && (self.landscape != LandscapeId::None
            || (self.screen == ShellScreen::Welcome && self.welcome.animate_shaders));
        m.running.set(running);
        m.workspace_hidden.set(immersive);
        m.viewport.set(viewport);
        m.crop.set(framing(self.landscape, viewport, m.drawer && !immersive));
        let [x, y, width, height] = m.text_rect;
        let reading = if !immersive && self.screen == ShellScreen::Conversation && width > 0.0 {
            let bottom = m.glass_rects[0][1];
            [x, width, (y + height).min(if bottom > 0.0 { bottom } else { h })]
        } else { [0.0; 3] };
        SceneFrame {
            motion: m, viewport, running, solid: m.solid || self.reduced_transparency.get(), reading, immersive,
            glass_rects: m.glass_rects,
        }
    }

    fn scenery_blocked(&self) -> bool {
        self.pending_approval.is_some() || self.auth_prompt_open()
    }

    pub(super) fn leave_scenery_if_blocked(&mut self) {
        if self.scenery_blocked() {
            self.close_landscape_picker();
            self.scenery.zen = false;
            self.scenery.stop();
            self.scenery.pan.set(0.0);
            self.scenery.drawer = false;
        }
    }

    pub fn set_landscape(&mut self, id: LandscapeId) {
        self.close_landscape_picker();
        if self.landscape == id { return; }
        let m = &mut self.scenery;
        m.stop();
        m.pat.set(DONE);
        m.pets = 0;
        let old_crop = m.current_crop();
        m.pan.set(0.0);
        m.finish_fade();
        if let Some(dark) = id.is_dark() {
            if m.running.get() && !m.paused && self.landscape != LandscapeId::None {
                m.previous = Some((self.landscape, old_crop));
                m.fade.set(0.0);
            }
            m.last = id;
            if dark { m.last_dark = id; } else { m.last_light = id; }
            self.dark = dark;
        } else { m.zen = false; }
        self.landscape = id;
        self.save_appearance();
    }

    pub fn toggle_theme_mode(&mut self) {
        if self.landscape == LandscapeId::None {
            self.dark = !self.dark;
            self.save_appearance();
        } else {
            self.set_landscape(if self.dark { self.scenery.last_light } else { self.scenery.last_dark });
        }
    }

    pub(super) fn step_scene(&mut self, step: isize) {
        let scenes = LandscapeId::ALL_SCENES;
        let i = self.scenery.last.shader_index().unwrap_or(0);
        self.set_landscape(scenes[(i as isize + step).rem_euclid(scenes.len() as isize) as usize]);
    }

    pub(super) fn toggle_wallpaper(&mut self) {
        self.set_landscape(if self.landscape == LandscapeId::None { self.scenery.last } else { LandscapeId::None });
    }

    pub(super) fn toggle_drawer(&mut self) {
        if self.scenery_blocked() { return; }
        self.close_landscape_picker();
        self.scenery.slide(self.landscape, !self.scenery.drawer);
        if self.scenery.drawer { self.sidebar_narrow_open = false; }
    }

    pub(super) fn toggle_motion(&mut self) {
        self.scenery.paused = !self.scenery.paused;
        self.scenery.last_tick = None;
        self.scenery.pan.set(0.0);
        self.scenery.finish_fade();
        self.save_appearance();
    }

    pub(super) fn toggle_solid(&mut self) {
        self.scenery.solid = !self.scenery.solid;
        self.save_appearance();
    }

    pub(super) fn restore_reading_position(&mut self, tx: &mut Tx) {
        let m = &mut self.scenery;
        // 画面重新挂载后只回填一次。期间若切换会话，不得写入新会话的位置。
        if m.workspace_hidden.get() || m.cinema() || m.zen { return; }
        if let Some((sid, y)) = m.restore_scroll.take() && sid == self.active_session_id {
            tx.release_stick_bottom("transcript-scroll");
            tx.scroll_to_instant("transcript-scroll", 0.0, y);
        }
    }

    fn save_reading_position(&mut self) {
        if self.screen == ShellScreen::Conversation && !self.scenery.zen && self.transcript_far_from_bottom {
            self.scenery.restore_scroll = Some((self.active_session_id.clone(), self.scenery.scroll_y));
        }
    }

    pub(super) fn toggle_view(&mut self) {
        if self.scenery_blocked() || self.landscape == LandscapeId::None { return; }
        self.close_landscape_picker();
        if self.scenery.cinema() { self.scenery.stop(); }
        self.save_reading_position();
        self.scenery.pan.set(0.0);
        self.scenery.last_move = self.scenery.time.get();
        self.scenery.hide_tools = false;
        self.scenery.drawer = false;
        self.scenery.zen = !self.scenery.zen;
    }

    pub(super) fn pet(&mut self) {
        let m = &mut self.scenery;
        if m.paused || self.landscape == LandscapeId::None { return; }
        m.pets = if m.pat.get() < 0.88 { m.pets + 1 } else { 1 };
        m.pat.set(0.0);
        if m.pets == 3 {
            m.pets = 0;
            self.trigger_egg();
        }
    }

    pub(super) fn trigger_egg(&mut self) {
        if self.scenery_blocked() { return; }
        if self.landscape == LandscapeId::None { self.toggle_wallpaper(); }
        if self.scenery.paused { self.toggle_motion(); }
        let Some(art) = self.landscape.scene() else { return };
        if self.landscape == LandscapeId::Unity { self.save_reading_position(); }
        self.close_landscape_picker();
        let m = &mut self.scenery;
        if self.landscape != LandscapeId::Unity { m.slide(self.landscape, false); }
        m.click = [art.hotspot[0], art.hotspot[1]];
        m.tap.set(0.0);
        m.flash.set(0.0);
        m.egg.set(0.0);
    }

    pub(super) fn scene_press(&mut self, tx: &mut Tx) {
        if self.landscape == LandscapeId::None || self.scenery_blocked() || self.scenery.paused
            || self.scenery.cinema() || self.landscape_picker_open { return; }
        let Some(pt) = tx.press_point() else { return };
        if tx.text_selection().is_some() || tx.virtual_document_selection().is_some() { return; }
        if !self.scenery.zen {
            let [w, h] = self.scenery.viewport.get();
            let sidebar = self.is_sidebar_visible(w) && (!self.scenery.drawer || w >= 1000.0);
            let inset = if w < 760.0 { 252.0 } else { (w * 0.20).clamp(226.0, 252.0) };
            let in_card = |[x, y, width, height]: [f32;4]| {
                (x..x + width).contains(&pt.window_x) && (y..y + height).contains(&pt.window_y)
            };
            if pt.window_y < super::TOPBAR_HEIGHT || pt.window_y > h - super::status_bar::STATUS_BAR_HEIGHT
                || (sidebar && pt.window_x < inset) || (self.scenery.drawer && pt.window_x > w - DRAWER)
                || in_card(self.scenery.glass_rects[0])
                || (self.screen == ShellScreen::Welcome && in_card(self.scenery.glass_rects[1])) { return; }
        }
        let m = &mut self.scenery;
        m.track(pt.window_x, pt.window_y);
        if m.hot() {
            self.trigger_egg();
        } else {
            m.click = m.uv();
            m.tap.set(0.0);
            m.pulse();
        }
    }

    pub(super) fn scene_key(&mut self, ev: &KeyEvent, tx: &mut Tx) -> bool {
        if self.scenery_blocked() || self.active_composer().is_composing() { return false; }
        if ev.key == Key::Escape {
            if self.scenery.zen { self.scenery.stop(); self.toggle_view(); }
            else if self.scenery.lit() { self.scenery.stop(); }
            else if self.scenery.drawer { self.toggle_drawer(); }
            else { return false; }
            return true;
        }
        if tx.text_focused() || self.active_composer().focused || self.landscape_picker_open
            || ev.mods.cmd || ev.mods.ctrl || ev.mods.alt || self.scenery.cinema()
            || self.landscape == LandscapeId::None { return false; }
        if self.scenery.zen { self.scenery.last_move = self.scenery.time.get(); self.scenery.hide_tools = false; }
        match &ev.key {
            Key::Left => self.step_scene(-1),
            Key::Right => self.step_scene(1),
            Key::Text(k) if k.eq_ignore_ascii_case("e") => self.trigger_egg(),
            Key::Text(k) if k.eq_ignore_ascii_case("g") => self.toggle_landscape_picker(),
            Key::Text(k) if k.eq_ignore_ascii_case("f") => self.toggle_view(),
            Key::Text(k) if k == " " && tx.focused().is_none() => self.toggle_motion(),
            Key::Text(k) if matches!(k.as_str(), "1" | "2" | "3" | "4") => self.set_landscape(GAMES[(k.as_bytes()[0] - b'1') as usize]),
            _ => return false,
        }
        tx.set_color_scheme(self.color_scheme());
        true
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scenery_timeline() {
        let mut m = Scenery::default();
        m.running.set(true);
        m.egg.set(0.0);
        m.pulse();
        m.tick(0.0);
        m.tick(0.06);
        assert!((m.time.get() - 0.06).abs() < 0.001);
        assert_eq!(m.egg.get(), m.flash.get());
        m.paused = true;
        m.tick(320.0);
        m.paused = false;
        m.tick(321.0);
        assert!((m.egg.get() - 0.06).abs() < 0.001);
        m.previous = Some((LandscapeId::Wulin, m.crop.get()));
        m.fade.set(0.0);
        m.running.set(false);
        assert!(m.tick(322.0));
        assert!(m.previous.is_none());
        assert_eq!(m.fade.get(), 1.0);
        m.running.set(true);
        m.tick(423.0);
        assert!(m.cinema());
        assert!((m.egg.get() - 0.06).abs() < 0.001);
        let mut exits = 0;
        for i in 1..=111 {
            exits += usize::from(m.tick(423.0 + i as f64 * 0.05));
        }
        assert_eq!(exits, 1);
        assert!(!m.cinema());
        m.stop();
        assert!(m.egg.get() > 7.4);
    }

    #[test]
    fn scenery_landmarks_map_to_actual_art() {
        let mut m = Scenery::default();
        for id in LandscapeId::ALL_SCENES {
            let art = id.scene().unwrap();
            assert_eq!(LandscapeId::from_str_id(id.id_str()), id);
            assert_eq!(&art.preview[8..12], b"WEBP");
            assert_eq!(&art.artwork[8..12], b"WEBP");
            for [w, h] in [[640.0,480.0],[1280.0,820.0],[1920.0,1080.0],[2560.0,1080.0]] {
                m.last = id;
                m.viewport.set([w,h]);
                for drawer in [false, true] {
                    let crop = framing(id, [w,h], drawer);
                    m.crop.set(crop);
                    let [sx, sy, x, y] = crop;
                    let [u,v,_] = art.hotspot;
                    let px = (u-x)*w/sx;
                    let py = (v-y)*h/sy;
                    assert!((0.0..w).contains(&px) && (0.0..h).contains(&py), "{id:?}: {px}, {py}");
                    if drawer && id.game().is_some() && id != LandscapeId::Unity {
                        assert!(px < w-DRAWER);
                    }
                    m.track(px,py);
                    assert!(m.hot());
                    m.track(w*0.1,h*0.8);
                    assert!(!m.hot());
                }
            }
        }
    }
}
