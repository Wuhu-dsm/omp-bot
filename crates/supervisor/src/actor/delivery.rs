//! Serialize opening, sending and evicting against one live Worker binding.
use super::*;

impl SupervisorActor {
    /// User-confirmed retry. It never breaks a lease, promotes the failed
    /// prompt or starts a turn. The Worker must reopen the original file.
    pub(super) fn reopen_for_edit(&mut self, sid: &str, root_id: &str, now_ms: u64) {
        let Some(s) = self.sessions.get_mut(sid) else { return };
        if !s.external_read_only || s.needs_reconcile || s.summary.root_id != root_id
            || s.ops.has_hydrate_pending()
        {
            return;
        }
        if s.is_busy_for_eviction() || s.observed.is_hot() {
            s.last_error = Some("原宿主仍在使用此会话，请等待释放后重试".into());
        } else if !s.session_file.as_deref().is_some_and(|path| Path::new(path).is_file()) {
            s.last_error = Some("无法找到原会话文件，已保留只读状态".into());
        } else {
            let meta = &s.summary;
            s.last_error = None;
            s.ops.push(SessionOp::Hydrate {
                root_id: meta.root_id.clone(), repo_root: meta.repo_root.clone(), cwd: meta.cwd.clone(),
                title: meta.title.clone(), mode: meta.worker_mode, start_meta: meta.start_meta.clone(),
            });
            self.pump_session(sid, now_ms);
            return;
        }
        self.publish_session(sid, false);
    }

    pub(super) fn pump_all_sessions(&mut self, now_ms: u64) {
        for sid in self.sessions.keys().cloned().collect::<Vec<_>>() {
            self.pump_session(&sid, now_ms);
        }
    }

    pub(super) fn pump_session(&mut self, sid: &str, now_ms: u64) {
        loop {
            let Some(op) = self
                .sessions
                .get(sid)
                .and_then(|s| s.ops.in_flight().is_none().then(|| s.ops.peek_next().cloned()).flatten())
            else {
                return;
            };
            match op {
                SessionOp::Hydrate { root_id, repo_root, cwd, title, mode, start_meta } => {
                    if !self.pump_hydrate(sid, root_id, repo_root, cwd, title, mode, start_meta, now_ms) {
                        return;
                    }
                }
                SessionOp::SendPrompt(cmd) => {
                    if self.sessions.get(sid).is_some_and(|s| {
                        s.external_read_only || s.needs_reconcile || s.conversation.failed.is_some() || s.conversation.promoting.is_some()
                    }) {
                        return;
                    }

                    let valid_binding = self
                        .sessions
                        .get(sid)
                        .and_then(|s| s.observed.worker_binding())
                        .filter(|(w, i)| self.pool.is_current_incarnation(w, *i))
                        .map(|(w, _)| w.to_string());
                    let Some(wid) = valid_binding else {
                        if let Some(s) = self.sessions.get_mut(sid) {
                            s.observed = ObservedState::ColdMtp;
                            if let DesiredState::Hot { root_id, repo_root, cwd, title, mode, start_meta } =
                                s.desired.clone()
                            {
                                s.ops.push_front(SessionOp::Hydrate {
                                    root_id,
                                    repo_root,
                                    cwd,
                                    title,
                                    mode,
                                    start_meta,
                                });
                                continue;
                            }
                        }
                        return;
                    };
                    let Some(s) = self.sessions.get_mut(sid) else {
                        return;
                    };
                    if !s.observed.is_hot() {
                        return;
                    }
                    s.ops.start_next();
                    s.begin_live_turn(&cmd.request_id, if cmd.extras.retry { "" } else { &cmd.text }, now_ms);
                    if let Some(c) =
                        self.runtime_config.is_some().then(|| self.workers.get_connected(&wid).ok()).flatten()
                    {
                        if let Err(err) = conversation::send_prompt(c, &cmd, false) {
                            s.finish_live_turn(Some(err), None, now_ms);
                            s.complete_prompt(true, false);
                        }
                    }
                    self.publish_session(sid, true);
                    return;
                }
                SessionOp::EvictCold { force, .. } => {
                    let Some(s) = self.sessions.get_mut(sid) else {
                        return;
                    };
                    let Some((wid, _)) = s.observed.worker_binding().map(|(w, i)| (w.to_string(), i)) else {
                        s.ops.start_next();
                        s.mark_cold();
                        let _ = self.mtp.update_temperature(sid, SessionTemperature::ColdMtp);
                        self.publish_session(sid, false);
                        continue;
                    };
                    if self.runtime_config.is_some() {
                        s.ops.start_next();
                        if let Ok(c) = self.workers.get_connected(&wid) {
                            let _ =
                                c.send_async_rpc("evict_cold", sid, json!({ "sessionId": sid, "force": force }));
                        }
                        return;
                    }
                    s.ops.start_next();
                    s.mark_cold();
                    self.pool.release_session(&wid, sid, now_ms);
                    let _ = self.mtp.update_temperature(sid, SessionTemperature::ColdMtp);
                    self.publish_session(sid, false);
                }
                SessionOp::Remove => {
                    if let Some(mut s) = self.sessions.remove(sid) {
                        let _ = s.approvals.fail_close_all();
                        if let Some((wid, _)) = s.observed.worker_binding() {
                            self.pool.release_session(wid, sid, now_ms);
                        }
                    }
                    self.publish_session(sid, true);
                    return;
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn pump_hydrate(
        &mut self,
        sid: &str,
        root_id: String,
        repo_root: String,
        cwd: String,
        title: String,
        mode: WorkerMode,
        start_meta: Option<omp_protocol::SessionStartMeta>,
        now_ms: u64,
    ) -> bool {
        let sf = self.sessions.get(sid).and_then(|s| s.session_file.clone());
        if self.pool.is_session_draining(sid, sf.as_deref()) {
            return false;
        }
        if self.circuit_breaker_tripped {
            self.flush_composer(sid, Some("工作进程已暂停，请先重连"), now_ms);
            if let Some(s) = self.sessions.get_mut(sid) {
                s.ops.clear_all();
                s.last_error = Some("Worker 连续异常退出触发熔断（60s 内 ≥ 2 次），请重连恢复".into());
            }
            self.publish_session(sid, false);
            return false;
        }
        if probe_external_session_lease(sf.as_deref(), &self.workers.active_pids()) {
            self.flush_composer(sid, Some("会话已被其他进程占用，当前只读"), now_ms);
            if let Some(s) = self.sessions.get_mut(sid) {
                s.ops.clear_all();
                s.external_read_only = true;
                s.last_error = Some(format!("会话「{sid}」的 .jsonl 租约正被其他 OS 进程持有，已进入只读模式"));
            }
            self.publish_session(sid, false);
            return false;
        }
        if sf.is_some() {
            self.on_sync_external_jsonl(sid);
        }
        if mode == WorkerMode::FullRepo {
            if let FullRepoPlan::EvictAndReuse { evict_sessions, .. } =
                self.pool.plan_full_repo_placement(&repo_root, sid, |o| {
                    self.sessions.get(o).is_some_and(SessionActor::is_busy_for_eviction)
                })
            {
                if let Some(prior_sid) = evict_sessions.into_iter().next() {
                    if let Some(p) = self.sessions.get_mut(&prior_sid) {
                        if !p.ops.has_queued_or_inflight() {
                            p.ops.push(SessionOp::EvictCold { force: false, reason: "same_repo_reuse".into() });
                        }
                    }
                    self.pump_session(&prior_sid, now_ms);
                    if self.sessions.get(&prior_sid).is_some_and(|p| p.observed.is_hot()) {
                        return false;
                    }
                }
            }
        }
        let placed = self.pool.place_session(&repo_root, sid, mode == WorkerMode::FullRepo, now_ms);
        if let Some(sf_str) = sf.as_deref() {
            self.pool.note_session_file(&placed.worker_id, sf_str);
        }
        self.update_telemetry(None);
        if let Some(cfg) = self.runtime_config.clone() {
            if let Err(err) = self.ensure_worker_spawned(&placed.worker_id, placed.incarnation, &cfg) {
                self.pool.release_session(&placed.worker_id, sid, now_ms);
                self.flush_composer(sid, Some(&err), now_ms);
                if let Some(s) = self.sessions.get_mut(sid) {
                    s.ops.clear_all();
                    s.last_error = Some(err);
                }
                self.publish_session(sid, false);
                return false;
            }
            let Some(s) = self.sessions.get_mut(sid) else {
                return false;
            };
            s.ops.start_next();
            s.observed =
                ObservedState::Hydrating { worker_id: placed.worker_id.clone(), incarnation: placed.incarnation };
            let spec = omp_protocol::OpenSessionSpec {
                session_id: sid.to_string(),
                root_id,
                repo_root,
                cwd,
                session_file: sf,
                mode,
                title,
                read_only: false,
                start_meta,
            };
            let start = self.workers.get_connected(&placed.worker_id).and_then(|client| {
                client.send_async_rpc("open_session", sid, build_open_params(&cfg, &spec, false))
            });
            if let Err(err) = start {
                self.on_rpc_completed(
                    &placed.worker_id,
                    placed.incarnation,
                    "open_session",
                    sid,
                    Err(err),
                    now_ms,
                );
                return false;
            }
            self.publish_session(sid, false);
            return false;
        }
        let Some(s) = self.sessions.get_mut(sid) else {
            return false;
        };
        s.ops.start_next();
        s.mark_hot(placed.worker_id, placed.incarnation, false);
        self.flush_composer(sid, None, now_ms);
        let _ = self.mtp.update_temperature(sid, SessionTemperature::Hot);
        self.publish_session(sid, false);
        true
    }
}
