/** 编号审批与问卷的共用面板。局部更新选中态，输入时不重建选项或编辑器。 */
window.mountDockPrompt = function mountDockPrompt(form, request, reply, showToast) {
  const { icon, button, command } = window.ompDockFormat;
  const { esc } = window.OmpPickers;
  const model = window.ompAnswers;
  const approval = !!request.scopes;
  const pages = request.questions.length;
  const pageSet = pages > 1;
  const $ = selector => form.querySelector(selector);
  const last = () => request.page === pages - 1;
  const number = i => `<span class="qa-key">${i + 1}</span>`;
  form.className = "qa-card";
  form.tabIndex = -1;
  form.dataset.prompt = approval ? "approval" : "ask";
  form.dataset.pages = pages;

  function head(q) {
    const fold = request.folded;
    const pager = pageSet ? `<div class="qa-pager">
      ${button("上一题", "back", `data-move="-1" ${!request.page ? "disabled" : ""}`)}
      <span aria-live="polite">${request.page + 1}/${pages}</span>
      ${button("下一题", "forward", `data-move="1" ${last() ? "disabled" : ""}`)}</div>` : "";
    const title = esc(q.title);
    return `<header class="qa-head">
      <span class="qa-symbol">${icon(approval ? "command" : "question", 17)}</span>
      <div class="qa-heading"><h3 id="dockTitle" title="${title}">${title}</h3>
        ${q.multiple ? '<span class="qa-tag">多选</span>' : ""}
        ${request.answers[request.page].skipped ? '<span class="qa-tag qa-skipped">已跳过</span>' : ""}
      </div>
      <div class="qa-tools">${pager}
        ${button(fold ? "展开" : "收起", "chevron-down", `data-fold aria-expanded="${!fold}"`)}
        ${approval ? "" : button("关闭问题", "x", "data-close", 17)}
      </div>
    </header>`;
  }

  function option(q, label, i) {
    const recommended = q.recommended === i ? '<span class="qa-recommend">（推荐）</span>' : "";
    const scope = request.scopes?.[i];
    const target = scope === "session" || scope === "always" ? ` <b>「${esc(request.command)}」</b>` : "";
    return `<button type="button" class="qa-row" data-pick="${i}" aria-pressed="false">
      ${number(i)}<span class="qa-label">${recommended}${esc(label)}${target}</span>
      ${q.multiple ? icon("check", 15) : ""}</button>`;
  }

  function customField(i) {
    const hint = approval ? "（告诉助手可以怎么做）" : "其他（填写你的答案）";
    const name = approval ? "拒绝并说明替代做法" : "填写其他答案";
    return `<div class="qa-write">
      <button type="button" class="qa-custom" data-pick="${i}" aria-label="${name}" aria-pressed="false">
        ${number(i)}${approval ? "拒绝" : ""}</button>
      <textarea rows="1" aria-label="${name}" placeholder="${hint}" spellcheck="false"></textarea>
      ${button("使用系统听写（Win + H）", "mic", "data-dictate", 16)}
    </div>`;
  }

  // 无常驻系统滚动条的窗口仍能看出上下还有选项。只在滚动或尺寸变化时更新。
  function markOverflow() {
    const area = $(".qa-scroll");
    if (!area) return;
    const { scrollTop, scrollHeight, clientHeight } = area;
    const wrap = area.parentElement;
    const more = scrollHeight - clientHeight;
    wrap.toggleAttribute("data-above", scrollTop > 1);
    wrap.toggleAttribute("data-below", scrollTop < more - 1);
    wrap.toggleAttribute("data-rail", more > 1 && area.offsetWidth === area.clientWidth);
    if (more > 1) {
      wrap.style.setProperty("--qa-top", 100 * scrollTop / scrollHeight + "%");
      wrap.style.setProperty("--qa-height", 100 * clientHeight / scrollHeight + "%");
    }
  }
  const watcher = new ResizeObserver(markOverflow);

  function render(direction = 0) {
    watcher.disconnect();
    const { question: q, custom } = model.fields(request);
    form.classList.toggle("is-folded", !!request.folded);
    const header = head(q);
    if (request.folded) {
      form.innerHTML = header;
      return;
    }
    const cmd = request.command ? `<code class="qa-code" title="工作目录　${esc(request.cwd || "")}">${command(request.command)}</code>` : "";
    const rows = q.options.map((label, i) => option(q, label, i));
    if (request.alternative) rows.pop();
    const tail = q.other || request.alternative ? customField(custom) : rows.pop();
    const action = last() ? "提交" : "下一题";
    form.innerHTML = `${header}
      <div class="qa-window"><div class="qa-scroll" role="group" aria-labelledby="dockTitle">${cmd}
        <div class="qa-list">${rows.join("")}</div></div></div>
      <div class="qa-bottom">
        ${tail}
        <footer class="qa-actions">
          <button type="button" data-skip>跳过</button>
          <button type="submit" class="qa-commit" disabled>${action}${icon("enter", 12)}</button>
        </footer>
      </div>`;
    $(".qa-scroll").onscroll = markOverflow;
    watcher.observe($(".qa-scroll"));
    watcher.observe($(".qa-list"));
    if (direction) $(".qa-list").classList.add(direction > 0 ? "qa-next" : "qa-prev");
    sync();
  }

  function sync() {
    const { answer, custom, question } = model.fields(request);
    for (const el of form.querySelectorAll("[data-pick]")) {
      const index = Number(el.dataset.pick);
      const selected = question.other && index === custom ? answer.other : answer.selected.includes(index);
      el.setAttribute("aria-pressed", selected);
    }
    if (!answer.skipped) $(".qa-skipped")?.remove();
    $(".qa-commit").disabled = !model.valid(request);
    const field = $("textarea");
    if (field) {
      // 保留切换前的自填草稿，只有选中时才显示并回传。
      const value = answer.other ? answer.text : "";
      if (field.value !== value) field.value = value;
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
    }
  }

  function focusChoice() {
    const target = $('[data-pick][aria-pressed="true"]') || $("[data-pick]") || $("[data-fold]");
    target?.focus({ preventScroll: true });
    if (target?.closest(".qa-scroll")) target.scrollIntoView({ block: "nearest" });
  }

  function turn(direction) {
    const next = request.page + direction;
    if (next < 0 || next >= pages) return;
    request.page = next;
    request.folded = false;
    render(direction);
    focusChoice();
  }

  function choose(index, focus = true, toggleCustom = false) {
    model.choose(request, index, toggleCustom);
    sync();
    const { answer, custom } = model.fields(request);
    if (index === custom && $("textarea")) {
      if (focus) $(answer.other ? "textarea" : ".qa-custom").focus({ preventScroll: true });
    } else if (focus) {
      const row = $(`[data-pick="${index}"]`);
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
    }
  }

  function commit(skip) {
    if (request.folded || !form.isConnected) return;
    if (skip) model.skip(request);
    else if (!model.valid(request)) return;
    if (!last()) return turn(1);
    if (skip && approval) reply({ cancelled: true });
    else reply(model.response(request));
  }

  form.onclick = e => {
    if (e.target.matches(".qa-write")) return choose(model.fields(request).custom);
    const el = e.target.closest("button");
    if (!el || el.disabled) return;
    // 连续点击同一位置不能越过刚出现的下一个请求。
    if (e.detail > 1 && el.matches("[data-skip], [data-close], .qa-commit")) {
      e.preventDefault();
      return;
    }
    if (el.hasAttribute("data-pick")) choose(Number(el.dataset.pick), true, true);
    if (el.hasAttribute("data-move")) turn(Number(el.dataset.move));
    if (el.hasAttribute("data-skip")) commit(true);
    if (el.hasAttribute("data-close")) reply({ cancelled: true });
    if (el.hasAttribute("data-fold")) {
      request.folded = !request.folded;
      render();
      $("[data-fold]").focus({ preventScroll: true });
    }
    if (el.hasAttribute("data-dictate")) {
      choose(model.fields(request).custom);
      showToast("按 Win + H 开始系统听写");
    }
  };
  // 鼠标点击说明框就选择拒绝。仅用 Tab 路过不改变原选择。
  form.onpointerdown = e => {
    if (e.button === 0 && e.target.matches("textarea")) choose(model.fields(request).custom, false);
  };
  form.oninput = e => {
    if (!e.target.matches("textarea")) return;
    const { answer, custom } = model.fields(request);
    model.choose(request, custom);
    answer.text = e.target.value;
    sync();
  };
  form.onsubmit = e => { e.preventDefault(); commit(false); };
  form.onkeydown = e => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = e.target.matches("textarea");
    if (e.repeat && e.key === "Enter") return e.preventDefault();
    if (e.key === "Escape" && !request.folded) {
      e.preventDefault();
      $("[data-fold]").click();
      return;
    }
    if (request.folded) return;
    if (e.key === "Enter" && !e.shiftKey && (typing || e.target === form || e.target.matches("[data-pick]"))) {
      e.preventDefault();
      // 键盘进入自填框后回车，绝不能沿用上一个选项（包括默认允许）。
      if (typing && !model.fields(request).answer.other) choose(model.fields(request).custom, false);
      if (e.target.matches("[data-pick]") && e.target.getAttribute("aria-pressed") === "false") {
        choose(Number(e.target.dataset.pick));
      } else commit(false);
      return;
    }
    if (typing) return;
    if (pageSet && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      return turn(e.key === "ArrowRight" ? 1 : -1);
    }
    const buttons = [...form.querySelectorAll("[data-pick]")];
    if (/^[1-9]$/.test(e.key) && buttons[Number(e.key) - 1]) {
      e.preventDefault();
      if (!e.repeat) choose(Number(e.key) - 1, true, true);
    }
    if (["ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const i = buttons.indexOf(e.target);
      const step = e.key === "ArrowUp" ? -1 : 1;
      const start = i < 0 ? (step > 0 ? -1 : 0) : i;
      const row = buttons[(start + step + buttons.length) % buttons.length];
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
    }
  };
  render();
  return () => watcher.disconnect();
};
