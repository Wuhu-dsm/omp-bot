//! 首启只投影宿主页面。密码框和筛选词不进入编辑器、历史或设置。
use super::*;
use crate::live;
use rune::text_input;
use serde_json::json;

#[path = "setup_updates.rs"]
mod updates;

pub(crate) struct Setup {
    rev: u64,
    page: String,
    progress: Option<(u8, u8)>,
    selected: Option<&'static str>,
    names: Vec<String>,
    login: bool,
    busy: bool,
    port: Option<u16>,
    model: String,
    custom: bool,
    filter: TextEdit,
    password: TextEdit,
}

fn password() -> TextEdit {
    TextEdit::default().secure()
}

#[cfg(all(test, feature = "snapshot"))]
#[test]
fn setup_rules_track_the_mounted_wizard_and_clear_on_exit() {
    use rune::{App, AppSpec, tooling::headless::HeadlessStepperConfig};
    let spec = AppSpec::without_init("omp-bot", (960., 760.), crate::view);
    let mut e = App::new_with(spec, State::default)
        .headless_stepper(HeadlessStepperConfig::default().dark(true))
        .unwrap();
    e.runtime_mut().update(|s, tx| {
        s.live.origin = crate::live::Origin::Client;
        s.read_only = true;
        receive(s, tx, &json!({"op":"notice","setup":true}));
        show_provider(s, tx);
    });
    for (rev, page) in ["providers", "model", "updates", "ready"]
        .into_iter()
        .enumerate()
    {
        let mut msg = json!({"op":"setup","rev":rev+1,"page":page,"names":["localtest"]});
        if page == "updates" {
            msg["names"] = json!(["auto", "notify"]);
            msg["selected"] = "notify".into();
        }
        if rev < 3 {
            msg["step"] = (rev + 1).into();
            msg["steps"] = 3.into();
        }
        e.runtime_mut().update(|s, tx| receive(s, tx, &msg));
        e.step_frames(16).unwrap();
        let rt = e.runtime_mut();
        assert_eq!(rt.find("setup-progress").is_some(), rev < 3, "{page}");
        if rev < 3 {
            let mut points = Vec::new();
            for index in 0..3 {
                let (x, y) = rt.find(&format!("setup-step-{index}")).unwrap();
                points.push((x as usize, y as usize));
            }
            let (pic, _) = e.step_and_read_rgba().unwrap();
            let colors: Vec<_> = points
                .into_iter()
                .map(|(x, y)| {
                    let offset = (y * pic.width as usize + x) * 4;
                    &pic.bytes[offset..offset + 3]
                })
                .collect();
            assert!(
                colors
                    .iter()
                    .enumerate()
                    .all(|(i, c)| i == rev || *c != colors[rev]),
                "{page} {colors:?}"
            );
            if let Some(out) = std::env::var_os("OMP_PROOF") {
                let path = std::path::PathBuf::from(out).join(format!("setup-{page}.png"));
                std::fs::write(
                    path,
                    rune::encode_png_rgba8(pic.width, pic.height, &pic.bytes).unwrap(),
                )
                .unwrap();
            }
        }
        assert!(e.state().intent.is_none());
    }
    e.finish().unwrap();
}

impl Setup {
    #[cfg(feature = "snapshot")]
    pub(crate) fn status(&self) -> Value {
        json!({"rev":self.rev,"page":self.page,"progress":self.progress,"names":self.names.len(),
            "selected":self.selected,"busy":self.busy,"canLogin":self.login,"canConnect":self.accepts("connect")})
    }

    fn initial(message: &Value) -> Self {
        Self {
            rev: 0,
            page: "ready".into(),
            progress: None,
            selected: None,
            names: Vec::new(),
            login: false,
            busy: false,
            port: message["port"]
                .as_u64()
                .and_then(|n| n.try_into().ok())
                .filter(|n| *n > 0),
            model: message["model"].as_str().unwrap_or_default().to_owned(),
            custom: false,
            filter: TextEdit::default(),
            password: password(),
        }
    }

    fn active(&self) -> bool {
        self.page != "ready" || self.login
    }

    fn accepts(&self, key: &str) -> bool {
        !self.busy
            && match key {
                "begin" => self.page == "ready",
                "login" => self.page == "ready" && self.login,
                "start" => self.page == "start",
                "auto" | "notify" => self.page == "updates" && self.selected.is_some(),
                "skip" => matches!(self.page.as_str(), "providers" | "model" | "updates"),
                "cancel" => self.active(),
                "connect" => {
                    self.page == "ready"
                        && self.custom
                        && self.port.is_some()
                        && !self.password.is_composing()
                        && !self.password.text.trim().is_empty()
                        && !self.password.text.trim().contains(char::is_control)
                }
                _ => false,
            }
    }
}

pub(crate) fn receive(s: &mut State, tx: &mut Tx, message: &Value) {
    if !s.live.is_client() || s.live.attached() || !s.read_only {
        return;
    }
    if message["op"] == "notice" {
        if message["setup"] == true && s.live.setup.is_none() {
            s.live.setup = Some(Setup::initial(message));
        } else if message["setup"] != true
            && message["readonly"] == true
            && s.live.setup.take().is_some()
        {
            super::end_setup(s, tx);
        }
        return;
    }
    let (Some(view), Some(rev), Some(page)) = (
        &mut s.live.setup,
        message["rev"].as_u64(),
        message["page"].as_str(),
    ) else {
        return;
    };
    if rev <= view.rev
        || !matches!(
            page,
            "ready" | "start" | "providers" | "model" | "updates" | "loading" | "login"
        )
    {
        return;
    }
    view.rev = rev;
    view.page = page.into();
    view.progress = match (message["step"].as_u64(), message["steps"].as_u64()) {
        (Some(step), Some(steps))
            if matches!(page, "providers" | "model" | "updates")
                && steps > 1
                && steps <= u8::MAX as u64
                && (1..=steps).contains(&step) =>
        {
            Some((step as u8, steps as u8))
        }
        _ => None,
    };
    view.names = message["names"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect();
    view.login = message["canLogin"] == true;
    view.selected = updates::mounted(message);
    let choice = view.selected;
    view.password = password();
    view.filter = TextEdit::default();
    view.custom = false;
    view.busy = false;
    if visible(s) {
        tx.scroll_to_instant("settings-scroll", 0., 0.);
        tx.focus(
            match page {
                "start" => "setup-start",
                "updates" if choice == Some("notify") => "setup-notify",
                "updates" if choice == Some("auto") => "setup-auto",
                "providers" | "model" | "updates" => "setup-skip",
                "ready" => "setup-custom",
                _ => "setup-cancel",
            },
            false,
        );
    } else {
        leave(s);
    }
}

fn visible(s: &State) -> bool {
    s.ui.panel == Some(Panel::Settings)
        && s.ui.settings_page == 3
        && s.ui.search.text.trim().is_empty()
}

pub(super) fn leave(s: &mut State) {
    let Some(view) = &mut s.live.setup else {
        return;
    };
    view.password = password();
    view.filter = TextEdit::default();
    view.custom = false;
    if view.accepts("cancel") {
        send(s, "cancel");
    }
}

fn send(s: &mut State, key: &str) {
    if s.live.attached() || !s.read_only || !s.live.is_client() || (key != "cancel" && !visible(s)) {
        return;
    }
    let Some(view) = &mut s.live.setup else {
        return;
    };
    if !view.accepts(key) {
        return;
    }
    view.busy = true;
    let mut event = json!({"ev":"setup", "key":key, "rev":view.rev});
    if key == "connect" {
        event["secret"] = Value::String(view.password.text.trim().into());
    }
    view.password = password();
    live::emit(json!({"kind":"intent","window":"main","event":event}));
}

fn custom(s: &mut State, tx: &mut Tx, active: bool) {
    let Some(view) = &mut s.live.setup else {
        return;
    };
    if view.page != "ready" || view.busy {
        return;
    }
    view.password = password();
    view.custom = active;
    tx.scroll_to_instant("settings-scroll", 0., 0.);
    tx.focus(if active { "setup-key" } else { "setup-custom" }, false);
}

pub(super) fn escape(s: &mut State, tx: &mut Tx) -> bool {
    if !visible(s) {
        return false;
    }
    let Some(view) = &s.live.setup else {
        return false;
    };
    if view.filter.is_composing() {
        return false;
    }
    if view.custom && !view.busy {
        custom(s, tx, false);
        true
    } else if view.accepts("skip") {
        send(s, "skip");
        true
    } else if view.accepts("cancel") && view.page != "ready" {
        send(s, "cancel");
        true
    } else {
        false
    }
}

fn accent(s: &State) -> Color {
    Color::srgb(if s.ui.dark { 0x80b6ff } else { 0x215eb3 })
}

fn button(s: &State, id: &str, title: &str, icon: Option<&str>, primary: bool) -> El {
    let p = palette(s.ui.dark);
    let mut item = row()
        .key(id)
        .h(30.)
        .px(if primary { 12. } else { 9. })
        .gap(6.)
        .center()
        .radius(9.);
    let ink = if primary { p.cta_ink } else { p.ink };
    item = if primary {
        item.fill(accent(s))
    } else {
        item.border(1., p.border)
    };
    if let Some(name) = icon {
        item = item.child(glyph(name, 15., ink));
    }
    action(s, item, title).child(label(title, 13., 500., ink))
}

pub(super) fn welcome(s: &State, p: Palette) -> El {
    row()
        .key("notice")
        .w_full()
        .px(12.)
        .py(5.)
        .mb(6.)
        .gap(8.)
        .radius(10.)
        .center_y()
        .fill(p.popover.alpha(0.96))
        .child(
            label("连接本机模型后即可开始对话", 13., 450., p.ink)
                .grow(1.)
                .min_w(0.)
                .wrap(),
        )
        .child(
            button(s, "setup-open", "配置供应商", Some("sliders"), false).on_press(show_provider),
        )
}

impl Setup {
    fn command(&self, s: &State, id: &'static str, title: &str, primary: bool) -> El {
        let item = button(s, &format!("setup-{id}"), title, None, primary);
        if self.accepts(id) {
            item.on_press(move |s: &mut State| send(s, id))
        } else {
            item.disabled(true).cursor(Cursor::NotAllowed).opacity(0.46)
        }
    }

    pub(super) fn view(&self, s: &State, p: Palette, small: bool) -> El {
        let mut title = row()
            .w_full()
            .center_y()
            .h(if small { 29. } else { 31. })
            .child(label("供应商", if small { 19. } else { 22. }, 600., p.ink))
            .child(spacer());
        if !self.custom && self.page == "ready" && !self.busy {
            title = title.child(
                button(s, "setup-custom", "自定义供应商", Some("sliders"), false)
                    .on_press(|s: &mut State, tx: &mut Tx| custom(s, tx, true)),
            );
        }
        if !self.busy && self.page == "providers" {
            title = title.child(
                row()
                    .gap(8.)
                    .child(self.command(s, "skip", "暂时跳过", true))
                    .child(self.command(s, "cancel", "结束引导", false)),
            );
        } else if !self.busy && self.page == "login" {
            title = title.child(self.command(s, "cancel", "取消登录", false));
        }
        if !small {
            title = title.pr(36.);
        }
        let content = if self.busy {
            label("正在连接本地 OMP…", 14., 400., p.secondary)
        } else if self.custom {
            self.form(s, p)
        } else {
            self.providers(s, p)
        };
        col()
            .w_full()
            .gap(if small { 10. } else { 14. })
            .child(title)
            .child(content)
    }

    fn providers(&self, s: &State, p: Palette) -> El {
        let field = text_input(&self.filter, crate::skin::font(13., 400.))
            .key("setup-search")
            .label("搜索供应商")
            .single_line()
            .grow(1.)
            .min_w(0.)
            .shrink()
            .cursor(Cursor::Text)
            .caret_color(accent(s))
            .color(p.ink)
            .placeholder("搜索供应商", p.muted)
            .on_edit(|s: &mut State| &mut s.live.setup.as_mut().unwrap().filter);
        let search = row()
            .key("setup-filter")
            .w_full()
            .h(34.)
            .px(10.)
            .gap(8.)
            .center_y()
            .radius(9.)
            .fill(p.hover)
            .border(1., p.border)
            .child(glyph("search", 15., p.secondary))
            .child(field);
        let mut body = col().w_full().gap(8.);
        // 只反映本页 TSP 步骤和分隔线，不从页面名称推断进度。
        if let Some((current, total)) = self.progress {
            let mut line = row().key("setup-progress").w_full().gap(4.);
            for i in 0..total {
                let tone = match (i + 1).cmp(&current) {
                    std::cmp::Ordering::Less => p.active,
                    std::cmp::Ordering::Equal => accent(s),
                    std::cmp::Ordering::Greater => p.rule.alpha(0.48),
                };
                line = line.child(
                    el().key(format!("setup-step-{i}"))
                        .grow(1.)
                        .h(3.)
                        .radius(1.5)
                        .fill(tone),
                );
            }
            body = body.child(line);
        }
        let show_list = matches!(self.page.as_str(), "providers" | "login");
        if self.page == "ready" || show_list {
            body = body.child(search);
        }
        let query = self.filter.text.trim().to_lowercase();
        let (title, next) = match self.page.as_str() {
            "start" => ("欢迎使用 omp-bot", Some(("start", "继续"))),
            "model" if self.names.is_empty() => (
                "暂无可选的默认模型。跳过这一步，结束引导后可连接本机模型。",
                Some(("skip", "暂时跳过")),
            ),
            "model" => ("默认模型", Some(("skip", "暂时跳过"))),
            "updates" => ("更新偏好", Some(("skip", "暂时跳过"))),
            "providers" | "login" => ("", None),
            "loading" => ("正在加载…", None),
            _ => (
                "本机模型可通过「自定义供应商」连接。",
                Some(("begin", "开始设置")),
            ),
        };
        let mut buttons = row().key("setup-actions").w_full().flex_wrap().gap(8.);
        if let Some((id, title)) = next {
            buttons = buttons.child(self.command(s, id, title, self.selected.is_none()));
        }
        if self.login && self.page == "ready" {
            buttons = buttons.child(self.command(s, "login", "查看登录选项", false));
        }
        if self.active() && !show_list {
            buttons = buttons.child(self.command(
                s,
                "cancel",
                if self.page == "login" {
                    "取消登录"
                } else {
                    "结束引导"
                },
                false,
            ));
        }
        if !show_list {
            body = body.child(
                label(title, 14., 500., p.ink)
                    .key("setup-description")
                    .wrap(),
            );
            if let Some(selected) = self.selected {
                body = body.child(updates::choices(s, p, self.rev, selected));
            }
            body = body.child(buttons);
        }
        if self.page == "ready" {
            if "本机模型 localtest".contains(&query) {
                body = body.child(
                    action(
                        s,
                        row().key("setup-local").h(36.).px(8.).gap(8.).center_y(),
                        "连接本机模型",
                    )
                    .child(label("L", 14., 500., p.secondary).w(18.))
                    .child(label("本机模型", 13., 500., p.ink).grow(1.))
                    .child(label("API Key", 12., 400., p.secondary))
                    .child(glyph("chevron-right", 14., p.secondary))
                    .on_press(|s: &mut State, tx: &mut Tx| custom(s, tx, true)),
                );
            } else {
                body = body.child(label("没有匹配的供应商", 13., 400., p.secondary));
            }
        } else if show_list {
            let mut list = col().key("setup-options").w_full();
            let mut count = 0;
            for name in self
                .names
                .iter()
                .filter(|n| n.to_lowercase().contains(&query))
            {
                if count > 0 {
                    list = list.child(el().w_full().h(1.).fill(p.line));
                }
                let initial = name
                    .chars()
                    .next()
                    .unwrap_or_default()
                    .to_uppercase()
                    .to_string();
                list = list.child(
                    row()
                        .key(format!("setup-option-{count}"))
                        .w_full()
                        .h(36.)
                        .px(8.)
                        .gap(8.)
                        .center_y()
                        .help(name)
                        .child(
                            row()
                                .w(18.)
                                .center()
                                .child(label(initial, 14., 400., p.secondary)),
                        )
                        .child(
                            label(name, 13., 500., p.secondary)
                                .min_w(0.)
                                .grow(1.)
                                .truncate(),
                        )
                        .child(label("暂不可登录", 12., 400., p.secondary))
                        .child(glyph("chevron-right", 14., p.secondary)),
                );
                count += 1;
            }
            if count == 0 {
                list = list.child(label("没有匹配的供应商", 13., 400., p.secondary));
            }
            body = body.child(list);
        }
        body
    }

    fn form(&self, s: &State, p: Palette) -> El {
        let heading = row()
            .w_full()
            .center_y()
            .gap(8.)
            .child(
                button(s, "setup-back", "返回", Some("arrow-left"), false)
                    .on_press(|s: &mut State, tx: &mut Tx| custom(s, tx, false)),
            )
            .child(label("自定义供应商", 14., 600., p.ink));
        let name = |title| label(title, 13., 500., p.secondary).h(19.1);
        let field = |title: &str, value: &str| {
            col()
                .grow(1.)
                .w(0.)
                .min_w(0.)
                .gap(6.)
                .child(name(title.to_string()))
                .child(
                    row()
                        .w_full()
                        .h(34.)
                        .px(10.)
                        .radius(8.)
                        .center_y()
                        .fill(p.popover)
                        .border(1., p.line)
                        .child(label(value, 13., 400., p.secondary).min_w(0.).truncate()),
                )
        };
        let chip = |title: &str| {
            row()
                .h(34.)
                .px(12.)
                .radius(9.)
                .center()
                .border(1., accent(s))
                .fill(p.hover)
                .child(label(title, 13., 550., p.ink))
        };
        let unavailable = |title: &str| {
            row()
                .h(34.)
                .px(12.)
                .radius(9.)
                .center()
                .border(1., p.line)
                .fill(p.popover)
                .disabled(true)
                .cursor(Cursor::NotAllowed)
                .help("本机模型只支持 OpenAI Completions")
                .child(label(title, 13., 500., p.muted))
        };
        let input = text_input(&self.password, crate::skin::font(13., 400.))
            .key("setup-key")
            .label("API Key，仅本次使用")
            .single_line()
            .secure()
            .w_full()
            .h(34.)
            .px(10.)
            .py(7.)
            .radius(8.)
            .fill(p.popover)
            .border(1., p.line)
            .cursor(Cursor::Text)
            .caret_color(accent(s))
            .color(p.ink)
            .focus_within_ring(2., -2., accent(s))
            .placeholder("输入 API Key", p.muted)
            .on_edit(|s: &mut State| &mut s.live.setup.as_mut().unwrap().password)
            .on_submit(|s: &mut State, _| send(s, "connect"));
        let address = self.port.map_or_else(
            || "请检查本机端口".into(),
            |n| format!("http://127.0.0.1:{n}/v1"),
        );
        let mut form = col()
            .key("setup-form")
            .w_full()
            .padding(17.)
            .gap(14.5)
            .radius(12.)
            .fill(p.control.alpha(0.38))
            .border(1., p.line)
            .child(
                row()
                    .w_full()
                    .gap(12.)
                    .child(field("供应商标识", "localtest"))
                    .child(field("Base URL", &address)),
            )
            .child(
                col().w_full().gap(6.).child(name("接口格式".into())).child(
                    row()
                        .w_full()
                        .flex_wrap()
                        .gap(8.)
                        .child(unavailable("OpenAI Responses"))
                        .child(chip("OpenAI Completions"))
                        .child(unavailable("Claude")),
                ),
            )
            .child(
                col()
                    .w_full()
                    .gap(6.)
                    .child(name("API Key".into()))
                    .child(input),
            );
        if !self.model.is_empty() {
            form = form.child(row().w_full().child(field("模型 ID", &self.model)));
        }
        form = form.child(
            row()
                .w_full()
                .center_y()
                .gap(10.)
                .flex_wrap()
                .child(self.command(s, "connect", "连接", true))
                .child(label("密钥仅本次使用，关闭后清除。", 13., 400., p.secondary).wrap()),
        );
        col()
            .w_full()
            .child(heading)
            .child(row().mt(12.).h(35.).child(chip("本机模型")))
            .child(form.mt(16.))
    }
}
