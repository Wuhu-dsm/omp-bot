//! Desktop conversation messages. Attachments live on the command plane only.
//! Read-only snapshots carry names and counts, never copies of encoded images.
use serde::{Deserialize, Serialize};
use std::{fmt, sync::Arc};

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PromptImage {
    pub name: String,
    pub mime: String,
    pub bytes: Arc<[u8]>,
}

impl fmt::Debug for PromptImage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PromptImage").field("mime", &self.mime).field("bytes", &self.bytes.len()).finish()
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PromptExtras {
    pub images: Vec<PromptImage>,
    pub thinking: Option<String>,
    /// Set by the supervisor only when retrying an interrupted/failed turn.
    pub retry: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueuedPrompt {
    pub id: String,
    pub text: String,
    pub images: Vec<String>,
    /// Shared only inside the desktop process. Never duplicate the attachment on the wire.
    #[serde(skip)]
    pub thumbnail: Option<PromptImage>,
    pub promoting: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum QueueAction {
    Edit {
        id: String,
        text: String,
        /// The supervisor retains the originals. Only the new payload crosses the command plane.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        append_images: Vec<PromptImage>,
    },
    Withdraw {
        id: String,
    },
    Steer {
        id: String,
    },
    Retry {
        request_id: String,
    },
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AsideTurn {
    pub question: String,
    pub answer: String,
    pub status: String,
    pub updated_at: u64,
    pub error: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AsideRecord {
    pub id: String,
    #[serde(flatten)]
    pub first: AsideTurn,
    pub follow_ups: Vec<AsideTurn>,
}
impl AsideRecord {
    pub fn latest(&self) -> &AsideTurn {
        self.follow_ups.last().unwrap_or(&self.first)
    }
    pub fn key(&self) -> String {
        format!("{}-{}", self.id, self.follow_ups.len())
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ConversationView {
    pub queue: Vec<QueuedPrompt>,
    pub can_retry: bool,
    pub predictions: bool,
    pub aside_steering: bool,
    pub turn_started_ms: u64,
    pub last_progress_ms: u64,
    pub aside: Vec<AsideRecord>,
    pub injected: Vec<String>,
    pub model: Option<String>,
    pub vision: Option<bool>,
    pub local_root: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ProtectedValue(pub String);

impl fmt::Debug for ProtectedValue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[已隐藏]")
    }
}

/// Worker-only operations use the session's normal binding. Lookups and prediction
/// can also run in the isolated probe before a conversation exists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ComposerAction {
    Complete {
        scope: String,
        query: String,
    },
    Predict {
        text: String,
        sentence: bool,
        #[serde(default)]
        opt_in: bool,
    },
    Feedback {
        id: String,
        accepted: bool,
    },
    Predictions {
        enabled: bool,
    },
    Model {
        model: String,
        thinking: Option<String>,
    },
    Secret {
        name: String,
        value: ProtectedValue,
    },
    Paste {
        text: String,
    },
    AsideAsk {
        question: String,
        topic: Option<String>,
    },
    AsideHistory,
    AsideNote {
        topic: String,
        value: ProtectedValue,
    },
    AsideBranch {
        topic: String,
        key: String,
    },
    AsideInject {
        topic: String,
        key: String,
    },
    AsideCancel {
        topic: Option<String>,
    },
    Context,
    Usage,
}
impl ComposerAction {
    pub fn probe_safe(&self) -> bool {
        matches!(
            self,
            Self::Complete { .. } | Self::Predict { .. } | Self::Feedback { .. } | Self::Predictions { .. }
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComposerRequest {
    /// Reuse the routing and startup metadata without submitting a main prompt.
    pub target: Box<crate::SendPromptCmd>,
    pub action: ComposerAction,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComposerReply {
    pub session_id: String,
    pub request_id: String,
    pub data: serde_json::Value,
}
