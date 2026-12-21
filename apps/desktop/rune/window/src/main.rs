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
#[cfg_attr(not(feature = "native"), allow(dead_code))]
#[path = "../../../src/surface.rs"]
mod mounted;
#[cfg(feature = "test-harness")]
mod resource;
#[cfg(all(test, feature = "snapshot"))]
mod scale_tests;
mod scenery;
mod shell;
mod skin;

#[cfg(feature = "snapshot")]
use rune::{AppSpec, Env, Runtime};
use rune::{Color, Cx, El, TextEdit, TextStyle, text};
use rune_conversation::Pick;
#[cfg(feature = "snapshot")]
use rune_conversation::replay::Page;
#[cfg(feature = "snapshot")]
use serde_json::Value;
#[cfg(feature = "snapshot")]
use std::{cell::RefCell, env, fs, path::PathBuf, rc::Rc};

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
    #[cfg(feature = "snapshot")]
    sample: Value,
    #[cfg(feature = "snapshot")]
    page: Option<Rc<RefCell<Page>>>,
    choice: Pick,
    draft: TextEdit,
    #[cfg(feature = "snapshot")]
    query: TextEdit,
    intent: Option<Intent>,
    #[cfg(feature = "snapshot")]
    far: bool,
    read_only: bool,
    show_approval: bool,
}

impl State {
    pub(crate) fn has_page(&self) -> bool {
        #[cfg(feature = "snapshot")]
        {
            self.page.is_some()
        }
        #[cfg(not(feature = "snapshot"))]
        {
            false
        }
    }

    pub(crate) fn is_far(&self) -> bool {
        #[cfg(feature = "snapshot")]
        {
            self.far
        }
        #[cfg(not(feature = "snapshot"))]
        {
            false
        }
    }

    #[cfg(feature = "native")]
    pub(crate) fn action_target(&self, name: &str) -> Option<&str> {
        if self.live.attached() {
            return self.live.meta.actions.get(name).map(String::as_str);
        }
        #[cfg(feature = "snapshot")]
        {
            if let Some(target) = self.live.meta.actions.get(name) {
                return Some(target.as_str());
            }
            return self.sample["actions"][name].as_str();
        }
        #[cfg(not(feature = "snapshot"))]
        self.live.meta.actions.get(name).map(String::as_str)
    }

    #[cfg(not(feature = "native"))]
    pub(crate) fn action_target(&self, name: &str) -> Option<&str> {
        #[cfg(feature = "snapshot")]
        {
            return self.sample["actions"][name].as_str();
        }
        #[cfg(not(feature = "snapshot"))]
        {
            let _ = name;
            None
        }
    }

    pub(crate) fn stop_blocked(&self) -> bool {
        #[cfg(feature = "native")]
        if self.live.attached() {
            return self.live.meta.stop_blocked;
        }
        #[cfg(feature = "native")]
        if self.live.meta.stop_blocked {
            return true;
        }
        #[cfg(feature = "snapshot")]
        if self.sample["stop_blocked"] == true {
            return true;
        }
        false
    }

    pub(crate) fn model_blocked(&self) -> bool {
        #[cfg(feature = "native")]
        if self.live.attached() {
            return self.live.meta.model_blocked;
        }
        #[cfg(feature = "native")]
        if self.live.meta.model_blocked {
            return true;
        }
        #[cfg(feature = "snapshot")]
        if self.sample["model_blocked"] == true {
            return true;
        }
        false
    }

    pub(crate) fn model_effort(&self) -> Option<&str> {
        #[cfg(feature = "native")]
        if self.live.attached() {
            return self.live.meta.model_effort.as_deref();
        }
        #[cfg(feature = "native")]
        if let Some(level) = self.live.meta.model_effort.as_deref() {
            return Some(level);
        }
        #[cfg(feature = "snapshot")]
        if let Some(level) = self.sample["model_effort"].as_str() {
            return Some(level);
        }
        None
    }

    pub(crate) fn approval_prompt(&self) -> Option<&str> {
        #[cfg(feature = "native")]
        if self.live.attached() {
            return self.live.meta.approval_prompt.as_deref();
        }
        #[cfg(feature = "native")]
        if let Some(prompt) = self.live.meta.approval_prompt.as_deref() {
            return Some(prompt);
        }
        #[cfg(feature = "snapshot")]
        if let Some(prompt) = self.sample["prompt"].as_str() {
            return Some(prompt);
        }
        None
    }

    pub(crate) fn approval_file(&self) -> Option<&str> {
        #[cfg(feature = "native")]
        if self.live.attached() {
            return self.live.meta.approval_file.as_deref();
        }
        #[cfg(feature = "native")]
        if let Some(file) = self.live.meta.approval_file.as_deref() {
            return Some(file);
        }
        #[cfg(feature = "snapshot")]
        if let Some(file) = self.sample["file"].as_str() {
            return Some(file);
        }
        None
    }

    pub(crate) fn set_far(&mut self, far: bool) -> bool {
        #[cfg(feature = "snapshot")]
        {
            std::mem::replace(&mut self.far, far) != far
        }
        #[cfg(not(feature = "snapshot"))]
        {
            let _ = far;
            false
        }
    }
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
    #[cfg(all(feature = "native", feature = "test-harness"))]
    if let Some(page) = s.live.guide {
        return page.view();
    }
    #[cfg(all(feature = "native", feature = "test-harness"))]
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
