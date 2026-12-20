//! Rune 和管道共用当前 TSP 节点的操作。只接锁定版组件的回调，不根据可见文案猜动作。
use super::{Node, Surface};
use serde_json::{Value, json};

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum PanelControl {
    Toggle { collapsed: bool },
    Details { expanded: bool },
    Dismiss,
    Resume,
    Cancel,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct PanelAction {
    pub(crate) id: String,
    pub(crate) control: PanelControl,
}

impl PanelAction {
    pub(crate) fn event(&self, sf: &str) -> Value {
        use PanelControl::*;
        let act = match self.control {
            Toggle { collapsed } => {
                return json!({"ev":"toggle","sf":sf,"id":self.id,"collapsed":!collapsed});
            }
            Details { .. } => "details",
            Dismiss => "dismiss",
            Resume => "resume",
            Cancel => "cancel",
        };
        json!({"ev":"action","sf":sf,"id":self.id,"act":act})
    }
}

impl Surface {
    pub(crate) fn panel_parent(&self, node: &Node) -> Option<&Node> {
        self.nodes.get(node.data["parent"].as_str()?)
    }

    fn interactive(&self, node: &Node) -> bool {
        let mut current = Some(node);
        while let Some(entry) = current {
            let p = &entry.data["p"];
            if p["hidden"] == true || p["disabled"] == true || p["readonly"] == true {
                return false;
            }
            current = self.panel_parent(entry);
        }
        true
    }

    /// 命令等待及全局暂停只接受各自的退出操作。其余会话输入须等 OMP 撤下遮罩。
    pub(crate) fn blocking_panel(&self) -> bool {
        self.nodes.values().any(|node| {
            matches!(
                node.data["p"]["role"].as_str(),
                Some("omp.hook.loader" | "omp.overlay.pause")
            ) && self.interactive(node)
        })
    }

    pub(crate) fn panel_action(&self, id: &str) -> Option<PanelAction> {
        use PanelControl::*;
        let node = self.nodes.get(id)?;
        if self.suspended || !self.interactive(node) {
            return None;
        }
        let p = &node.data["p"];
        let parent = || self.panel_parent(node);
        let role = |n: &Node, role: &str| n.data["p"]["role"] == role;
        let toggle = || {
            Some(Toggle {
                collapsed: p["collapsed"].as_bool()?,
            })
        };
        let (control, owner) = match (node.data["k"].as_str()?, p["role"].as_str()?) {
            ("card", "omp.advisor") if p["collapsible"] == true => (toggle()?, None),
            ("section", "omp.skill.prompt")
                if p["collapsible"] == true && role(parent()?, "omp.skill") =>
            {
                (toggle()?, None)
            }
            // command-views.loaderView 强制传入 onAbort。回调挂在卡片上，子提示没有单独按钮。
            ("card", "omp.hook.loader") => (Cancel, Some(node)),
            ("button", "omp.btn") => {
                let parent = parent()?;
                match p["actions"]["click"].as_str()? {
                    "details" if role(parent, "omp.errorBanner") => (
                        Details {
                            expanded: parent.data["p"]["align"] == "start",
                        },
                        None,
                    ),
                    "dismiss" if role(parent, "omp.errorBanner") => (Dismiss, None),
                    "resume" if role(parent, "omp.actions") => {
                        let overlay = self.panel_parent(self.panel_parent(parent)?)?;
                        if !role(overlay, "omp.overlay.pause") || overlay.data["k"] != "overlay" {
                            return None;
                        }
                        (Resume, Some(overlay))
                    }
                    _ => return None,
                }
            }
            _ => return None,
        };
        // 在另一个独占面板下的控件仍挂载着，但不再接受点击。
        if self.nodes.values().any(|entry| {
            let p = &entry.data["p"];
            (p["modal"] == true || p["role"] == "omp.hook.loader")
                && !owner.is_some_and(|n| std::ptr::eq(n, entry))
                && self.interactive(entry)
        }) {
            return None;
        }
        Some(PanelAction {
            id: id.into(),
            control,
        })
    }
}
