/** 底栏和明细共用只读快照。原生浮层负责外部点击、Esc 及键盘焦点。 */
window.mountResourcePanel = (trigger, readSnapshot, onToggle) => {
  const paths = {
    memory: "M3 6h18v11h-5v-2h-2v2H3zM6 9v3m4-3v3m4-3v3m4-3v3M6 17v2m4-2v2m8-2v2",
    pulse: "M2 12h5l3-9 4 18 3-9h5",
    close: "M6 6l12 12M6 18 18 6",
    chevron: "m9 6 6 6-6 6",
    arrow: "M12 4v16m-6-6 6 6 6-6",
  };
  function icon(name, size) {
    return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">
      <path d="${paths[name]}"/></svg>`;
  }
  const states = { ready: "空闲", running: "运行中", pending: "待确认" };
  const panel = document.createElement("section");
  panel.className = "pool-panel";
  panel.id = "resource-view";
  panel.popover = "auto";
  panel.setAttribute("aria-labelledby", "resource-title");
  panel.innerHTML = `
    <header class="pool-head">
      ${icon("pulse", 17)}<h2 id="resource-title">资源占用</h2>
      <span class="pool-sample" title="原型使用示例内存数据">示例</span>
      <span class="pool-count"></span>
      <button type="button" class="pool-close" aria-label="关闭资源占用" title="关闭 (Esc)">${icon("close", 16)}</button>
    </header>
    <div class="pool-overview">
      <div class="pool-usage"><strong></strong><span></span><small></small></div>
      <div class="pool-meter" role="img"></div>
    </div>
    <div class="pool-columns pool-grid">
      <span>进程名称<span class="pool-status-label">状态</span></span><span class="pool-pid" title="进程号">PID</span>
      <button type="button" class="pool-sort">${icon("arrow", 13)}内存</button>
    </div>
    <div class="pool-list"></div>`;
  document.body.append(panel);
  trigger.type = "button";
  trigger.classList.add("pool-trigger");
  trigger.popoverTargetElement = panel;
  trigger.setAttribute("aria-controls", panel.id);
  trigger.innerHTML = icon("memory", 15) + "内存 <b></b>";
  const $ = selector => panel.querySelector(selector);
  const list = $(".pool-list");
  const sort = $(".pool-sort");
  const collapsed = new Set(["helper"]);
  let descending = true;
  let snapshot;

  /** 不把组内已舍入的数据用于求和，避免跨单位时误差累积。 */
  function format(bytes) {
    if (!Number.isFinite(bytes)) return "—";
    const mb = bytes / (1024 * 1024);
    return mb < 1024 ? Math.round(mb) + " MB" : Number((mb / 1024).toFixed(2)) + " GB";
  }

  function processRow(item) {
    const row = document.createElement("div");
    row.className = "pool-grid pool-process";
    row.innerHTML = `<div class="pool-name"><strong></strong></div>
      <span class="pool-pid"></span><span class="pool-size"></span>`;
    const name = row.querySelector(".pool-name");
    name.firstElementChild.textContent = item.name;
    if (item.project) {
      const project = document.createElement("small");
      project.textContent = item.project;
      const state = document.createElement("span");
      state.className = "pool-state";
      state.dataset.state = item.status;
      state.textContent = states[item.status];
      name.append(project, state);
    }
    row.title = [item.name, item.project, "PID " + item.pid].filter(Boolean).join(" · ");
    row.querySelector(".pool-pid").textContent = item.pid;
    row.querySelector(".pool-size").textContent = format(item.bytes);
    return row;
  }

  function groupRows(group, compare) {
    const section = document.createElement("details");
    section.dataset.group = group.key;
    section.open = !collapsed.has(group.key);
    section.innerHTML = `<summary class="pool-grid">
      <span>${icon("chevron", 14)}<i></i>${group.name}<small>${group.rows.length}</small></span>
      <span class="pool-size">${format(group.bytes)}</span>
    </summary>`;
    section.append(...group.rows.slice().sort(compare).map(processRow));
    section.ontoggle = () => {
      if (!section.isConnected) return;
      if (section.open) collapsed.delete(group.key);
      else collapsed.add(group.key);
    };
    return section;
  }

  function renderList() {
    const compare = (a, b) => {
      if (!Number.isFinite(a.bytes) || !Number.isFinite(b.bytes)) return Number.isFinite(b.bytes) - Number.isFinite(a.bytes);
      return descending ? b.bytes - a.bytes : a.bytes - b.bytes;
    };
    const groups = snapshot.groups.slice().sort(compare);
    renderMeter(groups);
    const direction = descending ? "从高到低" : "从低到高";
    sort.dataset.direction = descending ? "desc" : "asc";
    sort.title = "当前按内存" + direction + "排列，点击反向排序";
    sort.setAttribute("aria-label", sort.title);
    list.replaceChildren(...groups.map(group => groupRows(group, compare)));
    if (!groups.length) list.textContent = "暂无进程数据";
  }

  /** 分段宽度只表示应用内部构成，底栏比例以整机物理内存为分母。 */
  function render() {
    const { total, count, sample, groups } = snapshot;
    $(".pool-sample").hidden = !sample;
    $(".pool-count").textContent = count + " 个进程";
    $(".pool-usage strong").textContent = count ? format(total) : "—";
    $(".pool-usage span").textContent = "应用内存";
    $(".pool-status-label").hidden = !groups.some(g => g.key === "worker");
    renderList();
  }

  function renderMeter(groups) {
    const meter = $(".pool-meter");
    meter.hidden = !snapshot.total;
    meter.replaceChildren();
    meter.setAttribute("aria-label", "应用内存分布，" + groups.map(g => g.name + " " + format(g.bytes)).join("，"));
    for (const group of groups) {
      const segment = document.createElement("i");
      segment.dataset.group = group.key;
      segment.style.flexGrow = group.bytes;
      meter.append(segment);
    }
    highlight();
  }

  // 提示沿用概览右侧的空间，悬停时不改变列表行高和浮层位置。
  function highlight(key) {
    const group = snapshot.groups.find(item => item.key === key);
    for (const node of panel.querySelectorAll("[data-group]")) {
      node.toggleAttribute("data-highlight", node.dataset.group === key);
    }
    $(".pool-usage small").textContent = group && snapshot.total
      ? `${group.name}占 ${(group.bytes * 100 / snapshot.total).toFixed(1)}%`
      : "系统内存 " + format(snapshot.physical);
  }
  panel.onpointerover = event => {
    const area = event.target.closest("[data-group]");
    if (area !== event.relatedTarget?.closest?.("[data-group]")) highlight(area?.dataset.group);
  };
  panel.onpointerleave = () => highlight();
  panel.addEventListener("focusin", event => highlight(event.target.closest("[data-group]")?.dataset.group));
  panel.addEventListener("focusout", () => highlight());

  function refresh() {
    snapshot = window.resourceTotals(readSnapshot());
    const percent = snapshot.count ? snapshot.percent : "—";
    trigger.querySelector("b").textContent = percent;
    trigger.title = `omp-bot 内存占用 ${snapshot.count ? format(snapshot.total) : "—"} / ${format(snapshot.physical)}${snapshot.sample ? "（示例）" : ""}`;
    trigger.setAttribute("aria-label", `资源占用，内存 ${percent}，${trigger.title}`);
    if (panel.matches(":popover-open")) render();
  }

  sort.onclick = () => {
    descending = !descending;
    renderList();
    list.scrollTop = 0;
  };
  $(".pool-close").onclick = () => {
    panel.hidePopover();
    trigger.focus({ preventScroll: true });
  };
  panel.onbeforetoggle = event => {
    if (event.newState === "open") {
      refresh();
      render();
    }
  };
  panel.ontoggle = () => onToggle?.();
  refresh();
  return {
    refresh,
    visible: () => panel.matches(":popover-open"),
    open: () => panel.showPopover(),
    close: () => panel.hidePopover(),
  };
};
