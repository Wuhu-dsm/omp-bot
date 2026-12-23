//! 首次启动与取消登录的受限复验。只把当前原生页允许的继续或取消交回上游。
use super::{State, emit};
use crate::label;
use rune::{Color, El, Key, col, row};
use serde_json::{Value, json};

#[derive(Clone, Copy)]
pub(crate) struct Guide {
    title: &'static str,
    detail: &'static str,
    next: Option<&'static str>,
    dismiss: Option<&'static str>,
}

impl Guide {
    pub(super) fn from_surface(nodes: &[Value]) -> Self {
        let scene = |part: &str| {
            nodes
                .iter()
                .any(|v| v["id"].as_str().is_some_and(|id| id.ends_with(part)))
        };
        if nodes
            .iter()
            .any(|v| v["p"]["role"] == "omp.setup.splash" && v["p"]["actions"]["click"] == "skip")
        {
            Self {
                title: "欢迎使用 omp-bot",
                detail: "配置模型连接后即可开始对话。",
                next: Some("继续"),
                dismiss: None,
            }
        } else if scene("body:providers") {
            Self {
                title: "选择模型供应商",
                detail: "可稍后登录账号。",
                next: None,
                dismiss: Some("暂时跳过"),
            }
        } else if scene("body:model") {
            let available = nodes
                .iter()
                .any(|v| v["k"] == "picker" && v["p"].to_string().contains("fake/fake-model"));
            Self {
                title: "默认模型",
                detail: if available {
                    "fake/fake-model"
                } else {
                    "尚未配置模型"
                },
                next: available.then_some("使用此模型"),
                dismiss: Some("暂时跳过"),
            }
        } else if scene("body:auto-update") {
            Self {
                title: "自动更新",
                detail: "沿用 OMP 当前设置。",
                next: None,
                dismiss: Some("暂时跳过"),
            }
        } else {
            assert!(nodes.iter().any(|v| v["k"] == "picker"));
            Self {
                title: "登录供应商账号",
                detail: "取消后回到对话，本次不会保存凭据。",
                next: None,
                dismiss: Some("取消登录"),
            }
        }
    }

    fn respond(s: &mut State, key: &str) {
        let Some(current) = s.live.guide else { return };
        if s.live.is_awaiting()
            || (key == "\r" && current.next.is_none())
            || (key == "\u{1b}" && current.dismiss.is_none())
        {
            return;
        }
        s.live.set_awaiting();
        emit(
            json!({"kind":"guide","window":s.live.key,"tag":s.live.tag,"sf":s.live.surface,"key":key}),
        );
    }

    pub(crate) fn view(self) -> El {
        let mut buttons = row().gap(14.).center_y();
        for (name, caption, key, color) in [
            ("skip", self.dismiss, "\u{1b}", 0x596179),
            ("next", self.next, "\r", 0x403b6e),
        ] {
            if let Some(title) = caption {
                buttons = buttons.child(
                    row()
                        .key(name)
                        .px(18.)
                        .py(11.)
                        .center()
                        .radius(19.)
                        .fill(Color::srgb(color))
                        .child(label(title, 15., 600., 0xffffff))
                        .on_press(move |s: &mut State| Self::respond(s, key)),
                );
            }
        }
        let card = col()
            .w(480.)
            .gap(20.)
            .padding(28.)
            .radius(20.)
            .border(1., Color::srgb(0xdde2ec))
            .fill(Color::WHITE)
            .child(label(self.title, 21., 650., 0x1c202f))
            .child(label(self.detail, 15., 400., 0x62687c))
            .child(buttons);
        col()
            .key("guide")
            .w_full()
            .h_full()
            .center()
            .fill(Color::srgb(0xf8f9fb))
            .focusable(true)
            .on_mount(|_: &mut State, tx: &mut rune::Tx| tx.focus("guide", false))
            .on_key_preview(|s: &mut State, ev, tx| {
                if tx.key_repeat() {
                    return false;
                }
                let key = match ev.key {
                    Key::Enter => "\r",
                    Key::Escape => "\u{1b}",
                    _ => return false,
                };
                Self::respond(s, key);
                true
            })
            .child(card)
    }
}
