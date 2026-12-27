use super::OmpAppShell;
use omp_protocol::{BlockStatus, SessionViewSnapshot, TurnProjection};
use std::collections::HashSet;

pub(super) fn project_entries(
    shell: &OmpAppShell,
    snap: &mut SessionViewSnapshot,
) -> (Vec<TurnProjection>, std::collections::HashMap<String, String>) {
    let awaiting_tool_ids: HashSet<String> =
        snap.pending_approvals.iter().map(|view| format!("tool-{}", view.tool_call_id)).collect();

    let mut bodies = std::mem::take(&mut snap.block_bodies);
    let mut turns: Vec<TurnProjection> = Vec::with_capacity(snap.committed_entries.len());
    for mut entry in std::mem::take(&mut snap.committed_entries) {
        for block in &entry.blocks {
            if !bodies.contains_key(&block.block_id)
                && let Some(blob_id) = block.body_blob_id.as_deref()
                && !blob_id.starts_with("blob:sha256:")
                && let Some(bytes) = shell.boundary.get_blob(blob_id)
            {
                bodies.insert(block.block_id.clone(), String::from_utf8_lossy(&bytes).into_owned());
            }
        }
        if entry.role == "toolResult" && !entry.blocks.is_empty() {
            let mut remaining = Vec::new();
            for res_blk in entry.blocks {
                let target_id = if res_blk.segment_id.starts_with("tool-") {
                    turns
                        .iter_mut()
                        .rev()
                        .flat_map(|t| t.blocks.iter_mut().rev())
                        .find(|b| b.segment_id == res_blk.segment_id)
                        .map(|prev_blk| {
                            prev_blk.status = res_blk.status;
                            if prev_blk.summary.is_empty() && !res_blk.summary.is_empty() {
                                prev_blk.summary = res_blk.summary.clone();
                            }
                            prev_blk.block_id.clone()
                        })
                } else {
                    None
                };
                if let Some(prev_id) = target_id {
                    let res_body = bodies.remove(&res_blk.block_id).unwrap_or_else(|| res_blk.summary.clone());
                    if !res_body.trim().is_empty() {
                        match bodies.get_mut(&prev_id) {
                            Some(prev_body) if !prev_body.trim().is_empty() => {
                                if prev_body.trim() != res_body.trim() {
                                    prev_body.push_str("\n\n");
                                    prev_body.push_str(&res_body);
                                }
                            }
                            _ => {
                                bodies.insert(prev_id, res_body);
                            }
                        }
                    }
                } else {
                    remaining.push(res_blk);
                }
            }
            if !remaining.is_empty() {
                turns.push(TurnProjection {
                    session_id: entry.session_id,
                    turn_seq: entry.seq as u32,
                    role: entry.role,
                    entry_id: entry.entry_id,
                    preview_text: entry.preview_text,
                    blocks: remaining,
                    updated_at_ms: entry.created_at_ms,
                });
            }
            continue;
        }
        if entry.role == "user"
            && let Some(full) = entry
                .blocks
                .iter()
                .find(|b| b.category == omp_protocol::RenderBlockCategory::MarkdownText)
                .and_then(|b| bodies.get(&b.block_id))
        {
            entry.preview_text = full.clone();
        }
        for block in &mut entry.blocks {
            if block.status == BlockStatus::Streaming && awaiting_tool_ids.contains(&block.segment_id) {
                block.status = BlockStatus::AwaitingApproval;
            }
        }
        turns.push(TurnProjection {
            session_id: entry.session_id,
            turn_seq: entry.seq as u32,
            role: entry.role,
            entry_id: entry.entry_id,
            preview_text: entry.preview_text,
            blocks: entry.blocks,
            updated_at_ms: entry.created_at_ms,
        });
    }

    (turns, bodies)
}
