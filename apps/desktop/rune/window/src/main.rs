//! 离屏和原生构建分离。只有原生构建能显式打开窗口。
#![cfg_attr(
    all(windows, feature = "native", not(feature = "snapshot")),
    windows_subsystem = "windows"
)]
mod controls;
#[cfg(all(test, feature = "snapshot"))]
mod controls_tests;
mod conversation;
mod dock;
mod editor_ops;
#[cfg(feature = "snapshot")]
mod heavy;
#[cfg(feature = "native")]
mod live;
#[cfg(feature = "native")]
#[path = "../../../src/surface.rs"]
mod mounted;
mod resource;
#[cfg(all(test, feature = "snapshot"))]
mod scale_tests;
mod scenery;
mod shell;
mod skin;

#[cfg(feature = "snapshot")]
use rune::{AppSpec, Env, Runtime};
use rune::{Color, Cx, El, TextEdit, TextStyle, text};
use rune_conversation::{Pick, replay::Page};
use serde_json::Value;
use std::{cell::RefCell, rc::Rc};
#[cfg(feature = "snapshot")]
use std::{env, fs, path::PathBuf};

/// 点击时确定发送还是调用已挂载动作。后到的表面更新不能把停止事件变成一条消息。
#[derive(Debug, PartialEq)]
enum Intent {
    #[cfg(feature = "native")]
    Panel(mounted::mounted_panel::PanelAction),
    #[cfg(feature = "native")]
    Queue(live::queue::Action),
    #[cfg(feature = "native")]
    Usage(u64),
    #[cfg(feature = "native")]
    Side(live::side::Action),
    #[cfg(feature = "native")]
    Paste(dock::paste::Action),
    #[cfg(feature = "native")]
    Messages {
        before: Option<String>,
        limit: u32,
    },
    #[cfg(feature = "native")]
    Raw(String),
    Send(String),
    SendWithFiles(String, Vec<String>),
    Complete(String, String),
    Activate(String, String),
    Action(&'static str, String),
    ActionValue(&'static str, String, String),
}

#[derive(Default)]
struct State {
    ui: shell::Ui,
    scenery: scenery::Scene,
    controls: controls::Controls,
    #[cfg(feature = "native")]
    live: live::Session,
    #[cfg(feature = "native")]
    pub(crate) paste: dock::paste::View,
    sample: Value,
    page: Option<Rc<RefCell<Page>>>,
    choice: Pick,
    draft: TextEdit,
    query: TextEdit,
    intent: Option<Intent>,
    far: bool,
    read_only: bool,
    show_approval: bool,
}

#[cfg(feature = "snapshot")]
impl State {
    fn sample() -> Self {
        let path = env::var_os("OMP_SAMPLE").expect("缺少离屏对话样本");
        let sample: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        let page = env::var_os("OMP_W2")
            .filter(|_| env::var_os("OMP_CLICK").is_none())
            .map(|path| {
                Rc::new(RefCell::new(
                    Page::read(&PathBuf::from(path), |_| {}).unwrap(),
                ))
            });
        Self {
            sample,
            page,
            read_only: env::var_os("OMP_READ_ONLY").is_some(),
            show_approval: env::var_os("OMP_APPROVAL").is_some(),
            ..Self::default()
        }
    }
}

fn label(content: impl Into<String>, size: f32, weight: f32, color: u32) -> El {
    text(content.into())
        .font(TextStyle::new(size, weight))
        .color(Color::srgb(color))
}

fn view(s: &State, cx: &mut Cx<State>) -> El {
    cx.press_cursor(rune::Cursor::Pointer);
    cx.disabled_cursor(rune::Cursor::NotAllowed);
    #[cfg(feature = "native")]
    if let Some(page) = s.live.guide {
        return page.view();
    }
    #[cfg(feature = "native")]
    if !s.live.resources.is_empty() {
        return s.live.resources.view();
    }
    shell::view(s, cx)
}

/// 无窗口 Runtime 实际分派鼠标按下和释放，输出原动作标识，绝不自行执行写入。
#[cfg(feature = "snapshot")]
fn click(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("未挂载 {key}"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    for _ in 0..3 {
        rt.frame(1.0 / 60.0);
    }
}

#[cfg(feature = "snapshot")]
fn drive(path: PathBuf) {
    let env = Env {
        system_dark: false,
        scale: 1.0,
    };
    let mut rt = Runtime::new(State::sample(), view, (960.0, 760.0), env);
    rt.frame(0.0);
    if env::var_os("OMP_W2").is_some() {
        conversation::exercise(&mut rt);
        return;
    }
    if !rt.state.show_approval {
        if let Ok(text) = env::var("OMP_DRAFT") {
            click(&mut rt, "editor");
            rt.paste(text.clone());
            rt.frame(0.0);
            assert!(rt.state.intent.is_none());
            if env::var_os("OMP_BUTTON").is_some() {
                click(&mut rt, "send");
            } else {
                rt.key(rune::KeyEvent {
                    key: rune::Key::Enter,
                    mods: rune::Mods::NONE,
                });
                rt.frame(0.0);
            }
            let Some(Intent::Send(intent)) = rt.state.intent else {
                panic!("未提交编辑框文本")
            };
            assert_eq!(intent, text);
            fs::write(path, intent).unwrap();
            return;
        }
        dock::exercise(&mut rt);
        return;
    }
    click(&mut rt, "deny");
    assert!(rt.state.intent.is_none());
    if rt.state.read_only {
        assert_eq!(rt.state.choice.selected, None);
    } else {
        assert_eq!(rt.state.choice.selected, Some(1));
        click(&mut rt, "submit");
        let Some(Intent::Action("deny", id)) = rt.state.intent else {
            panic!("未拒绝审批")
        };
        assert_eq!(id, rt.state.sample["actions"]["deny"].as_str().unwrap());
        fs::write(path, id).unwrap();
    }
}

fn main() {
    #[cfg(feature = "native")]
    if std::env::args().nth(1).as_deref() == Some("--native") {
        return live::run();
    }
    #[cfg(feature = "snapshot")]
    return snapshot();
    #[cfg(not(feature = "snapshot"))]
    {
        eprintln!("请用原生验证入口启动。");
        std::process::exit(2);
    }
}

#[cfg(feature = "snapshot")]
fn snapshot() {
    if let Some(source) = env::var_os("OMP_W3") {
        let out = env::var_os("OMP_SNAPSHOT").expect("缺少大资源输出目录");
        return heavy::check(&PathBuf::from(source), &PathBuf::from(out));
    }
    if let Some(output) = env::var_os("OMP_CLICK") {
        return drive(output.into());
    }
    // headless 特性没有启用命令行参数解析，不能经普通窗口入口请求截图。
    let output = env::var_os("OMP_SNAPSHOT").expect("只允许离屏运行");
    let spec = AppSpec::without_init("omp-bot", (960.0, 760.0), view);
    let app = skin::app(spec, State::sample);
    let scale = if env::var_os("OMP_LARGE").is_some() {
        1.5
    } else {
        1.0
    };
    let config = rune::tooling::headless::HeadlessStepperConfig::default()
        .dark(false)
        .scale(scale);
    let mut stepper = app.headless_stepper(config).expect("创建离屏绘制器");
    for _ in 0..3 {
        stepper.step_frame().unwrap();
    }
    if stepper.state().page.is_some() {
        stepper.runtime_mut().update(|s, tx| {
            s.query = TextEdit::new("消息 05000");
            tx.scroll_center_in_instant("stream", "m5000");
        });
        for _ in 0..8 {
            stepper.step_frame().unwrap();
        }
    }
    let (frame, _) = stepper.step_and_read_rgba().expect("读取离屏帧");
    let png = rune::encode_png_rgba8(frame.width, frame.height, &frame.bytes).unwrap();
    fs::write(output, png).unwrap();
    stepper.finish().unwrap();
}
