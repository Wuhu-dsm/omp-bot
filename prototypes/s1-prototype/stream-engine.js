/**
 * omp-bot S1 统一事件流状态机与 60fps rAF 双驱动演播引擎
 * - 基于 requestAnimationFrame 连续帧率吐字（思考 / 工具参数 / 工具输出 / 正文 / TTSR）
 * - 支持毫秒级暂停/续播、0.5x/1x/2x 倍速、关键节点直达与随时真实插话/排队/中止
 */
window.createOmpStreamEngine = function createOmpStreamEngine({ DATA, SCENARIOS, getSettings, onUpdate, onPatchDom, onToast }) {
  const runtimes = new Map();
  let speed = 1; // 0.5 | 1 | 2
  let activeSessionId = "sess-basic";
  let timerId = null;
  let rafId = null;
  let tickTimerId = null;
  let elapsedIntervalId = null;
  let runGen = 0;

  function findSessionMeta(sessionId) {
    for (const p of DATA.projects) {
      const s = p.sessions.find((item) => item.id === sessionId);
      if (s) return { project: p, session: s };
    }
    return { project: DATA.projects[0], session: DATA.projects[0].sessions[0] };
  }

  function createEmptyRuntime(sessionId) {
    const { session } = findSessionMeta(sessionId);
    const scenario = SCENARIOS[session.scenarioId] || SCENARIOS["sc-basic"];
    return {
      sessionId,
      scenario,
      playback: "idle", // idle | playing | paused | blocked | done | aborted
      runState: "idle", // idle | running | pause | pending | unknown
      stepIdx: 0,
      blocks: [],
      pinnedIds: new Set(),
      activeBlockId: null,
      subagents: [],
      queue: { liveSteered: [], followUp: [] },
      pendingUi: null,
      stageLabel: "准备就绪",
      model: session.model,
      thinking: session.thinking,
      telemetry: { ...session.telemetry },
      elapsedSec: 0,
      hasInitialized: false,
      backgroundPending: null,
    };
  }

  function getRuntime(sessionId) {
    if (!runtimes.has(sessionId)) {
      runtimes.set(sessionId, createEmptyRuntime(sessionId));
    }
    return runtimes.get(sessionId);
  }

  function clearTimers() {
    runGen++;
    if (timerId) { clearTimeout(timerId); timerId = null; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (tickTimerId) { clearInterval(tickTimerId); tickTimerId = null; }
    if (elapsedIntervalId) { clearInterval(elapsedIntervalId); elapsedIntervalId = null; }
  }

  function scaledMs(ms) {
    return Math.max(12, Math.round(ms / speed));
  }

  function ensureElapsedTicker(rt) {
    if (elapsedIntervalId) clearInterval(elapsedIntervalId);
    const myGen = runGen;
    elapsedIntervalId = setInterval(() => {
      if (myGen !== runGen || rt.playback !== "playing") return;
      rt.elapsedSec += 1;
      onPatchDom({ type: "elapsed", sessionId: rt.sessionId, elapsedSec: rt.elapsedSec });
    }, scaledMs(1000));
  }

  /** 聚焦自动收拢：离开上一个活跃思考/工具块时平滑折叠（用户手动点开过则锁定不折叠） */
  function collapsePreviousActive(rt, nextId) {
    if (!rt.activeBlockId || rt.activeBlockId === nextId) return;
    const prev = rt.blocks.find((b) => b.id === rt.activeBlockId);
    if (prev && (prev.kind === "thinking" || prev.kind === "tool") && !prev.error && !prev.spill && !rt.pinnedIds.has(prev.id)) {
      prev.collapsed = true;
      prev.streaming = false;
    } else if (prev) {
      prev.streaming = false;
    }
  }

  /** 60fps requestAnimationFrame 连续顺滑吐字引擎 */
  function streamCharsSmooth(rt, fullText, charsPerSec, onChunk, onDone, startPos = 0) {
    const myGen = runGen;
    const len = fullText.length;
    let pos = Math.min(len, Math.max(0, startPos));
    if (pos >= len) {
      onChunk(fullText, true);
      onDone();
      return;
    }
    let lastTs = performance.now();
    let budget = 0;

    function frame(now) {
      if (myGen !== runGen || rt.playback !== "playing") return;
      const dt = Math.min(0.06, Math.max(0.004, (now - lastTs) / 1000));
      lastTs = now;
      budget += dt * charsPerSec * speed;
      const stepChars = Math.floor(budget);
      if (stepChars >= 1) {
        budget -= stepChars;
        const nextPos = Math.min(len, pos + stepChars);
        if (nextPos !== pos) {
          pos = nextPos;
          onChunk(fullText.slice(0, pos), pos >= len);
        }
      }
      if (pos >= len) {
        rafId = null;
        onDone();
      } else {
        rafId = requestAnimationFrame(frame);
      }
    }
    rafId = requestAnimationFrame(frame);
  }

  function syncSessionSummaryStatus(rt) {
    const { session } = findSessionMeta(rt.sessionId);
    if (!session) return;
    if (rt.runState === "running" || rt.runState === "pause") session.status = "running";
    else if (rt.runState === "pending" || rt.runState === "unknown") session.status = "pending";
    else if (rt.playback === "done") session.status = "done";
    else session.status = "idle";
  }

  function finishTurnOrConsumeFollowUp(rt) {
    if (rt.queue.followUp.length > 0) {
      const nextFollow = rt.queue.followUp.shift();
      appendDynamicFollowUpTurn(rt, nextFollow.text, "排队追问自动接续");
      return true;
    }
    return false;
  }

  function appendDynamicFollowUpTurn(rt, userText, sourceLabel) {
    const turnNum = rt.blocks.filter((b) => b.kind === "user").length + 1;
    const uid = `dyn-u-${Date.now()}`;
    const thId = `dyn-th-${Date.now()}`;
    const tlId = `dyn-tl-${Date.now()}`;
    const txId = `dyn-tx-${Date.now()}`;

    rt.playback = "playing";
    rt.runState = "running";
    rt.stageLabel = sourceLabel || "处理追加指令";
    syncSessionSummaryStatus(rt);

    rt.blocks.push({ id: uid, kind: "user", turnNum, text: userText, tag: sourceLabel });
    onUpdate({ reason: "structure", sessionId: rt.sessionId });

    const steps = [
      {
        type: "thinking",
        id: thId,
        durationSec: 0.9,
        text: `已接收${sourceLabel || "新指令"}：「${userText}」。正在结合当前上下文增量校验并响应…`,
      },
      {
        type: "tool",
        id: tlId,
        name: "Read",
        intent: "复核受影响模块与契约快照",
        argsPreview: '{ "scope": "active-session-cwd" }',
        outputLines: [
          `[exec] 已根据指令「${userText.slice(0, 32)}」重新校验依赖与增量边界`,
          "[pass] 一致性检查通过",
        ],
      },
      {
        type: "text",
        id: txId,
        text: `已按你的${sourceLabel === "插话改向" ? "插话改向" : "指令"}「**${userText}**」完成处理并同步更新当前会话状态。`,
      },
      { type: "telemetry", contextUsed: Math.min(192000, rt.telemetry.contextUsed + 4800), totalTokens: rt.telemetry.totalTokens, totalCost: rt.telemetry.totalCost, cacheHitPct: rt.telemetry.cacheHitPct },
      { type: "agent_end" },
    ];

    rt.scenario = { ...rt.scenario, steps: [...rt.scenario.steps.slice(0, rt.stepIdx), ...steps] };
    ensureElapsedTicker(rt);
    runNextStep(rt);
  }

  function applyStepInstant(rt, step) {
    switch (step.type) {
      case "user_msg":
        rt.blocks.push({ id: `u-${rt.stepIdx}`, kind: "user", turnNum: step.turnNum, text: step.text, preImport: Boolean(step.preImport) });
        break;
      case "agent_start":
        rt.runState = "running";
        rt.stageLabel = step.label || "执行中";
        break;
      case "thinking":
        collapsePreviousActive(rt, step.id);
        rt.blocks.push({ id: step.id, kind: "thinking", text: step.text, durationSec: step.durationSec, collapsed: !rt.pinnedIds.has(step.id), streaming: false });
        rt.activeBlockId = step.id;
        break;
      case "tool":
        collapsePreviousActive(rt, step.id);
        rt.blocks.push({
          id: step.id,
          kind: "tool",
          name: step.name,
          intent: step.intent,
          argsPreview: step.argsPreview,
          outputLines: [...step.outputLines],
          outputPartial: step.outputLines.join("\n"),
          spill: step.spill || null,
          collapsed: !step.spill && !rt.pinnedIds.has(step.id),
          streaming: false,
          byteCounter: step.spill ? "30.0 MiB → 1,045 B 帧" : null,
        });
        rt.activeBlockId = step.id;
        break;
      case "image":
        rt.blocks.push({ id: step.id, kind: "image", title: step.title, caption: step.caption, svgKind: step.svgKind });
        break;
      case "text":
        collapsePreviousActive(rt, step.id);
        rt.blocks.push({ id: step.id, kind: "text", text: step.text, streaming: false, preImport: Boolean(step.preImport) });
        rt.activeBlockId = step.id;
        break;
      case "subagent_batch":
        rt.subagents = step.subagents.map((s) => ({ ...s, log: [...s.log] }));
        rt.blocks.push({ id: `subgrp-${rt.stepIdx}`, kind: "subagents" });
        break;
      case "subagent_log": {
        const sub = rt.subagents.find((s) => s.id === step.subId);
        if (sub) {
          sub.log.push(step.line);
          sub.elapsed = step.elapsed;
          sub.tokens = step.tokens;
          if (step.done) { sub.status = "done"; if (step.summary) sub.summary = step.summary; }
        }
        break;
      }
      case "agent_pause":
        rt.runState = "pause";
        rt.blocks.push({ id: step.id, kind: "agent_pause", reason: step.reason, chips: [...step.chips], resolved: false });
        break;
      case "irc_message":
        rt.blocks.push({ id: `irc-${rt.stepIdx}`, kind: "irc", from: step.from, to: step.to, text: step.text });
        break;
      case "wake_resume": {
        const p = rt.blocks.find((b) => b.id === step.pauseId);
        if (p) p.resolved = true;
        rt.runState = "running";
        break;
      }
      case "ttsr_intercept":
        rt.blocks.push({
          id: step.id,
          kind: "ttsr",
          phase: "done",
          badStreamText: step.badStreamText,
          rule: step.rule,
          goodReplacementText: step.goodReplacementText,
        });
        break;
      case "retry_fallback":
        rt.model = step.toModel;
        rt.thinking = step.toThinking;
        rt.blocks.push({
          id: step.id,
          kind: "retry",
          phase: "done",
          fromModel: step.fromModel,
          toModel: step.toModel,
          reason: step.reason,
          remainingSec: 0,
        });
        break;
      case "compaction":
        rt.blocks.push({
          id: step.id,
          kind: "compaction",
          phase: "done",
          beforeTokens: step.beforeTokens,
          afterTokens: step.afterTokens,
          savedPct: step.savedPct,
          cacheWarming: Boolean(step.cacheWarming),
        });
        break;
      case "plan_doc":
        rt.blocks.push({ id: step.id, kind: "plan_doc", title: step.title, blocks: step.blocks.map((b) => ({ ...b })) });
        break;
      case "goal_todo":
        rt.blocks.push({ id: step.id, kind: "goal_todo", goalTitle: step.goalTitle, progressPct: step.progressPct, todos: step.todos, autoClear: Boolean(step.autoClear) });
        break;
      case "loop_advisor":
        rt.blocks.push({ id: step.id, kind: "loop_advisor", iteration: step.iteration, maxIter: step.maxIter, untilCond: step.untilCond, advisorCost: step.advisorCost, advisorNote: step.advisorNote });
        break;
      case "notice_bar":
        rt.blocks.push({ id: `not-${rt.stepIdx}`, kind: "notice", level: step.level, code: step.code, text: step.text });
        break;
      case "background_pending":
        rt.backgroundPending = { targetSessionId: step.targetSessionId, label: step.label };
        break;
      case "extension_ui":
        rt.pendingUi = { kind: step.kind, payload: step.payload, stepIdx: rt.stepIdx };
        rt.playback = "blocked";
        rt.runState = step.kind === "outcome_unknown" ? "unknown" : "pending";
        break;
      case "turn_diff":
        rt.blocks.push({ id: `td-${rt.stepIdx}`, kind: "turn_diff", turnNum: step.turnNum, filesCount: step.filesCount, add: step.add, del: step.del });
        break;
      case "telemetry":
        rt.telemetry = { ...rt.telemetry, ...step };
        break;
      case "divider":
        rt.blocks.push({ id: `div-${rt.stepIdx}`, kind: "divider", text: step.text });
        break;
      case "agent_end":
        collapsePreviousActive(rt, null);
        rt.activeBlockId = null;
        rt.playback = "done";
        rt.runState = "idle";
        rt.stageLabel = "本轮执行已完成";
        break;
    }
    syncSessionSummaryStatus(rt);
  }

  function runNextStep(rt) {
    const myGen = runGen;
    if (rt.sessionId !== activeSessionId || rt.playback !== "playing") return;

    if (rt.stepIdx >= rt.scenario.steps.length) {
      if (!finishTurnOrConsumeFollowUp(rt)) {
        collapsePreviousActive(rt, null);
        rt.activeBlockId = null;
        rt.playback = "done";
        rt.runState = "idle";
        rt.stageLabel = "演播完成";
        syncSessionSummaryStatus(rt);
        clearTimers();
        onUpdate({ reason: "done", sessionId: rt.sessionId });
      }
      return;
    }

    const step = rt.scenario.steps[rt.stepIdx];
    if (step.stageLabel) rt.stageLabel = step.stageLabel;

    const advance = (waitMs = 220) => {
      if (myGen !== runGen || rt.playback !== "playing") return;
      rt.stepIdx += 1;
      timerId = setTimeout(() => runNextStep(rt), scaledMs(waitMs));
    };

    if (step.type === "thinking") {
      collapsePreviousActive(rt, step.id);
      let blk = rt.blocks.find((b) => b.id === step.id);
      if (!blk) {
        blk = { id: step.id, kind: "thinking", text: "", durationSec: step.durationSec, collapsed: false, streaming: true };
        rt.blocks.push(blk);
      } else {
        blk.streaming = true;
      }
      rt.activeBlockId = step.id;
      onUpdate({ reason: "structure", sessionId: rt.sessionId });

      streamCharsSmooth(
        rt,
        step.text,
        135,
        (partial) => {
          blk.text = partial;
          onPatchDom({ type: "block_text", sessionId: rt.sessionId, blockId: blk.id, text: partial, streaming: true });
        },
        () => {
          blk.streaming = false;
          onPatchDom({ type: "block_text", sessionId: rt.sessionId, blockId: blk.id, text: blk.text, streaming: false });
          advance(260);
        },
        blk.text.length,
      );
      return;
    }

    if (step.type === "text") {
      collapsePreviousActive(rt, step.id);
      let blk = rt.blocks.find((b) => b.id === step.id);
      if (!blk) {
        blk = { id: step.id, kind: "text", text: "", streaming: true, preImport: Boolean(step.preImport) };
        rt.blocks.push(blk);
      } else {
        blk.streaming = true;
      }
      rt.activeBlockId = step.id;
      onUpdate({ reason: "structure", sessionId: rt.sessionId });

      streamCharsSmooth(
        rt,
        step.text,
        115,
        (partial) => {
          blk.text = partial;
          onPatchDom({ type: "block_text", sessionId: rt.sessionId, blockId: blk.id, text: partial, streaming: true });
        },
        () => {
          blk.streaming = false;
          onPatchDom({ type: "block_text", sessionId: rt.sessionId, blockId: blk.id, text: blk.text, streaming: false });
          advance(240);
        },
        blk.text.length,
      );
      return;
    }

    if (step.type === "tool") {
      collapsePreviousActive(rt, step.id);
      let blk = rt.blocks.find((b) => b.id === step.id);
      if (!blk) {
        blk = {
          id: step.id,
          kind: "tool",
          name: step.name,
          intent: step.intent,
          argsPreview: "",
          outputLines: [],
          outputPartial: "",
          spill: null,
          collapsed: false,
          streaming: true,
          byteCounter: step.spill ? "0 KiB" : null,
        };
        rt.blocks.push(blk);
      } else {
        blk.streaming = true;
      }
      rt.activeBlockId = step.id;
      onUpdate({ reason: "structure", sessionId: rt.sessionId });

      const fullOutput = step.outputLines.join("\n");
      streamCharsSmooth(
        rt,
        step.argsPreview || "{}",
        170,
        (partial) => {
          blk.argsPreview = partial;
          onPatchDom({ type: "tool_args", sessionId: rt.sessionId, blockId: blk.id, argsPreview: partial });
        },
        () => {
          // 工具终端输出同样以 60fps 连续流式吐出，并平滑推动字节读数
          streamCharsSmooth(
            rt,
            fullOutput,
            145,
            (partialOut) => {
              blk.outputPartial = partialOut;
              blk.outputLines = partialOut.split("\n");
              if (step.spill) {
                const ratio = partialOut.length / Math.max(1, fullOutput.length);
                const kib = Math.min(268, Math.round(ratio * 268));
                blk.byteCounter = ratio < 0.85 ? `${kib} KiB` : `${kib} KiB · 越限拦截!`;
              }
              onPatchDom({
                type: "tool_output",
                sessionId: rt.sessionId,
                blockId: blk.id,
                outputText: partialOut,
                streaming: true,
                byteCounter: blk.byteCounter,
              });
            },
            () => {
              blk.streaming = false;
              blk.outputPartial = fullOutput;
              blk.outputLines = [...step.outputLines];
              if (step.spill) {
                blk.spill = step.spill;
                blk.byteCounter = "30.0 MiB → 1,045 B 帧";
                onUpdate({ reason: "structure", sessionId: rt.sessionId });
                advance(380);
              } else {
                onPatchDom({
                  type: "tool_output",
                  sessionId: rt.sessionId,
                  blockId: blk.id,
                  outputText: fullOutput,
                  streaming: false,
                  byteCounter: blk.byteCounter,
                });
                advance(260);
              }
            },
            (blk.outputPartial || "").length,
          );
        },
        blk.argsPreview.length,
      );
      return;
    }

    if (step.type === "ttsr_intercept") {
      collapsePreviousActive(rt, step.id);
      let blk = rt.blocks.find((b) => b.id === step.id);
      if (!blk) {
        blk = {
          id: step.id,
          kind: "ttsr",
          phase: "bad",
          badStreamText: "",
          rule: step.rule,
          goodReplacementText: "",
        };
        rt.blocks.push(blk);
      }
      rt.activeBlockId = step.id;
      onUpdate({ reason: "structure", sessionId: rt.sessionId });

      const startRewrite = () => {
        if (myGen !== runGen || rt.playback !== "playing") return;
        blk.phase = "rewriting";
        onUpdate({ reason: "structure", sessionId: rt.sessionId });
        streamCharsSmooth(
          rt,
          step.goodReplacementText,
          120,
          (partial) => {
            blk.goodReplacementText = partial;
            onPatchDom({ type: "ttsr_good", sessionId: rt.sessionId, blockId: blk.id, text: partial, streaming: true });
          },
          () => {
            blk.phase = "done";
            onUpdate({ reason: "structure", sessionId: rt.sessionId });
            advance(280);
          },
          blk.goodReplacementText.length,
        );
      };

      if (blk.phase === "rewriting" || blk.phase === "struck") {
        timerId = setTimeout(startRewrite, scaledMs(blk.phase === "struck" ? 450 : 120));
        return;
      }

      streamCharsSmooth(
        rt,
        step.badStreamText,
        125,
        (partial) => {
          blk.badStreamText = partial;
          onPatchDom({ type: "ttsr_bad", sessionId: rt.sessionId, blockId: blk.id, text: partial });
        },
        () => {
          blk.phase = "struck";
          onUpdate({ reason: "structure", sessionId: rt.sessionId });
          timerId = setTimeout(startRewrite, scaledMs(820));
        },
        blk.badStreamText.length,
      );
      return;
    }

    if (step.type === "retry_fallback") {
      collapsePreviousActive(rt, step.id);
      let blk = rt.blocks.find((b) => b.id === step.id);
      if (!blk) {
        blk = {
          id: step.id,
          kind: "retry",
          phase: "counting",
          fromModel: step.fromModel,
          toModel: step.toModel,
          reason: step.reason,
          remainingSec: step.countdownSec,
          totalSec: step.countdownSec,
        };
        rt.blocks.push(blk);
      }
      rt.activeBlockId = step.id;
      onUpdate({ reason: "structure", sessionId: rt.sessionId });

      let lastTick = performance.now();
      const tickCountdown = (now) => {
        if (myGen !== runGen || rt.playback !== "playing") return;
        const dt = (now - lastTick) / 1000;
        lastTick = now;
        blk.remainingSec = Math.max(0, blk.remainingSec - dt * speed);
        onPatchDom({ type: "retry_tick", sessionId: rt.sessionId, blockId: blk.id, remainingSec: blk.remainingSec, totalSec: blk.totalSec });
        if (blk.remainingSec <= 0) {
          rafId = null;
          blk.phase = "done";
          rt.model = step.toModel;
          rt.thinking = step.toThinking;
          onUpdate({ reason: "structure", sessionId: rt.sessionId });
          onToast(`已自动回退切换至 ${step.toModel} 并续跑`);
          advance(320);
        } else {
          rafId = requestAnimationFrame(tickCountdown);
        }
      };
      rafId = requestAnimationFrame(tickCountdown);
      return;
    }

    if (step.type === "compaction") {
      collapsePreviousActive(rt, step.id);
      let blk = rt.blocks.find((b) => b.id === step.id);
      if (!blk) {
        blk = {
          id: step.id,
          kind: "compaction",
          phase: "scanning",
          beforeTokens: step.beforeTokens,
          afterTokens: step.afterTokens,
          savedPct: step.savedPct,
          cacheWarming: Boolean(step.cacheWarming),
        };
        rt.blocks.push(blk);
      }
      onUpdate({ reason: "structure", sessionId: rt.sessionId });
      timerId = setTimeout(() => {
        if (myGen !== runGen || rt.playback !== "playing") return;
        blk.phase = "done";
        onUpdate({ reason: "structure", sessionId: rt.sessionId });
        advance(320);
      }, scaledMs(950));
      return;
    }

    if (step.type === "extension_ui") {
      applyStepInstant(rt, step);
      clearTimers();
      rt.stepIdx += 1;
      onUpdate({ reason: "blocked", sessionId: rt.sessionId });
      return;
    }

    applyStepInstant(rt, step);
    onUpdate({ reason: step.type === "telemetry" ? "telemetry" : "structure", sessionId: rt.sessionId });
    if (step.type === "agent_end") {
      if (!finishTurnOrConsumeFollowUp(rt)) {
        clearTimers();
        onUpdate({ reason: "done", sessionId: rt.sessionId });
      }
      return;
    }
    const waitMap = {
      user_msg: 180,
      agent_start: 220,
      subagent_batch: 340,
      subagent_log: 460,
      agent_pause: 480,
      irc_message: 380,
      wake_resume: 280,
      plan_doc: 460,
      goal_todo: 420,
      loop_advisor: 480,
      background_pending: 300,
      telemetry: 100,
    };
    advance(waitMap[step.type] || 240);
  }

  function startOrResume(sessionId, restart = false) {
    activeSessionId = sessionId;
    if (restart) {
      runtimes.set(sessionId, createEmptyRuntime(sessionId));
    }
    const rt = getRuntime(sessionId);
    clearTimers();
    rt.hasInitialized = true;

    if (rt.playback === "blocked") {
      onUpdate({ reason: "blocked", sessionId });
      return;
    }
    if (rt.playback === "done" && !restart) {
      onUpdate({ reason: "sync", sessionId });
      return;
    }

    rt.playback = "playing";
    rt.runState = rt.blocks.some((b) => b.kind === "agent_pause" && !b.resolved) ? "pause" : "running";
    syncSessionSummaryStatus(rt);
    ensureElapsedTicker(rt);
    onUpdate({ reason: "play", sessionId });
    runNextStep(rt);
  }

  function enterSession(sessionId) {
    activeSessionId = sessionId;
    const rt = getRuntime(sessionId);
    clearTimers();
    if (!rt.hasInitialized) {
      if (rt.scenario.autoPlayOnEnter) {
        startOrResume(sessionId, true);
        return;
      }
      rt.hasInitialized = true;
      while (rt.stepIdx < rt.scenario.steps.length) {
        applyStepInstant(rt, rt.scenario.steps[rt.stepIdx]);
        rt.stepIdx += 1;
      }
      rt.playback = "done";
      rt.runState = "idle";
      syncSessionSummaryStatus(rt);
    } else if (rt.playback === "playing") {
      ensureElapsedTicker(rt);
      runNextStep(rt);
    }
    onUpdate({ reason: "enter", sessionId });
  }

  function pausePlayback() {
    const rt = getRuntime(activeSessionId);
    if (rt.playback !== "playing") return;
    clearTimers();
    rt.playback = "paused";
    onUpdate({ reason: "pause", sessionId: activeSessionId });
  }

  function resumePlayback() {
    const rt = getRuntime(activeSessionId);
    if (rt.playback === "paused") {
      startOrResume(activeSessionId, false);
    }
  }

  function togglePlayPause() {
    const rt = getRuntime(activeSessionId);
    if (rt.playback === "playing") pausePlayback();
    else if (rt.playback === "paused") resumePlayback();
    else if (rt.playback === "done" || rt.playback === "aborted" || rt.playback === "idle") startOrResume(activeSessionId, true);
  }

  function setSpeed(next) {
    speed = next;
    const rt = getRuntime(activeSessionId);
    if (rt.playback === "playing") ensureElapsedTicker(rt);
    onUpdate({ reason: "speed", sessionId: activeSessionId });
  }

  function jumpNextKeyframe() {
    const rt = getRuntime(activeSessionId);
    clearTimers();
    if (rt.playback === "blocked") {
      onToast("当前正停在人工阻塞卡，请先处理停驻区交互");
      return;
    }
    while (rt.stepIdx < rt.scenario.steps.length) {
      const step = rt.scenario.steps[rt.stepIdx];
      applyStepInstant(rt, step);
      rt.stepIdx += 1;
      if (step.type === "extension_ui" || step.keyframe) break;
    }
    if (rt.playback !== "blocked" && rt.stepIdx >= rt.scenario.steps.length) {
      rt.playback = "done";
      rt.runState = "idle";
    } else if (rt.playback !== "blocked") {
      rt.playback = "paused";
      rt.stageLabel = rt.scenario.steps[rt.stepIdx - 1]?.stageLabel || "已跳至关键节点";
    }
    syncSessionSummaryStatus(rt);
    onUpdate({ reason: "jump", sessionId: activeSessionId });
  }

  function jumpToEnd() {
    const rt = getRuntime(activeSessionId);
    clearTimers();
    if (rt.pendingUi) {
      resolvePendingUi({ autoResolved: true, summary: "已按默认推荐自动结算" }, true);
    }
    while (rt.stepIdx < rt.scenario.steps.length) {
      const step = rt.scenario.steps[rt.stepIdx];
      applyStepInstant(rt, step);
      rt.stepIdx += 1;
      if (step.type === "extension_ui") {
        resolvePendingUi({ autoResolved: true, summary: "已按默认推荐完成核对" }, true);
      }
    }
    rt.playback = "done";
    rt.runState = "idle";
    rt.stageLabel = "演播已直达终态";
    syncSessionSummaryStatus(rt);
    onUpdate({ reason: "done", sessionId: activeSessionId });
  }

  function resolvePendingUi(resolution, silent = false) {
    const rt = getRuntime(activeSessionId);
    if (!rt.pendingUi) return;
    const { kind } = rt.pendingUi;
    rt.pendingUi = null;
    rt.blocks.push({
      id: `rcpt-${Date.now()}`,
      kind: "receipt",
      uiKind: kind,
      summary: resolution.summary || "已确认",
    });
    if (!silent) {
      rt.playback = "playing";
      rt.runState = "running";
      rt.stageLabel = "收到回执，继续执行";
      syncSessionSummaryStatus(rt);
      ensureElapsedTicker(rt);
      onUpdate({ reason: "resolved", sessionId: activeSessionId });
      runNextStep(rt);
    }
  }

  function abortCurrentRun() {
    const rt = getRuntime(activeSessionId);
    if (rt.playback !== "playing" && rt.playback !== "paused") return;
    clearTimers();
    for (const blk of rt.blocks) {
      if (blk.streaming) blk.streaming = false;
    }
    rt.blocks.push({
      id: `aborted-${Date.now()}`,
      kind: "aborted",
      message: "已收到用户中止请求（error: aborted），保留当前半截输出，随时可续跑或撤回。",
    });
    rt.playback = "aborted";
    rt.runState = "idle";
    rt.stageLabel = "已人工中止";
    syncSessionSummaryStatus(rt);
    onUpdate({ reason: "aborted", sessionId: activeSessionId });
    onToast("已优雅中止当前任务并保留在途输出");
  }

  function submitUserMessage(text, options = {}) {
    const clean = text.trim();
    if (!clean) return;
    const rt = getRuntime(activeSessionId);
    const settings = getSettings();
    const isBusy = rt.playback === "playing" || rt.playback === "paused";

    if (isBusy) {
      const mode = options.forceMode || settings.queuedMessages;
      if (mode === "steer") {
        clearTimers();
        for (const blk of rt.blocks) if (blk.streaming) blk.streaming = false;
        rt.queue.liveSteered.push({ id: `st-${Date.now()}`, text: clean });
        onToast("⚡ 已立即插话（Steer）并切换执行方向");
        appendDynamicFollowUpTurn(rt, clean, "插话改向");
      } else {
        rt.queue.followUp.push({ id: `fu-${Date.now()}`, text: clean });
        onUpdate({ reason: "queue", sessionId: activeSessionId });
        onToast("↳ 已加入排队追问（Follow-up），当前回合结束后自动投递");
      }
      return;
    }

    appendDynamicFollowUpTurn(rt, clean, "");
  }

  function dropFollowUp(id) {
    const rt = getRuntime(activeSessionId);
    rt.queue.followUp = rt.queue.followUp.filter((q) => q.id !== id);
    onUpdate({ reason: "queue", sessionId: activeSessionId });
  }

  function promoteFollowUpToSteer(id) {
    const rt = getRuntime(activeSessionId);
    const item = rt.queue.followUp.find((q) => q.id === id);
    if (!item) return;
    rt.queue.followUp = rt.queue.followUp.filter((q) => q.id !== id);
    submitUserMessage(item.text, { forceMode: "steer" });
  }

  function togglePinBlock(blockId, isOpen) {
    const rt = getRuntime(activeSessionId);
    if (isOpen) rt.pinnedIds.add(blockId);
    else rt.pinnedIds.delete(blockId);
    const blk = rt.blocks.find((b) => b.id === blockId);
    if (blk) blk.collapsed = !isOpen;
  }

  function resetAllRuntimeForWelcomeLaunch(sessionId, promptText) {
    activeSessionId = sessionId;
    const rt = createEmptyRuntime(sessionId);
    rt.hasInitialized = true;
    rt.scenario = {
      ...rt.scenario,
      steps: rt.scenario.steps.map((st, i) => (i === 0 && st.type === "user_msg" ? { ...st, text: promptText } : st)),
    };
    runtimes.set(sessionId, rt);
    startOrResume(sessionId, false);
  }

  return {
    getRuntime,
    getSpeed: () => speed,
    setSpeed,
    enterSession,
    startOrResume,
    pausePlayback,
    resumePlayback,
    togglePlayPause,
    jumpNextKeyframe,
    jumpToEnd,
    resolvePendingUi,
    abortCurrentRun,
    submitUserMessage,
    dropFollowUp,
    promoteFollowUpToSteer,
    togglePinBlock,
    resetAllRuntimeForWelcomeLaunch,
  };
};
