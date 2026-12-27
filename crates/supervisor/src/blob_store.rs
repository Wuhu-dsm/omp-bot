//! Reassemble on a single worker's stdout reader. Only accepted live bodies are
//! published by the actor, and only for as long as that session references them.
use omp_protocol::{BlobChunk, LiveTailSnapshot, MAX_BLOB_CHUNK_BYTES, decode_base64, reassemble_blob};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Default)]
pub struct BlobStore {
    pending: HashMap<String, Vec<Option<BlobChunk>>>,
    completed: HashMap<String, Vec<u8>>,
    published: HashMap<String, Vec<String>>,
}

/// Matches the SDK's canonical externalized-image grammar. No URL, filename,
/// separator or extension is accepted from the journal.
pub(super) fn image_key(reference: &str) -> Option<&str> {
    let key = reference.strip_prefix("blob:sha256:")?;
    (key.len() == 64 && key.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))).then_some(key)
}

pub(super) fn stored_photo(agent: &std::path::Path, reference: &str) -> Option<Vec<u8>> {
    use std::{fs, io::Read};
    const LIMIT: u64 = 20 * 1024 * 1024;
    let key = image_key(reference)?;
    let agent = agent.canonicalize().ok()?;
    let blobs = agent.join("blobs").canonicalize().ok()?;
    if blobs.parent()? != agent { return None; }
    let file = blobs.join(key).canonicalize().ok()?;
    if file.parent()? != blobs || file.file_name()? != key { return None; }
    let input = fs::File::open(file).ok()?;
    let meta = input.metadata().ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > LIMIT { return None; }
    let mut data = Vec::with_capacity(meta.len() as usize);
    input.take(LIMIT + 1).read_to_end(&mut data).ok()?;
    (data.len() as u64 == meta.len()).then_some(data)
}

impl BlobStore {
    pub fn get(&self, blob_id: &str) -> Option<Vec<u8>> {
        self.completed.get(blob_id).cloned()
    }

    pub(crate) fn take(&mut self, id: &str) -> Option<Vec<u8>> {
        self.completed.remove(id)
    }

    pub(crate) fn publish(&mut self, sid: &str, id: &str, bytes: Vec<u8>) {
        self.published.entry(sid.to_owned()).or_default().push(id.to_owned());
        self.completed.insert(id.to_owned(), bytes);
    }

    pub(crate) fn retain_live(&mut self, sid: &str, live: Option<&LiveTailSnapshot>) {
        let Some(ids) = self.published.get_mut(sid) else { return };
        ids.retain(|id| {
            let used = live.is_some_and(|t| t.blocks.iter().any(|b| b.body_blob_id.as_ref() == Some(id)));
            if !used {
                self.completed.remove(id);
            }
            used
        });
        if ids.is_empty() {
            self.published.remove(sid);
        }
    }

    pub fn ingest_chunk_json(&mut self, payload: &Value) -> Result<Option<String>, String> {
        let blob_id = payload["blob_id"].as_str().ok_or("missing blob_id")?.to_string();
        let number = |key: &str| {
            payload[key].as_u64().and_then(|n| u32::try_from(n).ok()).ok_or_else(|| format!("invalid {key}"))
        };
        let chunk_index = number("chunk_index")?;
        let total_chunks = number("total_chunks")?;
        let total_bytes = payload["total_bytes"].as_u64().ok_or("missing total_bytes")?;
        let mime_type = payload["mime_type"].as_str().unwrap_or("application/octet-stream").to_string();
        let b64 = payload["data_base64"].as_str().ok_or("missing data_base64")?;
        if total_chunks == 0 || total_chunks > 4096 || chunk_index >= total_chunks {
            return Err(format!("invalid blob chunk metadata {chunk_index}/{total_chunks}"));
        }
        if b64.len() > MAX_BLOB_CHUNK_BYTES.div_ceil(3) * 4
            || total_bytes > u64::from(total_chunks) * MAX_BLOB_CHUNK_BYTES as u64
        {
            return Err("invalid blob length".into());
        }
        let data = decode_base64(b64)?;
        if data.len() > MAX_BLOB_CHUNK_BYTES {
            return Err(format!("blob chunk {} exceeds 512 KiB ({})", chunk_index, data.len()));
        }
        let chunk =
            BlobChunk { blob_id: blob_id.clone(), chunk_index, total_chunks, total_bytes, mime_type, data };
        let slots = self.pending.entry(blob_id.clone()).or_insert_with(|| vec![None; total_chunks as usize]);
        let slot = chunk_index as usize;
        if slots.len() != total_chunks as usize
            || slots
                .iter()
                .flatten()
                .next()
                .is_some_and(|old| old.total_bytes != total_bytes || old.mime_type != chunk.mime_type)
            || slots[slot].as_ref().is_some_and(|old| old.data != chunk.data)
        {
            self.pending.remove(&blob_id);
            return Err("inconsistent blob chunk".into());
        }
        slots[chunk_index as usize] = Some(chunk);
        if slots.iter().all(Option::is_some) {
            let ready: Vec<BlobChunk> =
                self.pending.remove(&blob_id).unwrap_or_default().into_iter().flatten().collect();
            let bytes = reassemble_blob(&ready).map_err(|e| e.to_string())?;
            self.completed.insert(blob_id.clone(), bytes);
            return Ok(Some(blob_id));
        }
        Ok(None)
    }
}
