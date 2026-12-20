//! 单对话视图的输入与阅读规则。只输出意图，授权核验、执行和结果均由原宿主负责。
pub mod replay;

/// 输入事件来自当前获得焦点的控件。保留 dev 中对合成确认键和长按的处理。
#[derive(Default)]
pub struct Key {
    pub composing: bool,
    pub code_229: bool,
    pub handled: bool,
    pub shift: bool,
    pub alt: bool,
    pub control_or_meta: bool,
    pub repeated: bool,
}

/// 编辑器只在偏好匹配且可写时消费提交动作。
#[derive(Debug, PartialEq)]
pub enum Action {
    Submit,
    Stop,
    Consume,
    Native,
}

/// 对照 dev 的 composer/send-key.ts。停止只作用于当前允许中断的目标。
pub fn composer(
    key: &str,
    event: &Key,
    ctrl_enter: bool,
    allowed: bool,
    stop: bool,
    local_escape: bool,
) -> Action {
    if event.handled || event.composing || event.code_229 {
        return Action::Native;
    }
    if key == "Enter" && !event.shift && !event.alt && event.control_or_meta == ctrl_enter {
        if allowed && !event.repeated && !stop {
            return Action::Submit;
        }
        return Action::Consume;
    }
    if key == "Escape" && local_escape && stop && allowed {
        return if event.repeated {
            Action::Consume
        } else {
            Action::Stop
        };
    }
    Action::Native
}

/// 选择属于一次挂载。跟随控件销毁，不能跨请求保存选中项或绑定。
#[derive(Default)]
pub struct Pick {
    pub selected: Option<usize>,
    pub folded: bool,
}

impl Pick {
    /// 选项必须来自当前 OMP 控件。输入法和组合键不会抢走焦点。
    pub fn key(&mut self, key: &str, event: &Key, choices: usize, writable: bool) -> Option<usize> {
        if event.handled || event.composing || event.code_229 || event.control_or_meta || event.alt
        {
            return None;
        }
        if key == "Escape" {
            self.folded = true;
        }
        if !writable || self.folded || event.repeated {
            return None;
        }
        if key == "Enter" && !event.shift {
            return self.selected.filter(|i| *i < choices);
        }
        if let [n @ b'1'..=b'9'] = key.as_bytes() {
            let index = (n - b'1') as usize;
            if index < choices {
                self.selected = Some(index);
            }
        }
        None
    }
}

/// 对话滚动区域距底 5 像素内保持跟随，上翻后追加和改写都保留原锚点。
pub fn follows(distance: f32) -> bool {
    distance <= 5.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn composer_respects_target_and_ime() {
        let mut k = Key::default();
        let submit = |k: &Key, preference| composer("Enter", k, preference, true, false, false);
        assert_eq!(submit(&k, false), Action::Submit);
        assert_eq!(submit(&k, true), Action::Native);
        assert_eq!(
            composer("Enter", &k, false, false, false, false),
            Action::Consume
        );
        k.control_or_meta = true;
        assert_eq!(submit(&k, true), Action::Submit);
        for blocked in [
            Key {
                shift: true,
                ..Key::default()
            },
            Key {
                alt: true,
                ..Key::default()
            },
            Key {
                composing: true,
                ..Key::default()
            },
            Key {
                code_229: true,
                ..Key::default()
            },
            Key {
                handled: true,
                ..Key::default()
            },
        ] {
            assert_eq!(submit(&blocked, false), Action::Native);
        }
        k.repeated = true;
        assert_eq!(submit(&k, true), Action::Consume);
        assert_eq!(
            composer("Escape", &k, true, true, true, true),
            Action::Consume
        );
        k.repeated = false;
        assert_eq!(composer("Escape", &k, true, true, true, true), Action::Stop);
        assert_eq!(
            composer("Escape", &k, true, true, true, false),
            Action::Native
        );
        assert_eq!(
            composer("Enter", &k, true, true, true, false),
            Action::Consume
        );
    }

    #[test]
    fn pick_needs_a_separate_submit() {
        let mut p = Pick::default();
        let k = Key::default();
        assert_eq!(p.key("2", &k, 2, true), None);
        assert_eq!(p.key("Enter", &k, 2, false), None);
        assert_eq!(p.key("Enter", &k, 1, true), None);
        assert_eq!(p.key("Enter", &k, 2, true), Some(1));
        p.key("Escape", &k, 2, true);
        assert!(p.folded);
        assert_eq!(p.key("Enter", &k, 2, true), None);
        assert_eq!(Pick::default().key("Enter", &k, 2, true), None);
        assert!(follows(5.0) && !follows(5.1));
    }
}
