/** 页内会话状态。所有投递均为模拟，只有尚未交付的消息能被撤回。 */
window.createOmpConversations = function createOmpConversations(state, WORKSPACES, samples, findSession) {
  const runs = new Map();
  const answers = window.ompAnswers;
  const originalTitle = findSession("sess-1").session.title;
  let serial = 0;
  const activeRun = () => get(state.activeSessionId);
  const waiting = id => Boolean(runs.get(id)?.requests.length || runs.get(id)?.blocked);
  const busy = id => waiting(id) || runs.get(id)?.streaming;
  const background = id => waiting(id) && (state.scene !== "chat" || state.activeSessionId !== id);

  function get(id) {
    if (!runs.has(id)) {
      const { session } = findSession(id);
      runs.set(id, {
        id, epoch: ++serial, requests: [], queue: [], streaming: false,
        blocks: [{ kind: "text", text: session.snippet }],
      });
    }
    return runs.get(id);
  }

  function ask(run, kind) {
    const spec = samples.requests[kind];
    if (!spec || run.blocked) return;
    run.streaming = true;
    const item = {
      ...spec, tabId: run.id, runtimeEpoch: run.epoch, requestId: ++serial,
      fields: {}, expired: false,
    };
    answers.init(item);
    run.requests.push(item);
  }

  // 模拟接收端按来源校验。答复只表示已送达，不能推断命令的执行结果。
  function respond(request, response) {
    const run = activeRun();
    if (run.blocked || request.tabId !== run.id || request.runtimeEpoch !== run.epoch ||
        run.requests[0]?.requestId !== request.requestId) return false;
    run.requests.shift();
    if (request.expired) {
      run.notice = "请求已失效，答复未送达";
      return false;
    }
    run.notice = "";
    if (request.scopes) {
      run.blocks.push(answers.decision(request, response, !!run.requests.length));
    } else if (request.questions) {
      const rows = response.cancelled ? answers.rows(request, true) : response.value.answers;
      const ended = Boolean(request.sampleEnd && !run.requests.length && !run.queue.length);
      run.blocks.push({ kind: "answers", rows, ended, cancelled: response.cancelled });
      if (ended) run.streaming = false;
    } else run.notice = response.cancelled ? "已取消" : "已提交回复";
    return true;
  }

  // 工具回复和整轮结束是两个事件。待发消息延后本轮结束时，回显保留在原处。
  function completeAnswer(run, stopped = false) {
    const answer = run.blocks.findLast(item => item.kind === "answers");
    if (answer) answer.ended = true;
    // 旧样例不随下一轮恢复播放，停止也不能冒充执行成功。
    run.statusText = "";
    for (const item of run.blocks) {
      if (item.kind === "tool" && item.status === "running") item.status = stopped ? "unfinished" : "done";
      if (item.kind === "text" && item.streaming) item.streaming = false;
    }
  }

  function stop(run = activeRun(), record = true) {
    if (record) completeAnswer(run, true);
    const request = run.requests[0];
    run.streaming = false;
    run.notice = "已停止";
    if (record && request?.questions && !request.scopes) {
      run.blocks.push({ kind: "answers", rows: answers.rows(request, true), stopped: true, ended: true });
      run.notice = "";
    }
    run.requests = [];
    run.paused = run.queue.length > 0;
    run.epoch = ++serial;
  }

  function withdraw(id) {
    const run = activeRun();
    run.queue = run.queue.filter(item => item.id !== id);
    if (run.queue.length <= 1) run.expanded = undefined;
    if (run.editing?.id === id) run.editing = null;
    if (!run.queue.length) run.paused = false;
  }

  // 演示一个消费节点。仍有阻塞请求时，运行中插话也不能越过请求。
  function advance(finish = false) {
    const run = activeRun();
    if (run.blocked || run.requests.length || !run.streaming) return false;
    // 主动新发不等于同意恢复旧队列。即使旧队列暂停，新一轮仍可结束。
    const pending = run.paused ? [] : run.queue;
    const steer = pending.filter(item => item.mode === "steer");
    const next = pending.find(item => item.mode === "followUp");
    const delivery = finish ? [...steer, next].filter(Boolean) : steer.slice(0, 1);
    if (!delivery.length && !finish) return false;
    for (const item of delivery) {
      withdraw(item.id);
      run.blocks.push(item);
    }
    if (finish) {
      completeAnswer(run);
      run.streaming = Boolean(next);
      run.notice = next ? "" : "本轮已结束";
    }
    return true;
  }

  function resume() {
    const run = activeRun();
    if (run.blocked || !run.paused || !run.queue.length) return;
    run.paused = false;
    if (run.streaming || run.requests.length) return;
    run.streaming = true;
    run.notice = "";
    const first = run.queue[0];
    withdraw(first.id);
    run.blocks.push(first);
  }

  function disconnect(kind) {
    const run = activeRun();
    if (run.blocked) return;
    stop(run, false);
    run.expanded = false;
    run.notice = "";
    // 未知结果事件自带已受理的命令，不能把屏幕上仍待审批的操作当成已执行。
    const accepted = run.blocks.findLast(item => item.kind === "decision" && !item.result &&
      ["once", "session", "always"].includes(item.scope));
    const { command, cwd } = accepted || samples;
    run.blocked = { kind, command, cwd, checked: false };
  }

  function reconnect() {
    const run = activeRun();
    if (!run.blocked || (run.blocked.kind === "unknown" && !run.blocked.checked)) return false;
    run.blocked = null;
    return true;
  }

  /** 演示器只操作样例会话，切换请求不重建输入器。 */
  function scene(name) {
    const run = get("sess-1");
    if (name === "background") {
      const other = get("sess-3");
      const { session } = findSession(other.id);
      Object.assign(session, { workerStatus: "ready", pid: 45832 });
      if (!waiting(other.id)) ask(other, "background");
      return;
    }
    if (run.blocked) return;
    if (name === "unknown" || name === "offline") return disconnect(name);
    if (name === "expire") {
      if (run.requests[0]) run.requests[0].expired = true;
      return;
    }
    const nameKey = name === "several" ? "mixed" : name === "select" ? "single" : name;
    const scenario = samples.scenario(nameKey);
    if (!scenario && !["one", "four", "running", "input", "editor", "form"].includes(nameKey)) return;
    const { session } = findSession(run.id);
    Object.assign(session, { workerStatus: "ready", pid: 29412, title: scenario?.title || originalTitle });
    stop(run, false);
    Object.assign(run, {
      sample: nameKey, notice: "", statusText: "", streaming: true, paused: false,
      expanded: undefined, queuePosition: 0, editing: null, openLogs: [], position: undefined,
    });
    if (scenario) {
      run.queue = scenario.queue;
      run.blocks = scenario.blocks;
      run.streaming = scenario.streaming;
      for (const kind of scenario.requests) ask(run, kind);
      return;
    }
    Object.assign(run, samples.example({ one: 1, four: 4 }[nameKey] || 0));
    if (nameKey !== "running") ask(run, samples.requests[nameKey] ? nameKey : "confirm");
  }
  scene("running");

  /** 从指定回答分出本地会话，不复制来源的未决请求、待发消息或草稿。 */
  function fork(item) {
    const source = activeRun();
    const index = source.blocks.indexOf(item);
    if (index < 0) return;
    const { ws, session } = findSession(source.id);
    const id = `fork-${++serial}`;
    ws.sessions.unshift({
      ...session, id, title: "分支 · " + session.title, snippet: item.rows[0].title, updated: "刚刚",
      workerStatus: "asleep", pid: null, pinned: false,
    });
    ws.collapsed = false;
    const run = get(id);
    run.blocks = structuredClone(source.blocks.slice(0, index + 1));
    state.activeSessionId = id;
    state.sidebarCollapsed ||= matchMedia("(max-width: 850px)").matches;
  }

  function submit(message, targets) {
    if (state.scene === "chat" && activeRun().blocked) return false;
    let created;
    if (state.scene === "welcome") {
      const project = targets.project;
      let ws = WORKSPACES.find(w => w.id === project.id);
      if (!ws) {
        ws = { id: project.id, name: project.name, cwd: project.cwd, sessions: [] };
        WORKSPACES.push(ws);
      }
      const now = new Date();
      const title = message.text.split("\n")[0] || message.files.join("、");
      const session = {
        id: `new-${now.getTime()}`, title, snippet: message.text || title, target: targets.snapshot(),
        updated: "刚刚", updatedAt: now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }),
        workerStatus: "asleep", pid: null, pinned: false,
      };
      ws.collapsed = false;
      ws.sessions.unshift(session);
      created = session;
      state.scene = "chat";
      state.activeSessionId = session.id;
      get(session.id).blocks = [];
    }
    const run = activeRun();
    const { session } = findSession(state.activeSessionId);
    const { provider, model, thinking, permission } = message;
    Object.assign(session, { provider, model, thinking, permission, workerStatus: "ready" });
    session.pid ??= 51000 + (++serial);
    if (run.streaming) {
      if (run.queue.length === 1 && !run.editing) run.expanded = false;
      const mode = state.runningSendMode === "steer" ? "steer" : "followUp";
      run.queue.push({ ...message, mode, id: `q-${++serial}` });
    } else {
      run.notice = "";
      run.blocks.push(message);
      run.streaming = true;
      session.used = (session.used || 0) + Math.ceil(message.text.length / 2);
    }
    return created;
  }
  return { activeRun, waiting, busy, background, stop, submit, respond, withdraw, advance, resume, reconnect, scene, fork };
};
