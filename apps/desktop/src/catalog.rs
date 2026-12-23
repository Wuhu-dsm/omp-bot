//! 只注册显式配置的本机模型。未声明图片能力的模型不展示图片候选。
use serde_json::{Value, json};
use std::io;

#[derive(Clone)]
pub(crate) struct Catalog {
    pub(crate) active: String,
    pub(crate) ids: Vec<String>,
    images: Vec<String>,
    reasoning: Vec<String>,
}

impl Catalog {
    pub(crate) fn new(default: &str, configured: Option<&str>) -> io::Result<Self> {
        let mut catalog = Self {
            active: default.into(),
            ids: vec![],
            images: vec![],
            reasoning: vec![],
        };
        let mut entries: Vec<Value> = match configured {
            None => Vec::new(),
            Some(value) => serde_json::from_str(value).map_err(|_| io::ErrorKind::InvalidInput)?,
        };
        entries.insert(0, default.into());
        for entry in entries {
            let id = entry
                .as_str()
                .or_else(|| entry["id"].as_str())
                .ok_or(io::ErrorKind::InvalidInput)?;
            if id.is_empty()
                || id.starts_with(['/', ':', '-'])
                || !id
                    .chars()
                    .all(|c| c.is_alphanumeric() || "-_:./".contains(c))
            {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            if !catalog.contains(id) {
                catalog.ids.push(id.into());
            }
            match entry.get("reasoning") {
                Some(Value::Bool(true)) => {
                    if !catalog.reasoning.iter().any(|known| known == id) {
                        catalog.reasoning.push(id.into());
                    }
                }
                Some(Value::Bool(false)) | None => {}
                _ => return Err(io::ErrorKind::InvalidInput.into()),
            }
            if entry["input"] == json!(["text", "image"]) {
                if !catalog.images.iter().any(|known| known == id) {
                    catalog.images.push(id.into());
                }
            } else if !entry["input"].is_null() && entry["input"] != json!(["text"]) {
                return Err(io::ErrorKind::InvalidInput.into());
            }
        }
        Ok(catalog)
    }

    pub(crate) fn contains(&self, id: &str) -> bool {
        self.ids.iter().any(|known| known == id)
    }

    pub(crate) fn pictures(&self) -> bool {
        self.images.contains(&self.active)
    }

    pub(crate) fn models(&self) -> Vec<Value> {
        self.ids
            .iter()
            .map(|id| {
                let mut row = json!({"id":id,"name":id,"reasoning":self.reasoning.contains(id)});
                if self.images.contains(id) {
                    row["input"] = json!(["text", "image"]);
                }
                row
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duplicate_entries_do_not_duplicate_reasoning_or_images() -> io::Result<()> {
        let catalog = Catalog::new(
            "vision",
            Some(
                r#"[
                    {"id":"vision","input":["text","image"],"reasoning":true},
                    {"id":"vision","input":["text","image"],"reasoning":true}
                ]"#,
            ),
        )?;
        assert_eq!(catalog.ids, ["vision"]);
        assert_eq!(catalog.images, ["vision"]);
        assert_eq!(catalog.reasoning, ["vision"]);
        Ok(())
    }
}
