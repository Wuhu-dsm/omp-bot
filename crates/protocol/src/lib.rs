pub mod blob;
pub mod gate;
pub mod render_block;
pub mod wire;

pub use blob::{BlobChunk, BlobError, MAX_BLOB_CHUNK_BYTES, chunk_blob, reassemble_blob};
pub use gate::SwitchGate;
pub use render_block::{BlockStatus, RenderBlock, RenderBlockCategory, classify_tool_category};
pub use wire::{
    ApprovalDecision, ApprovalRequest, ApprovalScope, PlaneAMessage, PlaneBMessage,
    SessionStartMeta, SessionSummary, SessionTemperature, TurnProjection, WorkerMode,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_full_upstream_tool_surface_into_8_categories() {
        let cases = [
            // 30 BUILTIN_TOOL_NAMES
            ("read", None, RenderBlockCategory::FileRead),
            ("glob", None, RenderBlockCategory::FileRead),
            ("grep", None, RenderBlockCategory::FileRead),
            ("search", None, RenderBlockCategory::FileRead),
            ("find", None, RenderBlockCategory::FileRead),
            ("ast_grep", None, RenderBlockCategory::FileRead),
            ("context_notes", None, RenderBlockCategory::FileRead),
            ("lsp", Some("definition"), RenderBlockCategory::FileRead),
            ("lsp", Some("rename"), RenderBlockCategory::FileEdit),
            ("edit", None, RenderBlockCategory::FileEdit),
            ("write", None, RenderBlockCategory::FileEdit),
            ("ast_edit", None, RenderBlockCategory::FileEdit),
            ("checkpoint", None, RenderBlockCategory::FileEdit),
            ("rewind", None, RenderBlockCategory::FileEdit),
            ("bash", None, RenderBlockCategory::ShellExec),
            ("eval", None, RenderBlockCategory::ShellExec),
            ("debug", None, RenderBlockCategory::ShellExec),
            ("security_scan", None, RenderBlockCategory::ShellExec),
            ("web_search", None, RenderBlockCategory::WebAndSearch),
            ("github", None, RenderBlockCategory::WebAndSearch),
            ("gitlab", None, RenderBlockCategory::WebAndSearch),
            ("task", None, RenderBlockCategory::AgentAndPlan),
            ("wait", None, RenderBlockCategory::AgentAndPlan),
            ("todo", None, RenderBlockCategory::AgentAndPlan),
            ("ask", None, RenderBlockCategory::AgentAndPlan),
            ("new_context", None, RenderBlockCategory::AgentAndPlan),
            ("memory_edit", None, RenderBlockCategory::MemoryAndMeta),
            ("retain", None, RenderBlockCategory::MemoryAndMeta),
            ("recall", None, RenderBlockCategory::MemoryAndMeta),
            ("reflect", None, RenderBlockCategory::MemoryAndMeta),
            ("learn", None, RenderBlockCategory::MemoryAndMeta),
            ("manage_skill", None, RenderBlockCategory::MemoryAndMeta),
            // 4 HIDDEN_TOOL_NAMES
            ("yield", None, RenderBlockCategory::AgentAndPlan),
            ("goal", None, RenderBlockCategory::AgentAndPlan),
            ("think", None, RenderBlockCategory::Thinking),
            ("video_read", None, RenderBlockCategory::WebAndSearch),
            // 4 SPECIAL_TOOL_NAMES
            ("resolve", None, RenderBlockCategory::AgentAndPlan),
            ("reject", None, RenderBlockCategory::AgentAndPlan),
            ("propose", None, RenderBlockCategory::AgentAndPlan),
            ("report_tool_issue", None, RenderBlockCategory::MemoryAndMeta),
            // 5 VIBE_TOOL_NAMES
            ("vibe_spawn", None, RenderBlockCategory::AgentAndPlan),
            ("vibe_send", None, RenderBlockCategory::AgentAndPlan),
            ("vibe_wait", None, RenderBlockCategory::AgentAndPlan),
            ("vibe_kill", None, RenderBlockCategory::AgentAndPlan),
            ("vibe_list", None, RenderBlockCategory::AgentAndPlan),
            // eval preludes & runtime / mcp tools
            ("browser", None, RenderBlockCategory::ShellExec),
            ("computer", None, RenderBlockCategory::ShellExec),
            ("ratchet", None, RenderBlockCategory::ShellExec),
            ("archive", None, RenderBlockCategory::ShellExec),
            ("commit", None, RenderBlockCategory::ShellExec),
            ("dsm", None, RenderBlockCategory::ShellExec),
            ("image_gen", None, RenderBlockCategory::MemoryAndMeta),
            ("tts", None, RenderBlockCategory::MemoryAndMeta),
            ("mcp__github__list_prs", None, RenderBlockCategory::MemoryAndMeta),
            ("custom_extension_tool", None, RenderBlockCategory::MemoryAndMeta),
        ];

        for (name, action, expected) in cases {
            assert_eq!(
                classify_tool_category(name, action),
                expected,
                "tool={name} action={action:?}"
            );
        }
        assert_eq!(RenderBlockCategory::ALL.len(), 8);
    }

    #[test]
    fn switch_gate_rejects_stale_window_root_seq_or_epoch() {
        let g = SwitchGate::new("win-1", "root-a", 10, 2);
        assert!(g.accepts(&SwitchGate::new("win-1", "root-a", 10, 2)));
        assert!(!g.accepts(&SwitchGate::new("win-2", "root-a", 10, 2)));
        assert!(!g.accepts(&SwitchGate::new("win-1", "root-b", 10, 2)));
        assert!(!g.accepts(&SwitchGate::new("win-1", "root-a", 9, 2)));
        assert!(!g.accepts(&SwitchGate::new("win-1", "root-a", 10, 1)));
        assert_eq!(g.next_switch("root-b").switch_seq, 11);
        assert_eq!(g.next_epoch().epoch, 3);
    }

    #[test]
    fn blob_chunking_respects_512kib_bound_and_roundtrips() {
        let payload = vec![0x5A_u8; MAX_BLOB_CHUNK_BYTES * 2 + 137];
        let chunks = chunk_blob("blob-1", "text/plain", &payload, MAX_BLOB_CHUNK_BYTES)
            .expect("chunking succeeds");
        assert_eq!(chunks.len(), 3);
        assert!(chunks.iter().all(|c| c.data.len() <= MAX_BLOB_CHUNK_BYTES));
        let restored = reassemble_blob(&chunks).expect("reassembly succeeds");
        assert_eq!(restored, payload);
        assert!(matches!(
            chunk_blob("blob-bad", "text/plain", &payload, MAX_BLOB_CHUNK_BYTES + 1),
            Err(BlobError::InvalidChunkLimit(_))
        ));
    }

    #[test]
    fn reassemble_blob_rejects_total_bytes_dos_and_length_mismatch() {
        let dos_chunk = BlobChunk {
            blob_id: "dos-blob".into(),
            chunk_index: 0,
            total_chunks: 1,
            total_bytes: u64::MAX,
            mime_type: "application/octet-stream".into(),
            data: vec![1, 2, 3, 4],
        };
        assert!(matches!(
            reassemble_blob(&[dos_chunk]),
            Err(BlobError::LengthMismatch {
                declared: u64::MAX,
                actual: 4,
            })
        ));

        let mismatch_chunk_0 = BlobChunk {
            blob_id: "len-blob".into(),
            chunk_index: 0,
            total_chunks: 2,
            total_bytes: 10,
            mime_type: "text/plain".into(),
            data: vec![b'a'; 4],
        };
        let mismatch_chunk_1 = BlobChunk {
            blob_id: "len-blob".into(),
            chunk_index: 1,
            total_chunks: 2,
            total_bytes: 10,
            mime_type: "text/plain".into(),
            data: vec![b'b'; 4],
        };
        assert!(matches!(
            reassemble_blob(&[mismatch_chunk_0.clone(), mismatch_chunk_1]),
            Err(BlobError::LengthMismatch {
                declared: 10,
                actual: 8,
            })
        ));

        let header_mismatch_1 = BlobChunk {
            blob_id: "len-blob".into(),
            chunk_index: 1,
            total_chunks: 2,
            total_bytes: 8,
            mime_type: "text/plain".into(),
            data: vec![b'b'; 6],
        };
        assert!(matches!(
            reassemble_blob(&[mismatch_chunk_0, header_mismatch_1]),
            Err(BlobError::TotalBytesMismatch {
                index: 1,
                expected: 10,
                actual: 8,
            })
        ));
    }

    #[test]
    fn session_start_meta_is_optional_and_roundtrips() {
        let empty = SessionSummary {
            session_id: "s1".into(),
            root_id: "r1".into(),
            repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(),
            title: "Local".into(),
            temperature: SessionTemperature::Hot,
            worker_mode: WorkerMode::FullRepo,
            turn_count: 0,
            last_activity_ms: 1_700_000_000_000,
            start_meta: None,
        };
        let json = serde_json::to_string(&empty).unwrap();
        assert!(!json.contains("start_meta"));
        let decoded: SessionSummary = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, empty);
    }
}
