use super::*;

impl SupervisorActor {
    pub(super) fn on_rpc_completed(
        &mut self,
        worker_id: &str,
        inc: u64,
        method: &str,
        sid: &str,
        res: Result<Value, String>,
        now_ms: u64,
    ) {
        if method == "open_session" && !self.sessions.get(sid).is_some_and(|s| {
            matches!(&s.observed, ObservedState::Hydrating { worker_id: w, incarnation: i } if w == worker_id && *i == inc)
        }) {
            return;
        }
        match (method, res) {
            ("steer", res) => self.finish_steer(sid, res, now_ms),
            ("attachment_chunk", _) => {} // final RPC validates completeness and reports any missing part
            ("open_session", Ok(val)) => {
                if let Some(sf) = val.get("sessionFile").and_then(Value::as_str) {
                    self.pool.note_session_file(worker_id, sf);
                    if let Some(s) = self.sessions.get_mut(sid) {
                        s.session_file = Some(sf.to_string());
                        let _ = self.mtp.upsert_session_meta(&s.summary, Some(sf));
                    }
                }
                if let Some(auth_v) = val.get("auth").filter(|v| v.is_object()) {
                    self.set_auth_status(parse_auth_status(auth_v));
                }
                let ro = val.get("readOnly").and_then(Value::as_bool) == Some(true);
                if let Some(s) = self.sessions.get_mut(sid) {
                    s.mark_hot(worker_id.to_string(), inc, ro);
                    s.conversation.view.local_root = val["localRoot"].as_str().map(str::to_owned);
                    if let Some(root) = s.conversation.view.local_root.as_deref() {
                        let _ = self.mtp.set_setting(&format!("local_root:{sid}"), root);
                    }
                    s.conversation.view.model = val["activeModel"].as_str().map(str::to_owned);
                    s.conversation.view.vision = val["vision"].as_bool();
                    s.conversation.view.predictions = val["predictions"].as_bool().unwrap_or(false);
                    s.conversation.view.aside_steering = val["asideSteering"].as_bool().unwrap_or(false);
                }
                self.flush_composer(sid, None, now_ms);
                let _ = self.mtp.update_temperature(sid, SessionTemperature::Hot);
                self.publish_session(sid, true);
                self.pump_session(sid, now_ms);
            }
            ("open_session", Err(err)) => {
                self.flush_composer(sid, Some(&err), now_ms);
                self.pool.release_session(worker_id, sid, now_ms);
                if let Some(s) = self.sessions.get_mut(sid) {
                    if is_lease_lock_error_msg(&err) {
                        s.external_read_only = true;
                    }
                    s.observed = ObservedState::ColdMtp;
                    s.ops.clear_all();
                    s.last_error = Some(err);
                }
                self.publish_session(sid, false);
            }
            ("evict_cold", Ok(val)) if val.get("ok").and_then(Value::as_bool) == Some(true) => {
                self.pool.release_session(worker_id, sid, now_ms);
                if let Some(s) = self.sessions.get_mut(sid) {
                    s.mark_cold();
                    let _ = self.mtp.update_temperature(sid, SessionTemperature::ColdMtp);
                    if let Some(sf) = s.session_file.as_deref() {
                        if let Ok(m) = std::fs::metadata(sf) {
                            let mt = m
                                .modified()
                                .ok()
                                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                                .map_or(0, |d| d.as_millis() as i64);
                            let _ = self.mtp.update_session_sync_cursor(sid, Some(sf), m.len(), mt);
                        }
                    }
                }
                self.publish_session(sid, true);
                self.pump_all_sessions(now_ms);
            }
            ("evict_cold", _) => {
                if let Some(s) = self.sessions.get_mut(sid) {
                    if matches!(s.ops.in_flight(), Some(SessionOp::EvictCold { .. })) {
                        s.ops.complete_in_flight();
                    }
                }
            }
            ("probe_auth" | "check_auth" | "configure_auth", Ok(val)) => {
                self.set_auth_status(parse_auth_status(&val))
            }
            ("probe_auth" | "check_auth" | "configure_auth", Err(err)) => self.set_auth_status(AuthStatus {
                configured: false,
                provider: None,
                model_id: None,
                reason: Some(err),
            }),
            ("get_session_history", Ok(hist))
                if self.mtp.reconcile_history_entries(sid, &hist, now_ms as i64).is_ok() =>
            {
                if let Some(s) = self.sessions.get_mut(sid) {
                    s.needs_reconcile = false;
                    s.disconnect_reason = None;
                }
                self.publish_session(sid, false);
            }
            ("send_prompt", Err(err)) => {
                if let Some(s) = self.sessions.get_mut(sid) {
                    if is_lease_lock_error_msg(&err) {
                        s.external_read_only = true;
                    }
                    s.finish_live_turn(Some(err), None, now_ms);
                    s.complete_prompt(true, false);
                }
                self.flush_composer(sid, None, now_ms);
                self.publish_session(sid, true);
                self.pump_session(sid, now_ms);
            }
            (_, Err(err)) => {
                if let Some(s) = self.sessions.get_mut(sid) {
                    s.last_error = Some(err);
                }
                self.publish_session(sid, false);
            }
            _ => {}
        }
    }
}
