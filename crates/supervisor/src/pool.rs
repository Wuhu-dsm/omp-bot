use std::collections::{BTreeSet, HashMap};
use omp_protocol::{SessionTemperature, WorkerMode};
use thiserror::Error;

/// Machine-wide default cap for concurrent LSP servers (2..=3).
pub const DEFAULT_MAX_CONCURRENT_LSP: usize = 3;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum PoolError {
    #[error("LSP concurrency cap {0} must be in 1..=3")]
    InvalidLspCap(usize),
    #[error("worker not found: {0}")]
    WorkerNotFound(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkerDescriptor {
    pub worker_id: String,
    pub repo_root: String,
    pub mode: WorkerMode,
    pub pid: Option<u32>,
    pub active_sessions: BTreeSet<String>,
    pub last_used_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionPlacement {
    pub worker_id: String,
    pub mode: WorkerMode,
    pub reused_warm_worker: bool,
    pub temperature: SessionTemperature,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct WritableClaim {
    root_id: String,
    session_id: String,
    owner_id: String,
}

/// Manages `FullRepo` (1 per repo / exclusive session) and `BatchWorktree` (`spawns: ""`) workers.
#[derive(Debug, Default)]
pub struct WorkerPoolManager {
    workers: HashMap<String, WorkerDescriptor>,
    writable_by_root: HashMap<String, WritableClaim>,
    writable_by_session: HashMap<String, WritableClaim>,
    next_worker_seq: u64,
    warm_reuse_hits: u64,
    total_placements: u64,
}

impl WorkerPoolManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Acquire or reuse a worker for read-only auth probing without pinning it to a workspace repo.
    /// The first subsequent session placement adopts an idle unbound probe worker instead of spawning a second Bun process.
    pub fn acquire_probe_worker(&mut self, now_ms: u64) -> String {
        if let Some(id) = self
            .workers
            .values()
            .find(|w| w.repo_root.is_empty())
            .or_else(|| self.workers.values().next())
            .map(|w| w.worker_id.clone())
        {
            if let Some(worker) = self.workers.get_mut(&id) {
                worker.last_used_ms = now_ms;
            }
            return id;
        }
        self.next_worker_seq += 1;
        let worker_id = format!("full-{}", self.next_worker_seq);
        self.workers.insert(
            worker_id.clone(),
            WorkerDescriptor {
                worker_id: worker_id.clone(),
                repo_root: String::new(),
                mode: WorkerMode::FullRepo,
                pid: None,
                active_sessions: BTreeSet::new(),
                last_used_ms: now_ms,
            },
        );
        worker_id
    }

    /// Acquire or reuse a worker for `(repo_root, session_id)`.
    /// Sessions requiring subagent spawns or process-global extensions use `WorkerMode::FullRepo`;
    /// parallel worktree sessions (`spawns: ""`) coalesce onto a shared `WorkerMode::BatchWorktree`.
    pub fn place_session(
        &mut self,
        repo_root: &str,
        session_id: &str,
        needs_full_mode: bool,
        now_ms: u64,
    ) -> SessionPlacement {
        self.total_placements += 1;
        let target_mode = if needs_full_mode {
            WorkerMode::FullRepo
        } else {
            WorkerMode::BatchWorktree
        };

        // For BatchWorktree: reuse existing BatchWorktree worker for the repo even with active sessions.
        // For FullRepo: reuse existing warm FullRepo worker for the repo if idle or already hosting this session.
        let existing_id = self
            .workers
            .values()
            .filter(|w| w.repo_root == repo_root && w.mode == target_mode)
            .find(|w| match target_mode {
                WorkerMode::BatchWorktree => true,
                WorkerMode::FullRepo => {
                    w.active_sessions.is_empty() || w.active_sessions.contains(session_id)
                }
            })
            .map(|w| w.worker_id.clone())
            .or_else(|| {
                self.workers
                    .values()
                    .find(|w| w.repo_root.is_empty() && w.active_sessions.is_empty())
                    .map(|w| w.worker_id.clone())
            });

        if let Some(worker_id) = existing_id {
            if let Some(worker) = self.workers.get_mut(&worker_id) {
                if worker.repo_root.is_empty() {
                    worker.repo_root = repo_root.to_string();
                    worker.mode = target_mode;
                }
                worker.active_sessions.insert(session_id.to_string());
                worker.last_used_ms = now_ms;
            }
            self.warm_reuse_hits += 1;
            return SessionPlacement {
                worker_id,
                mode: target_mode,
                reused_warm_worker: true,
                temperature: SessionTemperature::Hot,
            };
        }

        self.next_worker_seq += 1;
        let worker_id = format!(
            "{}-{}",
            match target_mode {
                WorkerMode::FullRepo => "full",
                WorkerMode::BatchWorktree => "batch",
            },
            self.next_worker_seq
        );

        let mut active_sessions = BTreeSet::new();
        active_sessions.insert(session_id.to_string());

        self.workers.insert(
            worker_id.clone(),
            WorkerDescriptor {
                worker_id: worker_id.clone(),
                repo_root: repo_root.to_string(),
                mode: target_mode,
                pid: None,
                active_sessions,
                last_used_ms: now_ms,
            },
        );

        SessionPlacement {
            worker_id,
            mode: target_mode,
            reused_warm_worker: false,
            temperature: SessionTemperature::Hot,
        }
    }

    pub fn set_worker_pid(&mut self, worker_id: &str, pid: u32) -> Result<(), PoolError> {
        let Some(worker) = self.workers.get_mut(worker_id) else {
            return Err(PoolError::WorkerNotFound(worker_id.to_string()));
        };
        worker.pid = Some(pid);
        Ok(())
    }

    /// Release a session (e.g., on Hot -> Cold-MTP eviction) while keeping the warm worker alive.
    pub fn release_session(&mut self, worker_id: &str, session_id: &str, now_ms: u64) {
        if let Some(worker) = self.workers.get_mut(worker_id) {
            worker.active_sessions.remove(session_id);
            worker.last_used_ms = now_ms;
        }
    }

    pub fn retire_worker(&mut self, worker_id: &str) -> Option<WorkerDescriptor> {
        self.workers.remove(worker_id)
    }

    pub fn worker_count(&self) -> usize {
        self.workers.len()
    }

    pub fn warm_reuse_stats(&self) -> (u64, u64) {
        (self.warm_reuse_hits, self.total_placements)
    }

    pub fn get_worker(&self, worker_id: &str) -> Option<&WorkerDescriptor> {
        self.workers.get(worker_id)
    }

    /// Enforce single-writable-host per `(root_id, session_id)` for `owner_id`.
    /// Returns `false` if another owner or another session already holds writable ownership.
    pub fn claim_writable_session(&mut self, root_id: &str, session_id: &str, owner_id: &str) -> bool {
        if let Some(existing) = self.writable_by_root.get(root_id) {
            if existing.session_id != session_id || existing.owner_id != owner_id {
                return false;
            }
        }
        if let Some(existing) = self.writable_by_session.get(session_id) {
            if existing.root_id != root_id || existing.owner_id != owner_id {
                return false;
            }
        }
        let claim = WritableClaim {
            root_id: root_id.to_string(),
            session_id: session_id.to_string(),
            owner_id: owner_id.to_string(),
        };
        self.writable_by_root.insert(root_id.to_string(), claim.clone());
        self.writable_by_session.insert(session_id.to_string(), claim);
        true
    }

    pub fn release_writable_session(&mut self, root_id: &str, session_id: &str, owner_id: &str) -> bool {
        let root_matches = self
            .writable_by_root
            .get(root_id)
            .is_some_and(|c| c.session_id == session_id && c.owner_id == owner_id);
        let sess_matches = self
            .writable_by_session
            .get(session_id)
            .is_some_and(|c| c.root_id == root_id && c.owner_id == owner_id);
        if !root_matches && !sess_matches {
            return false;
        }
        if root_matches {
            self.writable_by_root.remove(root_id);
        }
        if sess_matches {
            self.writable_by_session.remove(session_id);
        }
        true
    }

    pub fn release_writable_for_owner(&mut self, owner_id: &str) {
        self.writable_by_root.retain(|_, c| c.owner_id != owner_id);
        self.writable_by_session.retain(|_, c| c.owner_id != owner_id);
    }

    pub fn is_writable_by(&self, root_id: &str, session_id: &str, owner_id: &str) -> bool {
        self.writable_by_root
            .get(root_id)
            .is_some_and(|c| c.session_id == session_id && c.owner_id == owner_id)
            && self
                .writable_by_session
                .get(session_id)
                .is_some_and(|c| c.root_id == root_id && c.owner_id == owner_id)
    }

    pub fn writable_owner(&self, root_id: &str, session_id: &str) -> Option<&str> {
        self.writable_by_root
            .get(root_id)
            .or_else(|| self.writable_by_session.get(session_id))
            .map(|c| c.owner_id.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LspServerSlot {
    pub server_key: String,
    pub cwd: String,
    pub pid: Option<u32>,
    pub active_leases: usize,
    pub last_used_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LspAcquireOutcome {
    pub server_key: String,
    pub reused: bool,
    pub evicted: Vec<LspServerSlot>,
}

/// Machine-wide LSP concurrency cap (2–3 concurrent servers) using LRU eviction.
#[derive(Debug)]
pub struct LspCapTracker {
    max_concurrent: usize,
    servers: HashMap<String, LspServerSlot>,
}

impl Default for LspCapTracker {
    fn default() -> Self {
        Self::new(DEFAULT_MAX_CONCURRENT_LSP).expect("default cap is valid")
    }
}

impl LspCapTracker {
    pub fn new(max_concurrent: usize) -> Result<Self, PoolError> {
        if max_concurrent == 0 || max_concurrent > 3 {
            return Err(PoolError::InvalidLspCap(max_concurrent));
        }
        Ok(Self {
            max_concurrent,
            servers: HashMap::new(),
        })
    }

    pub fn max_concurrent(&self) -> usize {
        self.max_concurrent
    }

    pub fn active_count(&self) -> usize {
        self.servers.len()
    }

    /// Acquire a slot for `server_key`. Evicts LRU entries so active server count never
    /// exceeds `max_concurrent` (prefers zero-lease idle servers, falls back to oldest LRU).
    pub fn acquire(
        &mut self,
        server_key: &str,
        cwd: &str,
        pid: Option<u32>,
        now_ms: u64,
    ) -> LspAcquireOutcome {
        if let Some(slot) = self.servers.get_mut(server_key) {
            slot.active_leases += 1;
            slot.last_used_ms = now_ms;
            if pid.is_some() {
                slot.pid = pid;
            }
            return LspAcquireOutcome {
                server_key: server_key.to_string(),
                reused: true,
                evicted: Vec::new(),
            };
        }

        let mut evicted = Vec::new();
        while self.servers.len() >= self.max_concurrent {
            let victim_key = self
                .servers
                .values()
                .filter(|s| s.active_leases == 0)
                .min_by_key(|s| (s.last_used_ms, &s.server_key))
                .or_else(|| {
                    self.servers
                        .values()
                        .min_by_key(|s| (s.active_leases, s.last_used_ms, &s.server_key))
                })
                .map(|s| s.server_key.clone());

            let Some(key) = victim_key else {
                break;
            };
            if let Some(removed) = self.servers.remove(&key) {
                evicted.push(removed);
            }
        }

        self.servers.insert(
            server_key.to_string(),
            LspServerSlot {
                server_key: server_key.to_string(),
                cwd: cwd.to_string(),
                pid,
                active_leases: 1,
                last_used_ms: now_ms,
            },
        );

        LspAcquireOutcome {
            server_key: server_key.to_string(),
            reused: false,
            evicted,
        }
    }

    pub fn release_lease(&mut self, server_key: &str, now_ms: u64) {
        if let Some(slot) = self.servers.get_mut(server_key) {
            slot.active_leases = slot.active_leases.saturating_sub(1);
            slot.last_used_ms = now_ms;
        }
    }

    pub fn remove_server(&mut self, server_key: &str) -> Option<LspServerSlot> {
        self.servers.remove(server_key)
    }

    pub fn list_active(&self) -> Vec<LspServerSlot> {
        self.servers.values().cloned().collect()
    }
}
