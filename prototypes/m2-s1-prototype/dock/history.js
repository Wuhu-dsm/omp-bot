/** 只读历史以收到的结果为准。请求处理完成后原位撤走等待提示，回答不再占用输入区。 */
window.ompDockHistory = (() => {
  const { esc, icon: fileIcon } = window.OmpPickers;
  const { icon, command, button } = window.ompDockFormat;
  const scopes = {
    once: "已允许本次操作", session: "已允许本次会话使用此命令",
    always: "已选择始终允许此命令", deny: "已拒绝", skip: "已跳过",
  };

  function decision(item) {
    const scope = scopes[item.scope];
    const result = item.result;
    const action = result ? (result.exit === 0 ? "已运行" : "运行失败") : scope;
    const alternative = item.alternative ? `<p>替代做法　${esc(item.alternative)}</p>` : "";
    return `<details class="dk-log dk-result" ${item.opened ? "open" : ""}>
      <summary title="${scope}">${action}　${esc(item.summary)}${icon("chevron-right", 14)}</summary>
      <div class="dk-result-code">
        <span>${esc(item.cwd || "")} $</span><code>${command(item.command)}</code>
        ${result ? `<small class="dk-exit" data-success="${result.exit === 0}">${icon(result.exit ? "failed" : "check", 14)}Exit ${result.exit}</small>` : ""}
      </div>${alternative}
      ${result && item.scope !== "once" ? `<small>${scope}</small>` : ""}
    </details>`;
  }

  function answerText(row) {
    return row.skipped ? "已跳过" : row.values.join("、") || "未作答";
  }

  function receipt(item, index) {
    const ending = item.stopped ? "已停止本轮。" : item.cancelled ? "已取消回答。" : "";
    const actions = `<footer class="dk-receipt-actions" ${item.ended ? "" : "hidden"}>
      ${button("复制问答", "copy", 'data-history="copy"')}
      ${button("从此处分支", "branch", 'data-history="branch"')}
      ${button("赞", "like", `data-history="like" aria-pressed="${item.reaction === "like"}"`)}
      ${button("踩", "dislike", `data-history="dislike" aria-pressed="${item.reaction === "dislike"}"`)}
      <time>刚刚</time>
    </footer>`;
    return `<article class="dk-receipt" data-receipt="${index}">
      <section><header>${icon("answers", 15)}${item.rows.length} 个问题</header>
      <dl>${item.rows.map(row => `<div><dt>${esc(row.title)}</dt>
        <dd class="${!row.skipped && !row.values.length ? "dk-unanswered" : ""}">${esc(answerText(row))}</dd></div>`).join("")}</dl></section>
      ${ending ? `<p>${ending}</p>` : ""}${actions}</article>`;
  }

  /** 三色棱镜错峰弹跳等待圆点 */
  const PRISM_DOTS = '<span class="omp-think-dots" aria-hidden="true"><i></i><i></i><i></i></span>';

  /** 无边框工具执行摘要行（完成态绿勾 / 运行态扫光） */
  function toolRow(item, index) {
    const running = item.status === "running";
    const diff = item.diff ? `<span class="omp-tool-diff">${esc(item.diff)}</span>` : "";
    const dur = item.duration ? `<time class="omp-tool-time">${esc(item.duration)}</time>` : "";
    return `<div class="omp-tool-row${running ? " is-running" : ""}" data-tool-index="${index}" data-tool-status="${item.status}">
      <span class="omp-tool-mark" aria-hidden="true">${item.status === "done" ? "✓" : "●"}</span>
      <span class="omp-tool-name">${esc(item.name || "Bash")}</span>
      <span class="omp-tool-arg">${esc(item.arg || "")}</span>${diff}${dur}
    </div>`;
  }

  function render(item, index) {
    if (item.kind === "answers") return receipt(item, index);
    if (item.kind === "decision") return decision(item);
    if (item.kind === "tool") return toolRow(item, index);
    if (item.kind === "user") {
      const files = (item.files || []).map(f => `<span class="cp-sent-file">${fileIcon("file")}${esc(f)}</span>`);
      return `<div class="turn-user"><div class="user-bubble">${esc(item.text)}${files.join("")}</div></div>`;
    }
    if (item.kind === "log") return `<details class="dk-log">
      <summary>${esc(item.title)}<time>${esc(item.duration)}</time>${icon("chevron-right", 14)}</summary>
      <pre>${esc(item.output)}</pre></details>`;
    return `<div class="dk-prose${item.streaming ? " is-streaming" : ""}">${esc(item.text).replace(/\x60([^\x60]+)\x60/g, "<code>$1</code>")}</div>`;
  }

  function syncActions(root, run) {
    const active = run.streaming && !run.blocked && !run.requests.length;
    root.closest(".m2-chat-layout").dataset.streaming = String(active);
    for (const row of root.querySelectorAll(".omp-tool-row.is-running")) {
      const index = Number(row.dataset.toolIndex);
      const item = run.blocks[index];
      if (item.status !== "running") row.outerHTML = toolRow(item, index);
    }
    for (const actions of root.querySelectorAll(".dk-receipt-actions[hidden]")) {
      const index = Number(actions.closest("[data-receipt]").dataset.receipt);
      if (run.blocks[index].ended) actions.hidden = false;
    }
  }

  function bind(root, run, fork, showToast) {
    root.onclick = async event => {
      const target = event.target.closest("button[data-history]");
      if (!target) return;
      const article = target.closest("[data-receipt]");
      const item = run.blocks[Number(article.dataset.receipt)];
      const action = target.dataset.history;
      if (action === "branch") return fork(item);
      if (action === "copy") {
        const text = item.rows.map(row => row.title + "\n" + answerText(row)).join("\n\n");
        try {
          await navigator.clipboard.writeText(text);
          if (!target.isConnected) return;
          target.innerHTML = icon("check");
          setTimeout(() => { target.innerHTML = icon("copy"); }, 1450);
        } catch {
          if (!target.isConnected) return;
          const range = document.createRange();
          range.selectNodeContents(article.querySelector("dl"));
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          showToast("已选中问答，请手动复制");
        }
        return;
      }
      item.reaction = action === item.reaction ? null : action;
      article.querySelectorAll("[aria-pressed]").forEach(btn => {
        btn.setAttribute("aria-pressed", btn.dataset.history === item.reaction);
      });
    };
  }

  function progress(root, run) {
    const [pending] = run.requests;
    root.className = "";
    root.hidden = !!run.blocked || (!pending && !run.streaming && !run.notice);
    if (pending) {
      const title = pending.summary || (pending.questions ? `正在询问 ${pending.questions.length} 个问题` : pending.title);
      root.className = "dk-waiting";
      root.innerHTML = `<div>${esc(title)}</div><span class="omp-wait-line">${PRISM_DOTS}<span>${pending.scopes ? "等待你确认…" : "等待你回答…"}</span></span>`;
    } else {
      const live = Boolean(run.streaming && !run.blocked);
      if (live) {
        const text = [run.notice, run.statusText || "运行中"].filter(Boolean).join(" · ");
        root.innerHTML = `<span class="omp-live-line">${PRISM_DOTS}<span>${esc(text)}</span></span>`;
      } else {
        root.textContent = run.notice || "";
      }
    }
  }
  return { render, bind, syncActions, progress };
})();
