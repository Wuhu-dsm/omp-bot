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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkerLifecycleState {
    Active,
    Draining,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CurrentWorkerEntry {
    pub worker_id: String,
    pub incarnation: u64,
    pub seq: u64,
    pub state: WorkerLifecycleState,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkerDescriptor {
    pub worker_id: String,
    pub incarnation: u64,
    pub seq: u64,
    pub repo_root: String,
    pub mode: WorkerMode,
    pub pid: Option<u32>,
    pub state: WorkerLifecycleState,
    pub is_probe: bool,
    pub active_sessions: BTreeSet<String>,
    pub touched_files: BTreeSet<String>,
    pub last_used_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionPlacement {
    pub worker_id: String,
    pub incarnation: u64,
    pub mode: WorkerMode,
    pub reused_warm_worker: bool,
    pub temperature: SessionTemperature,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FullRepoPlan {
    ReuseExisting { worker_id: String, incarnation: u64 },
    ReuseIdle { worker_id: String, incarnation: u64 },
    AdoptProbe { worker_id: String, incarnation: u64 },
    EvictAndReuse { worker_id: String, incarnation: u64, evict_sessions: Vec<String> },
    SpawnElastic,
}

#[derive(Debug, Clone)]
struct DrainingRecord {
    worker_id: String,
    incarnation: u64,
    seq: u64,
    sessions: BTreeSet<String>,
    files: BTreeSet<String>,
}

/// Manages 3-tier worker pooling (`FullRepo` sequential reuse, `BatchWorktree` shared `spawns: ""`,
/// and elastic concurrent `FullRepo`) with `(worker_id, incarnation, seq)` fencing.
#[derive(Debug, Default)]
pub struct WorkerPoolManager {
    workers: HashMap<String, WorkerDescriptor>,
    draining: HashMap<String, DrainingRecord>,
    next_worker_seq: u64,
    next_incarnation: u64,
    warm_reuse_hits: u64,
    total_placements: u64,
}

impl WorkerPoolManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Acquire or reuse an active worker for auth probing without pinning it to a workspace repo.
    pub fn acquire_probe_worker(&mut self, now_ms: u64) -> (String, u64) {
        if let Some(id) = self
            .workers
            .values()
            .filter(|w| w.state == WorkerLifecycleState::Active)
            .find(|w| w.repo_root.is_empty())
            .or_else(|| self.workers.values().find(|w| w.state == WorkerLifecycleState::Active))
            .map(|w| w.worker_id.clone())
        {
            if let Some(w) = self.workers.get_mut(&id) {
                w.last_used_ms = now_ms;
                return (w.worker_id.clone(), w.incarnation);
            }
        }
        self.next_worker_seq += 1;
        self.next_incarnation += 1;
        let worker_id = format!("full-{}", self.next_worker_seq);
        let incarnation = self.next_incarnation;
        self.workers.insert(
            worker_id.clone(),
            WorkerDescriptor {
                worker_id: worker_id.clone(),
                incarnation,
                seq: 0,
                repo_root: String::new(),
                mode: WorkerMode::FullRepo,
                pid: None,
                state: WorkerLifecycleState::Active,
                is_probe: true,
                active_sessions: BTreeSet::new(),
                touched_files: BTreeSet::new(),
                last_used_ms: now_ms,
            },
        );
        (worker_id, incarnation)
    }

    /// Plan 3-tier `FullRepo` placement, preferring sequential reuse after `evict_cold`
    /// on idle prior sessions in the same repo, and scaling elastically when all are busy.
    pub fn plan_full_repo_placement<F>(
        &self,
        repo_root: &str,
        session_id: &str,
        is_session_busy: F,
    ) -> FullRepoPlan
    where
        F: Fn(&str) -> bool,
    {
        if let Some(w) = self.workers.values().find(|w| {
            w.state == WorkerLifecycleState::Active
                && w.repo_root == repo_root
                && w.mode == WorkerMode::FullRepo
                && w.active_sessions.contains(session_id)
        }) {
            return FullRepoPlan::ReuseExisting { worker_id: w.worker_id.clone(), incarnation: w.incarnation };
        }
        if let Some(w) = self.workers.values().find(|w| {
            w.state == WorkerLifecycleState::Active
                && w.repo_root == repo_root
                && w.mode == WorkerMode::FullRepo
                && w.active_sessions.is_empty()
        }) {
            return FullRepoPlan::ReuseIdle { worker_id: w.worker_id.clone(), incarnation: w.incarnation };
        }
        if let Some(w) = self.workers.values().find(|w| {
            w.state == WorkerLifecycleState::Active && w.repo_root.is_empty() && w.active_sessions.is_empty()
        }) {
            return FullRepoPlan::AdoptProbe { worker_id: w.worker_id.clone(), incarnation: w.incarnation };
        }
        if let Some(w) = self.workers.values().find(|w| {
            w.state == WorkerLifecycleState::Active
                && w.repo_root == repo_root
                && w.mode == WorkerMode::FullRepo
                && !w.active_sessions.is_empty()
                && w.active_sessions.iter().all(|sid| !is_session_busy(sid))
        }) {
            return FullRepoPlan::EvictAndReuse {
                worker_id: w.worker_id.clone(),
                incarnation: w.incarnation,
                evict_sessions: w.active_sessions.iter().cloned().collect(),
            };
        }
        FullRepoPlan::SpawnElastic
    }

    /// Place `(repo_root, session_id)` onto an existing warm worker or allocate a new one.
    pub fn place_session(
        &mut self,
        repo_root: &str,
        session_id: &str,
        needs_full_mode: bool,
        now_ms: u64,
    ) -> SessionPlacement {
        self.total_placements += 1;
        let target_mode = if needs_full_mode { WorkerMode::FullRepo } else { WorkerMode::BatchWorktree };

        let existing_id = self
            .workers
            .values()
            .filter(|w| w.state == WorkerLifecycleState::Active && w.repo_root == repo_root && w.mode == target_mode)
            .find(|w| match target_mode {
                WorkerMode::BatchWorktree => true,
                WorkerMode::FullRepo => w.active_sessions.is_empty() || w.active_sessions.contains(session_id),
            })
            .map(|w| w.worker_id.clone())
            .or_else(|| {
                self.workers
                    .values()
                    .find(|w| w.state == WorkerLifecycleState::Active && w.repo_root.is_empty() && w.active_sessions.is_empty())
                    .map(|w| w.worker_id.clone())
            });

        if let Some(worker_id) = existing_id {
            let incarnation = if let Some(w) = self.workers.get_mut(&worker_id) {
                if w.repo_root.is_empty() {
                    w.repo_root = repo_root.to_string();
                    w.mode = target_mode;
                }
                w.is_probe = false;
                w.active_sessions.insert(session_id.to_string());
                w.last_used_ms = now_ms;
                w.incarnation
            } else {
                0
            };
            self.warm_reuse_hits += 1;
            return SessionPlacement {
                worker_id,
                incarnation,
                mode: target_mode,
                reused_warm_worker: true,
                temperature: SessionTemperature::Hot,
            };
        }

        self.next_worker_seq += 1;
        self.next_incarnation += 1;
        let worker_id = format!(
            "{}-{}",
            match target_mode {
                WorkerMode::FullRepo => "full",
                WorkerMode::BatchWorktree => "batch",
            },
            self.next_worker_seq
        );
        let incarnation = self.next_incarnation;
        let mut active_sessions = BTreeSet::new();
        active_sessions.insert(session_id.to_string());
        self.workers.insert(
            worker_id.clone(),
            WorkerDescriptor {
                worker_id: worker_id.clone(),
                incarnation,
                seq: 0,
                repo_root: repo_root.to_string(),
                mode: target_mode,
                pid: None,
                state: WorkerLifecycleState::Active,
                is_probe: false,
                active_sessions,
                touched_files: BTreeSet::new(),
                last_used_ms: now_ms,
            },
        );
        SessionPlacement {
            worker_id,
            incarnation,
            mode: target_mode,
            reused_warm_worker: false,
            temperature: SessionTemperature::Hot,
        }
    }

    pub fn set_worker_pid(&mut self, worker_id: &str, pid: u32) -> Result<(), PoolError> {
        let Some(w) = self.workers.get_mut(worker_id) else {
            return Err(PoolError::WorkerNotFound(worker_id.to_string()));
        };
        w.pid = Some(pid);
        Ok(())
    }

    pub fn bump_incarnation(&mut self, worker_id: &str, now_ms: u64) -> Option<u64> {
        let w = self.workers.get_mut(worker_id)?;
        self.next_incarnation += 1;
        w.incarnation = self.next_incarnation;
        w.seq = 0;
        w.state = WorkerLifecycleState::Active;
        w.last_used_ms = now_ms;
        Some(w.incarnation)
    }

    pub fn note_session_file(&mut self, worker_id: &str, session_file: &str) {
        if let Some(w) = self.workers.get_mut(worker_id) {
            w.touched_files.insert(session_file.to_string());
        }
    }

    pub fn release_session(&mut self, worker_id: &str, session_id: &str, now_ms: u64) {
        if let Some(w) = self.workers.get_mut(worker_id) {
            w.active_sessions.remove(session_id);
            w.last_used_ms = now_ms;
        }
    }

    /// Move a worker into `Draining` state until its process exits (`settle_draining_worker`).
    pub fn mark_draining(&mut self, worker_id: &str) -> Option<(u64, Vec<String>)> {
        let mut w = self.workers.remove(worker_id)?;
        w.state = WorkerLifecycleState::Draining;
        let sessions: Vec<String> = w.active_sessions.iter().cloned().collect();
        let inc = w.incarnation;
        self.draining.insert(
            worker_id.to_string(),
            DrainingRecord {
                worker_id: w.worker_id,
                incarnation: inc,
                seq: w.seq,
                sessions: w.active_sessions,
                files: w.touched_files,
            },
        );
        Some((inc, sessions))
    }

    pub fn settle_draining_worker(&mut self, worker_id: &str, incarnation: u64) -> bool {
        let matches = self.draining.get(worker_id).is_some_and(|d| d.incarnation == incarnation);
        if matches {
            self.draining.remove(worker_id);
            true
        } else {
            false
        }
    }

    pub fn is_session_draining(&self, session_id: &str, session_file: Option<&str>) -> bool {
        self.draining.values().any(|d| {
            d.sessions.contains(session_id)
                || session_file.is_some_and(|sf| d.files.contains(sf))
        })
    }

    pub fn is_current_incarnation(&self, worker_id: &str, incarnation: u64) -> bool {
        self.workers
            .get(worker_id)
            .is_some_and(|w| w.state == WorkerLifecycleState::Active && w.incarnation == incarnation)
    }

    pub fn record_inbound_seq(&mut self, worker_id: &str, incarnation: u64, seq: u64, now_ms: u64) -> bool {
        let Some(w) = self.workers.get_mut(worker_id) else { return false; };
        if w.state != WorkerLifecycleState::Active || w.incarnation != incarnation || seq <= w.seq {
            return false;
        }
        w.seq = seq;
        w.last_used_ms = now_ms;
        true
    }

    pub fn retire_worker(&mut self, worker_id: &str) -> Option<WorkerDescriptor> {
        self.draining.remove(worker_id);
        self.workers.remove(worker_id)
    }

    pub fn current_workers(&self) -> Vec<CurrentWorkerEntry> {
        let mut out: Vec<CurrentWorkerEntry> = self
            .workers
            .values()
            .map(|w| CurrentWorkerEntry {
                worker_id: w.worker_id.clone(),
                incarnation: w.incarnation,
                seq: w.seq,
                state: w.state,
            })
            .collect();
        for d in self.draining.values() {
            out.push(CurrentWorkerEntry {
                worker_id: d.worker_id.clone(),
                incarnation: d.incarnation,
                seq: d.seq,
                state: WorkerLifecycleState::Draining,
            });
        }
        out
    }

    pub fn active_workers(&self) -> Vec<&WorkerDescriptor> {
        self.workers.values().filter(|w| w.state == WorkerLifecycleState::Active).collect()
    }

    pub fn worker_count(&self) -> usize { self.workers.len() }
    pub fn draining_count(&self) -> usize { self.draining.len() }
    pub fn warm_reuse_stats(&self) -> (u64, u64) { (self.warm_reuse_hits, self.total_placements) }
    pub fn get_worker(&self, worker_id: &str) -> Option<&WorkerDescriptor> { self.workers.get(worker_id) }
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
    fn default() -> Self { Self::new(DEFAULT_MAX_CONCURRENT_LSP).expect("default cap is valid") }
}

impl LspCapTracker {
    pub fn new(max_concurrent: usize) -> Result<Self, PoolError> {
        if max_concurrent == 0 || max_concurrent > 3 {
            return Err(PoolError::InvalidLspCap(max_concurrent));
        }
        Ok(Self { max_concurrent, servers: HashMap::new() })
    }

    pub fn max_concurrent(&self) -> usize { self.max_concurrent }
    pub fn active_count(&self) -> usize { self.servers.len() }

    pub fn acquire(&mut self, server_key: &str, cwd: &str, pid: Option<u32>, now_ms: u64) -> LspAcquireOutcome {
        if let Some(slot) = self.servers.get_mut(server_key) {
            slot.active_leases += 1;
            slot.last_used_ms = now_ms;
            if pid.is_some() { slot.pid = pid; }
            return LspAcquireOutcome { server_key: server_key.to_string(), reused: true, evicted: Vec::new() };
        }
        let mut evicted = Vec::new();
        while self.servers.len() >= self.max_concurrent {
            let victim_key = self
                .servers
                .values()
                .filter(|s| s.active_leases == 0)
                .min_by_key(|s| (s.last_used_ms, &s.server_key))
                .or_else(|| self.servers.values().min_by_key(|s| (s.active_leases, s.last_used_ms, &s.server_key)))
                .map(|s| s.server_key.clone());
            let Some(key) = victim_key else { break; };
            if let Some(removed) = self.servers.remove(&key) { evicted.push(removed); }
        }
        self.servers.insert(
            server_key.to_string(),
            LspServerSlot { server_key: server_key.to_string(), cwd: cwd.to_string(), pid, active_leases: 1, last_used_ms: now_ms },
        );
        LspAcquireOutcome { server_key: server_key.to_string(), reused: false, evicted }
    }

    pub fn release_lease(&mut self, server_key: &str, now_ms: u64) {
        if let Some(slot) = self.servers.get_mut(server_key) {
            slot.active_leases = slot.active_leases.saturating_sub(1);
            slot.last_used_ms = now_ms;
        }
    }

    pub fn remove_server(&mut self, server_key: &str) -> Option<LspServerSlot> { self.servers.remove(server_key) }
    pub fn list_active(&self) -> Vec<LspServerSlot> { self.servers.values().cloned().collect() }
}
