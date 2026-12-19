//! W3 和 W4 共用同一套原生文本与图像控件，只在挂载期间持有呈现所需的资源。
use crate::label;
use rune::{Color, El, GrowthSpec, Image, ImageCache, ScrollSpec, col, el, row};
use rune_conversation::replay::Page;
use std::{fs, io, ops::Range, path::Path, sync::Arc};

struct Lines {
    text: String,
    ranges: Vec<Range<usize>>,
}

impl Lines {
    /// 一份原文，按 UTF-8 边界记录行范围，不为未挂载的行分配字符串。
    fn new(text: String) -> Self {
        let mut offset = 0;
        let ranges = text
            .split_inclusive('\n')
            .map(|line| {
                let start = offset;
                offset += line.len();
                start..offset
            })
            .collect();
        Self { text, ranges }
    }

    fn row(&self, index: usize) -> El {
        let content = self.text[self.ranges[index].clone()].trim_end_matches('\n');
        let color = match content.as_bytes().first() {
            Some(b'+') => 0x147550,
            Some(b'-') => 0xaa3447,
            _ => 0x2b3241,
        };
        row()
            .h(22.)
            .w_full()
            .gap(14.)
            .center_y()
            .child(label((index + 1).to_string(), 12., 400., 0x858b99).w(55.))
            .child(label(content, 14., 400., color).selectable(true))
    }

    fn block(self: &Arc<Self>, kind: &'static str, combined: bool) -> El {
        let text = self.clone();
        let rows = col()
            .w_full()
            .key(format!("{kind}-rows"))
            .growth(GrowthSpec::default())
            .virtual_rows_erased(
                self.ranges.len(),
                22.,
                move |_, i| format!("{kind}-{i}").into(),
                move |_, i| text.row(i),
            )
            .virtual_rows_version(kind);
        let block = col()
            .key(format!("{kind}-block"))
            .w_full()
            .scroll(ScrollSpec::default())
            .child(rows);
        if combined {
            block.h(440.)
        } else {
            block.grow(1.).min_h(0.)
        }
    }
}

#[derive(Default)]
pub(crate) struct Resources {
    code: Option<Arc<Lines>>,
    diff: Option<Arc<Lines>>,
    images: Vec<Image>,
}

fn invalid(reason: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, reason)
}

impl Resources {
    /// 在工作线程加载冻结轨迹，成功后整份移入窗口。失败不替换上一份完整视图。
    pub(crate) fn load(&mut self, root: &Path, kind: &str) -> io::Result<()> {
        let single = ["image-1", "image-2", "image-3", "image-4"]
            .iter()
            .position(|item| *item == kind);
        if single.is_none() && !matches!(kind, "code" | "diff" | "images" | "all") {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "未知资源场景"));
        }
        let mut page = Page::read(&root.join("W3.jsonl"), |_| {})?;
        let [code, diff, images @ ..] = page.rows.as_mut_slice() else {
            return Err(invalid("缺少 W3 文本"));
        };
        if page.frame != 14
            || code.kind != "code"
            || diff.kind != "diff"
            || code.text.len() != 1_048_576
            || diff.text.len() != 97_793
            || images.len() != 4
            || images.iter().any(|r| r.kind != "image")
        {
            return Err(invalid("W3 内容与冻结清单不一致"));
        }
        let mut next = Self::default();
        if matches!(kind, "code" | "all") {
            next.code = Some(Arc::new(Lines::new(std::mem::take(&mut code.text))));
        }
        if matches!(kind, "diff" | "all") {
            next.diff = Some(Arc::new(Lines::new(std::mem::take(&mut diff.text))));
        }
        if single.is_some() || matches!(kind, "images" | "all") {
            let cache = ImageCache::new(Arc::new(|| {}));
            for (i, row) in images.iter().enumerate() {
                if single.is_some_and(|n| i != n) {
                    continue;
                }
                let id = row
                    .blob
                    .as_deref()
                    .filter(|id| id.len() == 64 && id.bytes().all(|b| b.is_ascii_hexdigit()))
                    .ok_or_else(|| invalid("缺少 W3 图像标识"))?;
                next.images.push(cache.load(fs::read(root.join(id))?));
            }
            for image in &next.images {
                if image.wait().map_err(|_| invalid("图像解码失败"))? != [2048, 2048] {
                    return Err(invalid("图像尺寸与冻结清单不一致"));
                }
            }
        }
        *self = next;
        Ok(())
    }

    /// 丢弃正文、索引与图像句柄。纹理的实际回收时间由原生渲染器决定。
    pub(crate) fn unload(&mut self) {
        *self = Self::default();
    }

    /// 分别统计代码行、差异行和已解码的原图句柄。
    pub(crate) fn counts(&self) -> (usize, usize, usize) {
        (
            self.code.as_ref().map_or(0, |s| s.ranges.len()),
            self.diff.as_ref().map_or(0, |s| s.ranges.len()),
            self.images.len(),
        )
    }

    /// 空视图没有可滚动的正文或附件。
    pub(crate) fn is_empty(&self) -> bool {
        self.counts() == (0, 0, 0)
    }

    /// 每个文本块独立滚动，外层滚动用于连续查看完整代码、差异和附件。
    pub(crate) fn view(&self) -> El {
        let mut body = col()
            .w_full()
            .h_full()
            .padding(22.)
            .gap(10.)
            .fill(Color::WHITE);
        if self.is_empty() {
            return body;
        }
        let combined = self.code.is_some() && self.diff.is_some();
        body = body.key("resources").scroll(ScrollSpec::default());
        for (kind, title, lines) in [
            ("code", "代码", &self.code),
            ("diff", "文件差异", &self.diff),
        ] {
            if let Some(text) = lines {
                body = body
                    .child(label(title, 16., 600., 0x202332))
                    .child(text.block(kind, combined));
            }
        }
        if !self.images.is_empty() {
            body = body.child(label("图像附件", 16., 600., 0x202332));
            for (i, pair) in self.images.chunks(2).enumerate() {
                let mut line = row().gap(12.).w_full().center();
                for (j, image) in pair.iter().enumerate() {
                    line = line.child(
                        el().key(format!("image-{}", i * 2 + j))
                            .size(296., 296.)
                            .pixels(image.pixels()),
                    );
                }
                body = body.child(line);
            }
        }
        body
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_content_with_last_view_and_keep_last_good_load() {
        fn require_send<T: Send>() {}
        require_send::<Resources>();
        let text = Arc::new(Lines::new("甲\n乙\n尾".into()));
        let weak = Arc::downgrade(&text);
        let mut resources = Resources {
            code: Some(text),
            ..Default::default()
        };
        let mounted = resources.view();
        assert_eq!(
            resources.load(Path::new("."), "bad").unwrap_err().kind(),
            io::ErrorKind::InvalidInput
        );
        assert_eq!(resources.counts(), (3, 0, 0));
        resources.unload();
        assert!(resources.is_empty());
        drop(mounted);
        assert!(weak.upgrade().is_none());
    }
}
