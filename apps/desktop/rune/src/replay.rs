//! 仅消费冻结的 W2、W3 合成输入。这里的节点是本次离屏回放的唯一内容来源。
use serde_json::Value;
use std::io::{self, BufRead, Error, ErrorKind};
use std::path::Path;

pub struct Row {
    pub id: String,
    pub kind: String,
    pub text: String,
    pub blob: Option<String>,
}

#[derive(Default)]
pub struct Page {
    pub rows: Vec<Row>,
    pub frame: u64,
    /// 既有行顺序变化时更新，尾部文本修订与追加均不会改变前缀键。
    pub key_revision: u64,
    pub elapsed_us: u64,
}

fn invalid(detail: &str) -> Error {
    Error::new(ErrorKind::InvalidData, detail)
}

fn string(value: &Value) -> io::Result<&str> {
    value.as_str().ok_or_else(|| invalid("缺少文本字段"))
}

/// TSP 修订位置按 UTF-16 单元计数。禁止从代理对中间切开。
pub fn offset(text: &str, units: u64) -> io::Result<usize> {
    let mut at = 0;
    for (i, c) in text.char_indices() {
        if at == units {
            return Ok(i);
        }
        at += c.len_utf16() as u64;
    }
    if at == units {
        Ok(text.len())
    } else {
        Err(invalid("修订位置无效"))
    }
}

impl Page {
    fn apply(&mut self, op: &Value) -> io::Result<()> {
        let id = string(&op[1])?;
        match string(&op[0])? {
            "add" if id == "main" || id == "dock" || id == "layer" => {}
            "add" if op[2] == "main" && op[3].is_null() => {
                let node = &op[4];
                let kind = string(&node["k"])?;
                let props = &node["p"];
                let (text, blob) = match kind {
                    "md" | "code" | "diff" => (string(&props["text"])?.to_owned(), None),
                    "image" => (String::new(), Some(string(&props["blob"])?.to_owned())),
                    _ => return Err(invalid("样本外的节点类型")),
                };
                self.rows.push(Row {
                    id: id.to_owned(),
                    kind: kind.to_owned(),
                    text,
                    blob,
                });
            }
            "del" => {
                let i = self
                    .rows
                    .iter()
                    .position(|r| r.id == id)
                    .ok_or_else(|| invalid("删除的目标不存在"))?;
                self.rows.remove(i);
                self.key_revision = self.frame;
            }
            "text" | "splice" => {
                let row = self
                    .rows
                    .last_mut()
                    .filter(|r| r.id == id)
                    .ok_or_else(|| invalid("非尾段修订"))?;
                if op[0] == "text" && op[2] == "append" {
                    row.text.push_str(string(&op[3])?);
                } else if op[0] == "splice" {
                    let start = op[2].as_u64().ok_or_else(|| invalid("修订起点无效"))?;
                    let count = op[3].as_u64().ok_or_else(|| invalid("修订长度无效"))?;
                    let end = start
                        .checked_add(count)
                        .ok_or_else(|| invalid("修订过长"))?;
                    let bytes = offset(&row.text, start)?..offset(&row.text, end)?;
                    row.text.replace_range(bytes, string(&op[4])?);
                } else {
                    return Err(invalid("不支持的修订方式"));
                }
            }
            _ => return Err(invalid("样本外的操作")),
        }
        Ok(())
    }

    /// 内容校验与界面共用同一个增量解码器。
    pub fn read(path: &Path, mut present: impl FnMut(&Self)) -> io::Result<Self> {
        let mut page = Self::default();
        let mut frames = io::BufReader::new(std::fs::File::open(path)?)
            .lines()
            .enumerate();
        while page.advance(&mut frames)? {
            present(&page);
        }
        Ok(page)
    }

    /// 消费到下一次表面更新，保留滚动、搜索、复制共享的唯一消息内容。
    pub fn advance(
        &mut self,
        frames: &mut impl Iterator<Item = (usize, io::Result<String>)>,
    ) -> io::Result<bool> {
        for (index, line) in frames {
            let entry: Value = serde_json::from_str(&line?)?;
            let us = entry["us"].as_u64().ok_or_else(|| invalid("缺少时间"))?;
            if entry["n"] != index + 1 || us < self.elapsed_us {
                return Err(invalid("事件错序"));
            }
            self.elapsed_us = us;
            let frame = &entry["payload"];
            match string(&entry["verb"])? {
                "o" if index == 0 => (),
                "b" => (),
                "f" => {
                    if frame["s"] != self.frame + 1 {
                        return Err(invalid("缺少表面帧"));
                    }
                    self.frame += 1;
                    for op in frame["ops"].as_array().ok_or_else(|| invalid("缺少操作"))? {
                        self.apply(op)?;
                    }
                    return Ok(true);
                }
                _ => return Err(invalid("需要 W2 或 W3 负载")),
            }
        }
        Ok(false)
    }

    /// 搜索完整源内容，包括当前未挂载的消息。
    pub fn search(&self, needle: &str) -> impl Iterator<Item = usize> + '_ {
        let needle = needle.to_owned();
        self.rows
            .iter()
            .enumerate()
            .filter_map(move |(i, r)| r.text.contains(&needle).then_some(i))
    }

    /// 从跨屏选区取得完整行。系统剪贴板交给原生窗口，测试不能改动用户剪贴板。
    pub fn selected(&self, range: std::ops::RangeInclusive<usize>) -> Option<String> {
        self.rows.get(range).map(|rows| {
            rows.iter()
                .map(|r| r.text.as_str())
                .collect::<Vec<_>>()
                .join("\n")
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unicode_offset() {
        assert_eq!(offset("中🎯文", 3).unwrap(), 7);
        assert!(offset("中🎯文", 2).is_err());
    }
}
