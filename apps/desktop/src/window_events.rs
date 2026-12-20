//! 环境变化没有业务回执。表面损坏时仅请求 OMP 重建，不重放输入。
use super::*;

impl Surface {
    pub(super) fn window_event(&self, event: &Value, grant: &Value) -> bool {
        match event["ev"].as_str() {
            Some("resize") => matches!(event["cols"].as_u64(), Some(1..=65535)),
            Some("visible") => event["visible"].is_boolean(),
            Some("focus")
                if !self.suspended
                    && grant["approval"] == ""
                    && !self.blocking_panel()
                    && !self.has_hotkeys_sheet()
                    && !self.has_history_picker() =>
            {
                event["id"]
                    .as_str()
                    .and_then(|id| self.nodes.get(id))
                    .is_some_and(|node| {
                        node.data["k"] == "editor"
                            && node.data["p"]["sendable"] == true
                            && self.interactive(node)
                    })
            }
            _ => false,
        }
    }
}

impl Wire {
    /// 只接受最近一次发布的表面丢失通知。任何旧授权、旧序号或自选 id 都不能销毁当前树。
    pub(crate) fn viewport_lost(
        &mut self,
        intent: &Value,
        grant: &Value,
        input: &mut impl Write,
    ) -> io::Result<bool> {
        let event = &intent["event"];
        let Some(current) = self.surface() else {
            return Ok(false);
        };
        if self.published.is_none()
            || self.published != intent["seq"].as_u64()
            || grant != &intent["binding"]
            || intent["window"] != "main"
            || grant["window"] != "main"
            || *event != json!({"ev":"gone","sf":current.id,"ids":[current.id]})
        {
            return Ok(false);
        }
        let Some(header) = bound_header("e", grant) else {
            return Ok(false);
        };
        packet(input, &header, event)?;
        let current = self.surfaces.pop().unwrap();
        self.lost.push(current.id);
        self.reset_view();
        Ok(true)
    }

    /// 帧可能在一次读取中途失败。丢弃尚未确认的片段与所有可能已部分更新的挂载树。
    pub(crate) fn discard_broken_frames(
        &mut self,
        grant: &Value,
        input: &mut impl Write,
    ) -> io::Result<()> {
        let header = bound_header("e", grant).ok_or_else(malformed)?;
        if self.surfaces.is_empty() || !self.lost.is_empty() || grant["window"] != "main" {
            return Err(malformed());
        }
        self.chunks.clear();
        self.pending.clear();
        self.reset_view();
        for surface in self.surfaces.drain(..) {
            let id = surface.id;
            packet(
                input,
                &header,
                &json!({"ev":"error","sf":id,"msg":format!("unknown surface {id}")}),
            )?;
            self.lost.push(id);
        }
        Ok(())
    }
}
