use super::*;
use rune::{Cx, Env, Runtime};

fn view(scene: &Scene, _cx: &mut Cx<Scene>) -> El {
    el().size(1280., 820.)
        .child(scene.backdrop(1280., 820., true, true, false, true))
        .child(scene.receptive(el().absolute(0., 0.).size(1280., 820.)))
        .child(
            el().absolute(380., 10.)
                .size(80., 60.)
                .on_press(|s: &mut Scene| s.action("bridge")),
        )
}

#[test]
fn pointer_is_limited_to_empty_stage_and_never_activates_after_drag() {
    let mut rt = Runtime::new(
        Scene::default(),
        view,
        (1280., 820.),
        Env {
            system_dark: true,
            scale: 1.,
        },
    );
    rt.frame(0.);
    assert_eq!(
        rt.state
            .0
            .borrow()
            .pick(rt.state.0.borrow().view.world(450., 160.)),
        Some(Target::Rain)
    );
    rt.pointer_down(450., 160.);
    rt.pointer_up(450., 160.);
    rt.frame(0.);
    assert!(rt.state.0.borrow().traffic.raining);
    rt.pointer_down(420., 36.);
    rt.pointer_up(420., 36.);
    rt.frame(0.);
    assert!(rt.state.0.borrow().traffic.raining);
    assert!(rt.state.0.borrow().view.dest < 100.);
    let before = rt.state.0.borrow().view.pan;
    rt.pointer_down(450., 160.);
    rt.pointer_move(750., 160.);
    rt.frame(0.);
    assert!(rt.state.0.borrow().view.pan < before - 300.);
    rt.pointer_move(450., 160.);
    rt.pointer_up(450., 160.);
    rt.frame(0.);
    assert!(rt.state.0.borrow().traffic.raining);
    rt.pointer_down(450., 160.);
    rt.cancel_pointer();
    rt.frame(0.);
    assert!(rt.state.0.borrow().traffic.raining);
    // 点击岔路牌按牌上指示行驶，不穿透到后方房屋或地面。
    rt.state.0.borrow_mut().traffic = Traffic::default();
    rt.state.action("car");
    for _ in 0..240 {
        rt.state.0.borrow_mut().advance(1. / 60.);
    }
    let w = rt.state.0.borrow();
    assert!(w.traffic.at_fork());
    assert_eq!(w.pick(harbor::SIGNS[1]), Some(Target::Route(true)));
}

#[test]
fn camera_matches_dev_sizes_and_does_not_pan_beyond_the_scene() {
    let mut v = Camera {
        width: 1280.,
        height: 820.,
        welcome: true,
        ..Default::default()
    };
    v.project(Camera::default());
    assert!((v.screen(2172., 83.)[0] - 664.).abs() < 1.);
    let [u, y] = v.screen(2700., 907.);
    assert_eq!(v.world(u, y), [2700., 907.]);
    let prior = v;
    v.welcome = false;
    v.project(prior);
    assert!((v.screen(815., 841.)[0] - 685.).abs() < 1.);
    v.width = 3840.;
    v.project(prior);
    assert!(v.pan < 0.001);
}

#[test]
fn reduced_actions_change_static_frame_without_waiting_for_ticks() {
    let scene = Scene::default();
    let _ = scene.backdrop(960., 760., false, false, true, true);
    scene.action("bridge");
    scene.action("rain");
    let _ = scene.backdrop(960., 760., false, false, true, true);
    {
        let world = scene.0.borrow();
        assert_eq!(
            (
                world.traffic.lift,
                world.traffic.gate,
                world.traffic.boat,
                world.traffic.rain
            ),
            (1., 1., 2., 1.)
        );
        assert_eq!(world.view.pan, world.view.dest);
        assert_eq!(world.time, 0.);
    }
    scene.action("bridge");
    scene.action("rain");
    let world = scene.0.borrow();
    assert_eq!(
        (
            world.traffic.lift,
            world.traffic.gate,
            world.traffic.boat,
            world.traffic.rain
        ),
        (0., 0., 4., 0.)
    );
}

#[test]
fn clock_tracks_focus_and_stops_waking_for_reduced_motion() {
    let mut rt = Runtime::new(
        Scene::default(),
        |_, _| el(),
        (100., 100.),
        Env {
            system_dark: true,
            scale: 1.,
        },
    );
    rt.frame(0.);
    for (active, reduced, moves) in [
        (true, false, true),
        (false, false, false),
        (true, true, false),
        (true, false, true),
    ] {
        rt.state.focused(active);
        rt.state.0.borrow_mut().view.reduced = reduced;
        let before = rt.state.0.borrow().time;
        rt.update(|s, tx| {
            s.tick(tx);
        });
        rt.frame(0.06);
        rt.update(|s, tx| {
            s.tick(tx);
        });
        assert_eq!(rt.state.0.borrow().time > before, moves);
    }
}

#[test]
fn idle_welcome_pi_syncs_to_30fps_and_hover_uses_60fps() {
    let mut rt = Runtime::new(
        Scene::default(),
        |s, _| s.sculpture(316., true, false),
        (400., 300.),
        Env {
            system_dark: true,
            scale: 1.,
        },
    );
    rt.frame(0.);
    rt.state.0.borrow_mut().view.welcome = true;
    rt.state.0.borrow_mut().view.reduced = false;
    rt.state.focused(true);
    let sig = |rt: &Runtime<Scene>| rt.state.0.borrow().pi.as_ref().unwrap().signature();
    rt.update(|s, tx| {
        s.tick(tx);
    });
    let s0 = sig(&rt);
    rt.frame(1. / 60.);
    rt.update(|s, tx| {
        s.tick(tx);
    });
    assert_eq!(sig(&rt), s0, "空闲 π 不应在 1/60s 单独刷新");
    rt.frame(1. / 60.);
    rt.update(|s, tx| {
        s.tick(tx);
    });
    let s1 = sig(&rt);
    assert_ne!(s1, s0, "空闲 π 应在 1/30s 随背景刷新");
    rt.state.0.borrow_mut().pi.as_mut().unwrap().mouse = Some([270., 90.]);
    rt.frame(1. / 60.);
    rt.update(|s, tx| {
        s.tick(tx);
    });
    assert_ne!(sig(&rt), s1, "悬停 π 应保持 60 fps 刷新");
}
