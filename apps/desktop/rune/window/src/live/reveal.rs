//! 启动时主窗口保持隐藏，直到界面已经可操作或必须展示只读结果。
use crate::State;
use rune::AppHandle;

/// 已配置路径要等绑定完成且输入器可编辑；无密钥首启和失败提示需要用户看见窗口。
pub(super) fn ready(s: &State) -> bool {
    if !s.live.is_client() || s.live.key != "main" {
        return false;
    }
    if s.live.setup.is_some() || (s.live.attached() && !s.read_only) {
        return true;
    }
    matches!(s.live.note(), Some(text) if text != "正在连接本地 OMP…")
}

/// 只在首次达到可展示状态时打开主窗口，之后的隐藏仍由原有 `show`/`hide` 处理。
pub(super) fn after_update(s: &mut State, handle: &AppHandle<State>) {
    if s.live.is_revealed() || std::env::var_os("OMP_HEADLESS").is_some() || !ready(s) {
        return;
    }
    s.live.mark_revealed();
    if !handle.is_visible() {
        handle.open();
    }
}

#[cfg(all(test, feature = "snapshot"))]
mod tests {
    use super::ready;
    use crate::{State, live::Session};
    use rune::{AppSpec, tooling::headless::HeadlessStepperConfig};
    use serde_json::json;

    fn client() -> State {
        State {
            live: Session {
                origin: crate::live::Origin::Client,
                key: "main",
                ..Default::default()
            },
            read_only: true,
            ..Default::default()
        }
    }

    #[test]
    fn startup_stays_hidden_until_the_editor_can_accept_input() {
        let mut state = client();
        assert!(!ready(&state));
        state.live.binding = json!({"root":"r"});
        assert!(!ready(&state));
        state.read_only = false;
        assert!(ready(&state));
    }

    #[test]
    fn setup_and_timeout_reveal_the_existing_readonly_window() {
        let spec = AppSpec::without_init("omp-bot", (960., 760.), crate::view);
        let mut app = crate::skin::app(spec, client)
            .headless_stepper(HeadlessStepperConfig::default().dark(true))
            .unwrap();
        app.runtime_mut().update(|s, tx| {
            crate::shell::setup::receive(s, tx, &json!({"op":"notice","setup":true}));
            assert!(ready(s));
        });

        let mut failed = client();
        failed.live.notify("等待 OMP 超时，重开后请先核对历史。");
        assert!(ready(&failed));
        assert_eq!(
            failed.live.note(),
            Some("等待 OMP 超时，重开后请先核对历史。")
        );
    }
}
