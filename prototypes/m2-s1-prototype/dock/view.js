/** 聊天页只在切换会话时挂载。队列、请求和历史分别更新，保留输入法与草稿选区。 */
window.createOmpDock = function createOmpDock({ composer, conversations, showToast, indicators, renderAll }) {
  const history = window.ompDockHistory;
  const queue = window.ompDockQueue;
  const $ = id => document.getElementById(id);
  let view;

  function currentRequest(run, root) {
    const current = run.blocked || run.requests[0];
    if (view.current === current) return;
    view.release?.();
    view.release = null;
    view.current = current;
    root.parentElement.scrollTop = 0;
    root.replaceChildren();
    root.hidden = !current;
    if (!current) return;
    const form = document.createElement("form");
    form.className = "dk-card";
    form.setAttribute("aria-labelledby", "dockTitle");
    form.autocomplete = "off";
    form.onkeydown = e => {
      if (e.key === "Enter" && (e.repeat || e.isComposing || e.keyCode === 229)) e.preventDefault();
    };
    root.append(form);
    requestAnimationFrame(() => {
      if (form.isConnected) root.parentElement.scrollTop = root.parentElement.scrollHeight;
    });
    if (run.blocked) {
      window.ompDockRequest.protection(form, current, () => {
        if (!form.isConnected || !conversations.reconnect()) return;
        refresh();
        $("chatInput").focus({ preventScroll: true });
        showToast(run.paused ? "已恢复连接，待发消息仍暂停" : "已恢复连接");
      });
      return;
    }
    const answer = response => {
      if (!form.isConnected) return;
      const sent = conversations.respond(current, response);
      refresh();
      if (run.requests.length) {
        if (!sent) showToast("请求已失效，答复未送达");
        root.querySelector("form")?.focus({ preventScroll: true });
      } else $("chatInput").focus({ preventScroll: true });
    };
    if (current.questions) view.release = window.mountDockPrompt(form, current, answer, showToast);
    else window.ompDockRequest.mount(form, current, answer);
  }

  /** 对话内容只追加增量。已向上滚动时按原位置阅读，不追赶新消息。 */
  function refresh() {
    indicators();
    if (!view || !$("dockQueue")) return;
    const { run, scroll, inner } = view;
    const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 3;
    const changed = view.blocks !== run.blocks;
    if (changed) {
      view.blocks = run.blocks;
      view.visible = 0;
      inner.replaceChildren();
    }
    for (let i = view.visible; i < run.blocks.length; i++) {
      inner.insertAdjacentHTML("beforeend", history.render(run.blocks[i], i));
    }
    view.visible = run.blocks.length;
    history.syncActions(inner, run);
    queue.render($("dockQueue"), run);
    currentRequest(run, $("dockRequest"));
    history.progress($("dockProgress"), run);
    view.sync();
    if (changed || follow) view.toEnd();
  }

  function leave() {
    if (view) {
      view.release?.();
      view.resize.disconnect();
      view.run.position = view.scroll.scrollTop;
      view.run.queuePosition = $("dockItems")?.scrollTop;
      view.run.openLogs = [...view.inner.querySelectorAll(".dk-log")].map(el => el.open);
    }
    view = null;
  }

  function mount(session) {
    const run = conversations.activeRun();
    $("stageBody").innerHTML = `<div class="m2-chat-layout">
      <div class="m2-chat-scroll" tabindex="0" aria-label="对话记录">
        <div class="m2-chat-inner"></div><div id="dockProgress" role="status" hidden></div>
      </div>
      <div class="m2-composer-zone">
        <div class="m2-composer-center">
          <div class="dk-panels">
            <section id="dockRequest" aria-label="当前请求" hidden></section>
            <section id="dockQueue" aria-label="待发消息" hidden></section>
          </div>
          <div class="cp-slot" id="draftSlot"></div>
        </div>
      </div>
    </div>`;
    const scroll = document.querySelector(".m2-chat-scroll");
    const inner = scroll.querySelector(".m2-chat-inner");
    const sync = composer.mount($("draftSlot"), session, run);
    // 极短窗口同时添加附件和多行草稿时，将操作区留在可见范围内。
    const panels = $("dockRequest").parentElement;
    // 改变面板高度时，只让原本停在末尾的对话跟随。手动向上阅读时不抢位置。
    let pinnedAt;
    const toEnd = () => {
      scroll.scrollTop = scroll.scrollHeight;
      pinnedAt = scroll.scrollTop;
    };
    scroll.onscroll = () => {
      if (scroll.scrollTop === pinnedAt) return;
      const gap = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight;
      pinnedAt = gap <= 3 ? scroll.scrollTop : undefined;
    };
    const resize = new ResizeObserver(() => {
      if (pinnedAt !== undefined) toEnd();
      if (panels.scrollHeight > panels.clientHeight && !$("dockQueue").contains(document.activeElement)) {
        panels.scrollTop = panels.scrollHeight;
      }
    });
    resize.observe(panels);
    resize.observe(scroll);
    view = { run, scroll, inner, sync, resize, toEnd };
    queue.bind($("dockQueue"), run, conversations, refresh);
    history.bind(inner, run, item => { conversations.fork(item); renderAll(); }, showToast);
    refresh();
    inner.querySelectorAll(".dk-log").forEach((el, i) => {
      if (run.openLogs?.[i] !== undefined) el.open = run.openLogs[i];
    });
    if (run.expanded && $("dockItems")) $("dockItems").scrollTop = run.queuePosition || 0;
    if (run.position === undefined) toEnd();
    else {
      scroll.scrollTop = run.position;
      pinnedAt = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 3 ? scroll.scrollTop : undefined;
    }
  }
  return { mount, refresh, leave };
};
