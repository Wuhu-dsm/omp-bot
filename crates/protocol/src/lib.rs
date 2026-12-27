pub mod blob;
mod conversation;
mod base64;
pub use base64::decode_base64;
pub use conversation::*;
pub mod gate;
pub mod render_block;
pub mod session_io;
pub mod wire;

pub use blob::{BlobChunk, BlobError, MAX_BLOB_CHUNK_BYTES, chunk_blob, reassemble_blob};
pub use gate::SwitchGate;
pub use render_block::{BlockStatus, RenderBlock, RenderBlockCategory, classify_tool_category};
pub use session_io::{
    AbortTurnCmd, ApprovalPromptDetail, AuthConfigInput, AuthStatus, OpenSessionSpec,
    PromptSubmission, ResolveApprovalCmd, SendPromptCmd, SupervisorCommand, SupervisorEvent,
    SupervisorNotification, TurnAbortRequest, UsageSnapshot, WorkerConnectionState,
};
pub use wire::{
    ApprovalDecision, ApprovalRequest, ApprovalScope, CommittedEntry, FencedEnvelope,
    LiveTailSnapshot, PendingApprovalView, PlaneAMessage, PlaneBMessage, SessionActivityState,
    SessionListItem, SessionStartMeta, SessionSummary, SessionTemperature, SessionViewSnapshot,
    TurnProjection, WorkerFence, WorkerMode,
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
        assert!(SessionStartMeta::default().is_local_desktop());
    }

    #[test]
    fn auth_config_input_redacts_secret_in_debug_and_validates_fields() {
        let cfg = AuthConfigInput {
            provider: "anthropic".into(),
            api_key: "sk-secret-value-12345".into(),
            model_id: Some("claude-sonnet".into()),
        };
        assert!(cfg.is_valid());
        let dbg = format!("{cfg:?}");
        assert!(!dbg.contains("sk-secret-value-12345"));
        assert!(dbg.contains("<redacted>"));

        let blank = AuthConfigInput {
            provider: "  ".into(),
            api_key: "sk-abc".into(),
            model_id: None,
        };
        assert!(!blank.is_valid());

        let status = AuthStatus {
            configured: false,
            provider: None,
            model_id: None,
            reason: Some("missing credentials".into()),
        };
        let status_json = serde_json::to_string(&status).unwrap();
        assert!(!status_json.contains("provider"));
        let decoded_status: AuthStatus = serde_json::from_str(&status_json).unwrap();
        assert_eq!(decoded_status, status);
    }

    #[test]
    fn wave1_session_io_and_supervisor_events_roundtrip() {
        let gate = SwitchGate::new("win-1", "root-a", 4, 2);
        let spec = OpenSessionSpec {
            session_id: "s-1".into(),
            root_id: "root-a".into(),
            repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(),
            session_file: None,
            mode: WorkerMode::FullRepo,
            title: "Main".into(),
            read_only: false,
            start_meta: None,
        };
        let spec_json = serde_json::to_string(&spec).unwrap();
        assert!(!spec_json.contains("start_meta"));
        assert!(!spec_json.contains("session_file"));
        assert_eq!(serde_json::from_str::<OpenSessionSpec>(&spec_json).unwrap(), spec);

        let prompt = PromptSubmission {
            gate: gate.clone(),
            session_id: "s-1".into(),
            client_turn_id: "ct-1".into(),
            text: "hello".into(),
            model_override: None,
        };
        assert_eq!(
            serde_json::from_str::<PromptSubmission>(&serde_json::to_string(&prompt).unwrap())
                .unwrap(),
            prompt
        );

        let abort = TurnAbortRequest {
            gate: gate.clone(),
            session_id: "s-1".into(),
            reason: "user_stop".into(),
        };
        assert_eq!(
            serde_json::from_str::<TurnAbortRequest>(&serde_json::to_string(&abort).unwrap())
                .unwrap(),
            abort
        );

        let req = ApprovalRequest {
            gate: gate.clone(),
            request_id: "req-1".into(),
            tool_call_id: "call-1".into(),
            tool_name: "bash".into(),
            summary: "Run tests".into(),
            requested_at_ms: 1_234,
        };
        let events = vec![
            SupervisorEvent::WorkerReady {
                session_id: "s-1".into(),
                worker_id: "w-1".into(),
                pid: 4242,
                epoch: 2,
                auth: AuthStatus {
                    configured: true,
                    provider: Some("openai".into()),
                    model_id: Some("gpt-5".into()),
                    reason: None,
                },
            },
            SupervisorEvent::AuthChecked {
                session_id: "s-1".into(),
                auth: AuthStatus::default(),
            },
            SupervisorEvent::TurnStarted {
                gate: gate.clone(),
                session_id: "s-1".into(),
                turn_seq: 1,
                entry_id: "e-1".into(),
                user_text: "hi".into(),
            },
            SupervisorEvent::approval_prompted(req, "Run cargo test", Some("cargo test".into()), true),
            SupervisorEvent::ApprovalCleared {
                gate: gate.clone(),
                request_id: "req-1".into(),
                decision: ApprovalDecision::deny(gate.clone(), "req-1", Some("switched".into())),
            },
            SupervisorEvent::TurnCompleted {
                gate: gate.clone(),
                session_id: "s-1".into(),
                turn_seq: 1,
                aborted: false,
                error: None,
                usage: Some(UsageSnapshot {
                    input_tokens: 10,
                    output_tokens: 20,
                    cache_read_tokens: 5,
                    cache_write_tokens: 3,
                    output_rate_tenths: 520,
                    cost_usd_micros: 42,
                    context_percent_tenths: 125,
                    host_rss_bytes: 64 * 1024 * 1024,
                }),
            },
            SupervisorEvent::ConnectionStateChanged {
                session_id: "s-1".into(),
                state: WorkerConnectionState::Disconnected {
                    reason: "eof".into(),
                },
            },
        ];

        for ev in &events {
            let encoded = serde_json::to_string(ev).unwrap();
            let decoded: SupervisorEvent = serde_json::from_str(&encoded).unwrap();
            assert_eq!(&decoded, ev);
        }
        assert!(events[0].gate().is_none());
        assert_eq!(events[3].gate(), Some(&gate));
        assert_eq!(events[6].session_id(), Some("s-1"));
    }

    #[test]
    fn turn_projection_upsert_block_enforces_monotonic_content_epoch() {
        let mut turn = TurnProjection {
            session_id: "s-1".into(),
            turn_seq: 0,
            role: "assistant".into(),
            entry_id: "e-0".into(),
            preview_text: "hi".into(),
            blocks: Vec::new(),
            updated_at_ms: 100,
        };
        let b1 = RenderBlock {
            block_id: "b-1".into(),
            entry_id: "e-0".into(),
            segment_id: "seg-0".into(),
            content_epoch: 2,
            category: RenderBlockCategory::MarkdownText,
            title: "Reply".into(),
            tool_name: None,
            status: BlockStatus::Streaming,
            summary: "hel".into(),
            body_blob_id: None,
        };
        assert!(turn.upsert_block(b1.clone()));
        let mut stale = b1.clone();
        stale.content_epoch = 1;
        stale.summary = "old".into();
        assert!(!turn.upsert_block(stale));
        assert_eq!(turn.blocks[0].summary, "hel");

        let mut newer = b1;
        newer.content_epoch = 3;
        newer.status = BlockStatus::Done;
        newer.summary = "hello".into();
        assert!(turn.upsert_block(newer));
        assert_eq!(turn.blocks.len(), 1);
        assert_eq!(turn.blocks[0].status, BlockStatus::Done);
    }
}
