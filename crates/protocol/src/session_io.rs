use std::fmt;

use serde::{Deserialize, Serialize};

use crate::{
    ApprovalDecision, ApprovalRequest, ApprovalScope, RenderBlock, SessionStartMeta, SessionSummary,
    SwitchGate, TurnProjection, WorkerMode,
};

/// Provider/model readiness reported by the isolated worker runtime.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthStatus {
    pub configured: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// In-memory / isolated-agentDir API key configuration payload.
/// Custom `Debug` redacts `api_key` so secrets are never emitted to logs or transcripts.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthConfigInput {
    pub provider: String,
    pub api_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
}

impl AuthConfigInput {
    pub fn is_valid(&self) -> bool {
        !self.provider.trim().is_empty() && !self.api_key.trim().is_empty()
    }
}

impl fmt::Debug for AuthConfigInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthConfigInput")
            .field("provider", &self.provider)
            .field("api_key", &"<redacted>")
            .field("model_id", &self.model_id)
            .finish()
    }
}

/// Extended approval prompt metadata delivered to UI without altering `ApprovalRequest`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovalPromptDetail {
    pub request: ApprovalRequest,
    pub compact_summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shell_command: Option<String>,
    #[serde(default)]
    pub allows_session_grant: bool,
}

/// Specification to open or attach a session through `SupervisorFrontendBoundary`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpenSessionSpec {
    pub session_id: String,
    pub root_id: String,
    pub repo_root: String,
    pub cwd: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_file: Option<String>,
    pub mode: WorkerMode,
    pub title: String,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_meta: Option<SessionStartMeta>,
}

/// User prompt submission fenced by `SwitchGate`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PromptSubmission {
    pub gate: SwitchGate,
    pub session_id: String,
    pub client_turn_id: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_override: Option<String>,
}

/// User turn abort request fenced by `SwitchGate`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TurnAbortRequest {
    pub gate: SwitchGate,
    pub session_id: String,
    pub reason: String,
}

/// Lifecycle state of the worker stdio RPC connection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum WorkerConnectionState {
    Connected,
    Disconnected { reason: String },
    Reconnected,
    Error { message: String },
}

/// Token, cost, context utilization, and host memory telemetry for a turn/session.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct UsageSnapshot {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub output_rate_tenths: u32,
    pub cost_usd_micros: u64,
    pub context_percent_tenths: u16,
    pub host_rss_bytes: u64,
}

/// Non-blocking events emitted from `crates/supervisor` to `crates/app`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum SupervisorEvent {
    WorkerReady {
        session_id: String,
        worker_id: String,
        pid: u32,
        epoch: u64,
        auth: AuthStatus,
    },
    AuthChecked {
        session_id: String,
        auth: AuthStatus,
    },
    SessionOpened {
        gate: SwitchGate,
        summary: SessionSummary,
        turns: Vec<TurnProjection>,
        read_only: bool,
    },
    TurnStarted {
        gate: SwitchGate,
        session_id: String,
        turn_seq: u32,
        entry_id: String,
        user_text: String,
    },
    BlockUpdated {
        gate: SwitchGate,
        session_id: String,
        turn_seq: u32,
        block: RenderBlock,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        body_text: Option<String>,
    },
    TurnCompleted {
        gate: SwitchGate,
        session_id: String,
        turn_seq: u32,
        aborted: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        usage: Option<UsageSnapshot>,
    },
    ApprovalPrompted {
        detail: ApprovalPromptDetail,
    },
    ApprovalCleared {
        gate: SwitchGate,
        request_id: String,
        decision: ApprovalDecision,
    },
    ConnectionStateChanged {
        session_id: String,
        state: WorkerConnectionState,
    },
}

impl SupervisorEvent {
    pub fn approval_prompted(
        request: ApprovalRequest,
        compact_summary: impl Into<String>,
        shell_command: Option<String>,
        allows_session_grant: bool,
    ) -> Self {
        Self::ApprovalPrompted {
            detail: ApprovalPromptDetail {
                request,
                compact_summary: compact_summary.into(),
                shell_command,
                allows_session_grant,
            },
        }
    }

    pub fn gate(&self) -> Option<&SwitchGate> {
        match self {
            Self::SessionOpened { gate, .. }
            | Self::TurnStarted { gate, .. }
            | Self::BlockUpdated { gate, .. }
            | Self::TurnCompleted { gate, .. }
            | Self::ApprovalCleared { gate, .. } => Some(gate),
            Self::ApprovalPrompted { detail } => Some(&detail.request.gate),
            Self::WorkerReady { .. }
            | Self::AuthChecked { .. }
            | Self::ConnectionStateChanged { .. } => None,
        }
    }

    pub fn session_id(&self) -> Option<&str> {
        match self {
            Self::WorkerReady { session_id, .. }
            | Self::AuthChecked { session_id, .. }
            | Self::TurnStarted { session_id, .. }
            | Self::BlockUpdated { session_id, .. }
            | Self::TurnCompleted { session_id, .. }
            | Self::ConnectionStateChanged { session_id, .. } => Some(session_id),
            Self::SessionOpened { summary, .. } => Some(&summary.session_id),
            Self::ApprovalPrompted { .. } | Self::ApprovalCleared { .. } => None,
        }
    }
}

/// Non-blocking Command Plane payload to submit a user prompt (idempotent on `(session_id, request_id)`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SendPromptCmd {
    #[serde(default)]
    pub extras: crate::PromptExtras,
    pub session_id: String,
    pub root_id: String,
    pub repo_root: String,
    pub cwd: String,
    pub title_hint: String,
    pub mode: WorkerMode,
    pub request_id: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_override: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_meta: Option<SessionStartMeta>,
}

/// Non-blocking Command Plane payload to abort an active turn for a session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AbortTurnCmd {
    pub session_id: String,
    pub reason: String,
}

/// Non-blocking Command Plane payload to resolve a session-owned pending approval.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolveApprovalCmd {
    pub session_id: String,
    pub worker_incarnation: u64,
    pub gate: SwitchGate,
    pub request_id: String,
    pub tool_call_id: String,
    pub approved: bool,
    pub scope: ApprovalScope,
    pub shown_at_ms: u64,
    pub decided_at_ms: u64,
}

impl ResolveApprovalCmd {
    /// Deny is always immediate; Allow requires the 500 ms anti-misclick guard on the active window.
    pub fn is_guard_satisfied(&self) -> bool {
        !self.approved
            || self.scope == ApprovalScope::Deny
            || SwitchGate::is_guard_elapsed(self.shown_at_ms, self.decided_at_ms)
    }
}

/// Unified Command Plane enum dispatched non-blockingly through `CommandSink`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum SupervisorCommand {
    SendPrompt(SendPromptCmd),
    Composer(crate::ComposerRequest),
    Queue { session_id:String, action:crate::QueueAction },
    AbortTurn(AbortTurnCmd),
    ResolveApproval(ResolveApprovalCmd),
    ProbeAuth {
        session_id: String,
    },
    ConfigureAuth {
        session_id: String,
        auth: AuthConfigInput,
    },
    ReconcileSession {
        session_id: String,
    },
    ReopenForEdit {
        session_id: String,
        root_id: String,
    },
    ClearSessionError {
        session_id: String,
    },
    SyncExternalJsonlHint {
        session_id: String,
    },
    Shutdown,
}

impl SupervisorCommand {
    pub fn session_id(&self) -> Option<&str> {
        match self {
            Self::Composer(c) => Some(&c.target.session_id),
            Self::Queue{session_id,..}=>Some(session_id),
            Self::SendPrompt(c) => Some(&c.session_id),
            Self::AbortTurn(c) => Some(&c.session_id),
            Self::ResolveApproval(c) => Some(&c.session_id),
            Self::ProbeAuth { session_id }
            | Self::ConfigureAuth { session_id, .. }
            | Self::ReopenForEdit { session_id, .. }
            | Self::ReconcileSession { session_id }
            | Self::ClearSessionError { session_id }
            | Self::SyncExternalJsonlHint { session_id } => Some(session_id),
            Self::Shutdown => None,
        }
    }
}

/// Lightweight invalidation notifications pushed from `SupervisorActor` to frontend windows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "notification", rename_all = "snake_case")]
pub enum SupervisorNotification {
    /// Only the submitting window retains the draft. No body or attachment
    /// travels back to the other windows.
    PromptAdmission { session_id: String, request_id: String, blocked: bool },
    Composer(crate::ComposerReply),
    SessionsListChanged,
    SessionViewChanged {
        session_id: String,
    },
    AuthStatusChanged {
        auth: AuthStatus,
    },
    HostTelemetryChanged {
        host_rss_bytes: u64,
        active_workers: usize,
    },
}

impl SupervisorNotification {
    pub fn session_id(&self) -> Option<&str> {
        match self {
            Self::Composer(c)=>Some(&c.session_id),
            Self::PromptAdmission { session_id, .. }
            | Self::SessionViewChanged { session_id } => Some(session_id),
            Self::SessionsListChanged
            | Self::AuthStatusChanged { .. }
            | Self::HostTelemetryChanged { .. } => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_and_notification_dtos_roundtrip_and_redact_secrets() {
        let gate = SwitchGate::new("win-1", "root-a", 3, 1);
        let send = SupervisorCommand::SendPrompt(SendPromptCmd {
            extras: Default::default(),
            session_id: "s-1".into(),
            root_id: "root-a".into(),
            repo_root: "d:/repo".into(),
            cwd: "d:/repo".into(),
            title_hint: "Task".into(),
            mode: WorkerMode::FullRepo,
            request_id: "req-1".into(),
            text: "hello".into(),
            model_override: Some("kimi-code/k3.2-flash".into()),
            start_meta: None,
        });
        let abort = SupervisorCommand::AbortTurn(AbortTurnCmd {
            session_id: "s-1".into(),
            reason: "user_stop".into(),
        });
        let resolve = ResolveApprovalCmd {
            session_id: "s-1".into(),
            worker_incarnation: 9,
            gate,
            request_id: "apr-1".into(),
            tool_call_id: "call-1".into(),
            approved: true,
            scope: ApprovalScope::AllowOnce,
            shown_at_ms: 1_000,
            decided_at_ms: 1_500,
        };
        assert!(resolve.is_guard_satisfied());
        let mut too_fast = resolve.clone();
        too_fast.decided_at_ms = 1_499;
        assert!(!too_fast.is_guard_satisfied());
        too_fast.approved = false;
        too_fast.scope = ApprovalScope::Deny;
        assert!(too_fast.is_guard_satisfied());

        let cfg = SupervisorCommand::ConfigureAuth {
            session_id: "probe".into(),
            auth: AuthConfigInput {
                provider: "kimi-code".into(),
                api_key: "sk-super-secret-key".into(),
                model_id: Some("k3.2-flash".into()),
            },
        };
        assert!(!format!("{cfg:?}").contains("sk-super-secret-key"));

        let cmds = vec![
            send,
            abort,
            SupervisorCommand::ResolveApproval(resolve),
            SupervisorCommand::ProbeAuth {
                session_id: "probe".into(),
            },
            cfg,
            SupervisorCommand::ReconcileSession {
                session_id: "s-1".into(),
            },
            SupervisorCommand::ClearSessionError {
                session_id: "s-1".into(),
            },
            SupervisorCommand::SyncExternalJsonlHint {
                session_id: "s-1".into(),
            },
            SupervisorCommand::Shutdown,
        ];
        for cmd in &cmds {
            let json = serde_json::to_string(cmd).unwrap();
            let decoded: SupervisorCommand = serde_json::from_str(&json).unwrap();
            assert_eq!(&decoded, cmd);
        }
        assert_eq!(cmds[0].session_id(), Some("s-1"));
        assert_eq!(cmds.last().unwrap().session_id(), None);

        let notes = vec![
            SupervisorNotification::SessionsListChanged,
            SupervisorNotification::SessionViewChanged {
                session_id: "s-1".into(),
            },
            SupervisorNotification::AuthStatusChanged {
                auth: AuthStatus {
                    configured: true,
                    provider: Some("kimi-code".into()),
                    model_id: Some("k3.2-flash".into()),
                    reason: None,
                },
            },
            SupervisorNotification::HostTelemetryChanged {
                host_rss_bytes: 96 * 1024 * 1024,
                active_workers: 1,
            },
        ];
        for note in &notes {
            let json = serde_json::to_string(note).unwrap();
            let decoded: SupervisorNotification = serde_json::from_str(&json).unwrap();
            assert_eq!(&decoded, note);
        }
        assert_eq!(notes[0].session_id(), None);
        assert_eq!(notes[1].session_id(), Some("s-1"));
    }
}
