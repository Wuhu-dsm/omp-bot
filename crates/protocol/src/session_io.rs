use std::fmt;

use serde::{Deserialize, Serialize};

use crate::{
    ApprovalDecision, ApprovalRequest, RenderBlock, SessionStartMeta, SessionSummary, SwitchGate,
    TurnProjection, WorkerMode,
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
pub struct UsageSnapshot {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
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
