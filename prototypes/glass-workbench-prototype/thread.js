// 离线试制：阅读流只呈现会话快照，展开、执行和资料页由工作台控制。
import { esc, icon } from "./ui.js";
import { mark } from "./symbols.js";

const CACHE = "src/cache.ts";
const TEST = "src/cache.test.ts";

function paragraph(id, html, className = "") {
  return `<p class="thread-paragraph ${className}" data-anchor="${esc(id)}">${html}</p>`;
}

function cite(file, line, origin, mode = "source", label = `${file}:${line}`) {
  return `<button type="button" class="thread-reference" data-act="inspect" data-file="${esc(file)}" data-line="${line}" data-mode="${mode}" data-origin="${esc(origin)}">${esc(label)}</button>`;
}

function tool(folds, id, name, target, status, details, failed = false) {
  const expanded = folds.has(id);
  const panelId = `thread-detail-${esc(id)}`;
  return `<div class="thread-tool${failed ? " thread-tool-failed" : ""}">
    <button type="button" data-anchor="${esc(id)}" data-act="fold" data-fold="${esc(id)}" aria-expanded="${expanded}" aria-controls="${panelId}">
      ${name === "Read" ? icon("BookOpen", 17) : name === "Edit" ? icon("FilePen", 17) : icon("Terminal", 17)}
      <strong>${esc(name)}</strong><code>${esc(target)}</code><span class="thread-tool-status">${esc(status)}</span>${icon("ChevronDown", 15)}
    </button>
    <p id="${panelId}" class="thread-tool-detail" data-anchor="${esc(id)}-detail"${expanded ? "" : " hidden"}>${esc(details)}</p>
  </div>`;
}

function codeBlock(id, caption, text) {
  return `<figure class="thread-code" data-anchor="${id}">
    <figcaption><span>${esc(caption)}</span><button type="button" class="icon" data-act="copy" data-text="${esc(text)}" aria-label="复制代码" title="复制代码">${icon("Copy", 16)}</button></figcaption>
    <pre tabindex="0" aria-label="${esc(caption)}"><code>${esc(text)}</code></pre>
  </figure>`;
}

function turnShell(id, question, reply, files = [], note = "助手") {
  return `<section class="thread-turn" data-turn="${esc(id)}">
    <div class="thread-user" data-anchor="${esc(id)}-user">
      <span class="sr-only">你：</span><div class="thread-user-text">${esc(question)}</div>
      ${files.length ? `<ul class="thread-attachments" aria-label="随消息发送的附件">${files.map((file) => `<li>${icon("Paperclip", 13)}<span>${esc(file)}</span></li>`).join("")}</ul>` : ""}
    </div>
    <div class="thread-reply"><div class="thread-byline">${mark}<span>${esc(note)}</span></div>${reply}</div>
  </section>`;
}

const LOOKUP = `const value = await read(key);`;
const SHARED_READ = `const existing = inflight.get(key);
if (existing) return existing;

const pending = read(key);
inflight.set(key, pending);
try {
  return await pending;
} finally {
  inflight.delete(key);
}`;

const CHECKS = `<div class="thread-table" data-anchor="cache-checks-matrix" role="region" aria-label="样例验证表，可左右滚动" tabindex="0">
  <table>
    <caption>样例验证 · 缓存未命中的四种分支</caption>
    <thead><tr><th scope="col">场景</th><th scope="col">触发顺序</th><th scope="col">底层读取次数</th><th scope="col">调用方可见结果</th><th scope="col">后续状态</th></tr></thead>
    <tbody>
      <tr><th scope="row">同键并发</th><td>A 未完成，B 读取同一个键</td><td>1 次</td><td>两次调用都收到同一结果</td><td>完成后移除占位</td></tr>
      <tr><th scope="row">不同键并发</th><td>A 未完成，B 读取另一个键</td><td>各 1 次</td><td>各自收到对应结果</td><td>分别清理，不相互阻塞</td></tr>
      <tr><th scope="row">同键失败</th><td>A、B 等待的读取报错</td><td>1 次</td><td>两次调用都收到错误</td><td>失败同样移除占位</td></tr>
      <tr><th scope="row">失败后重试</th><td>等前次失败后，C 再读同键</td><td>重新读取 1 次</td><td>C 收到本次读取结果</td><td>不沿用旧的失败</td></tr>
    </tbody>
  </table>
</div>`;

function earlierHistory() {
  return `<div class="thread-history-start">更早的记录</div>${turnShell(
    "cache-earlier", "早一点的请求记录能说明什么？",
    paragraph("cache-earlier-window", "重复请求集中在缓存刚冷掉的几毫秒内。值写回以后，同一个键就只走命中分支，不会继续读源。") +
    paragraph("cache-earlier-scope", "先用同一个键的两个调用复现，再用另一个键对照。这样能区分同键竞态和全局请求限流。"),
  )}`;
}

function cacheHistory(chat) {
  return (chat.older ? earlierHistory() : `<button type="button" class="thread-load" data-act="older">${icon("ArrowUp", 14)}加载更早记录</button>`) +
    turnShell("cache-cause", "同一个请求为什么会发两次？",
      `<h2 class="thread-headline" data-anchor="cache-cause-title">两个请求，都看到了空缓存</h2>` +
      paragraph("cache-cause-evidence", `第一次读取没有结束时，第二次已经查过缓存。两条调用都到了 ${cite(CACHE, 42, "cache-42")}，于是各自向后端发起了一次读取。`) +
      codeBlock("cache-cause-code", "原来的读取 · 第 42 行", LOOKUP) +
      paragraph("cache-cause-order", "这里不是缓存没写进去，而是写入之前留出了一段空窗：调用 A 等待读取，调用 B 趁这段时间进入。A 写回时，B 发出的请求已经收不回来了。") +
      tool(chat.folds, "cache-history-read", "Read", CACHE, "已读", "第 42 行直接等待后端读取。下一次查询在写回前既拿不到值，也找不到前一个请求。") +
      paragraph("cache-cause-direction", "判断一次请求是否正在进行，不能只看缓存里有没有结果。需要让后到的调用看到前一个还没完成的读取。"),
    ) +
    turnShell("cache-repair", "让后面的调用等前一次，可以只影响同一个键吗？",
      `<h2 class="thread-heading" data-anchor="cache-repair-title">只共享同一个键正在进行的读取</h2>` +
      paragraph("cache-repair-scope", `在 ${cite(CACHE, 42, "cache-42-revisit")} 就近处理。用 <code>inflight</code> 按键记住等待中的 Promise；不同键不会落到同一个条目里。`) +
      codeBlock("cache-repair-code", "改动节选 · 按键共享 Promise", SHARED_READ) +
      paragraph("cache-repair-order", "第一次调用拿到 Promise 后，先同步登记，再等待结果。第二次读取同键时只等待这条 Promise，不再读源。只记录等待中的读取，不另存一份缓存值。") +
      paragraph("cache-repair-receipt", `读取兑现或拒绝都会进入 <code>finally</code>。样例改动已记录，可以对照 ${cite(CACHE, 42, "cache-diff", "diff", "src/cache.ts 改动")} 查看登记和清理的位置。`),
    ) +
    turnShell("cache-checks", "如果第一次读取失败，后续请求会一直拿到这个错误吗？",
      `<h2 class="thread-heading" data-anchor="cache-checks-title">这一批收到错误，下一批可以重试</h2>` +
      paragraph("cache-checks-reason", "同时等待的调用会收到同一个错误。读取失败后，占位仍从表中移除；下次请求不会借用一条已拒绝的 Promise。") +
      CHECKS +
      paragraph("cache-checks-tests", `用 ${cite(TEST, 1, "cache-test", "source", TEST)} 覆盖并发合并与失败重试：先用未兑现的 Promise 把两个调用卡在同一处，确认底层只读一次；再让读源失败，等它结束后重新发起读取。`) +
      paragraph("cache-checks-key", "用一个完整的资料路径作为测试键：<code>atlas/projects/design-systems/collection/navigation-and-reference/evidence/snapshots/current.json</code>。") +
      paragraph("cache-checks-counter", "只比结果不够：重复读取也可能返回同样的值。因此测试同时核对调用次数，且在第一条读取完成前就发出第二次调用。"),
    ) +
    turnShell("cache-verify", "验证时有没有遇到问题？最后有哪几项证据？",
      `<h2 class="thread-heading" data-anchor="cache-verify-title">保留第一次失败的验证记录</h2>` +
      paragraph("cache-verify-location", "第一次从样例工作区上级目录发起测试，测试没有执行。这个失败只说明执行路径不对，不能据此判断修复是否有效。") +
      tool(chat.folds, "cache-history-failed", "Bash", "bun test src/cache.test.ts", "失败 · 测试未执行", "未找到 src/cache.test.ts。需要从 atlas 项目目录执行。", true) +
      tool(chat.folds, "cache-history-tests", "Bash", "bun test src/cache.test.ts", "样例 · 2 项通过", "在 atlas 项目目录执行。并发共享、失败后重试两项样例测试通过。") +
      paragraph("cache-verify-check", `<strong>样例测试：2 项通过。</strong> 同一键并发只读一次；读取失败清理占位，下一次能重新读取。这里记录的是离线演示结果。`, "thread-receipt") +
      paragraph("cache-verify-refs", `复核可从 ${cite(CACHE, 42, "cache-verify-diff", "diff", "缓存改动")} 看竞态窗口如何关闭，再切到 ${cite(TEST, 1, "cache-test-revisit", "source", "样例测试")} 看失败后如何重新读源。`),
    ) +
    turnShell("cache-limits", "上线以后，怎么判断重复请求真的减少了？",
      `<h2 class="thread-heading" data-anchor="cache-limits-title">观察未命中之后发生了什么</h2>` +
      paragraph("cache-limits-compare", "分别记录缓存未命中数和后端实际读取数。高并发时，未命中数仍可能很高，但同一键的读取数应该下降。只看整体命中率，看不到这次改动解决的问题。") +
      paragraph("cache-limits-privacy", "计数只按请求类型聚合，不记录原始键。另看读取失败后能否恢复，避免把共享错误误当成重复请求减少。") +
      paragraph("cache-limits-result", "本次不调缓存有效期，也不加入额外重试。一条读取正在进行时，由同键调用共享；这条读取结束后，后续请求仍按原来的缓存规则处理。"),
    );
}

function errorHistory() {
  return turnShell("errors-history", "收拢这两处重复的错误提示。",
    paragraph("errors-history-result", `保留动作相关的一句提示，其余细节留在日志。${cite("src/errors.ts", 1, "errors-source", "source", "src/errors.ts")} 是样例的文案入口。`) +
    paragraph("errors-history-example", `例如离线时只提示「暂时读不到资料，恢复连接后再试」，不再同时弹出另一条同义通知。`),
  );
}

function demoTurn(chat, turn) {
  const { id, stage, text, files, mode, permission } = turn;
  const canEdit = mode !== "分析" && permission !== "只读";
  const note = ["助手 · 固定演示", turn.model, mode, permission].filter(Boolean).join(" · ");
  let reply = paragraph(`${id}-start`, "先看两个同键请求在哪一步分开。下面是固定演示，不会访问真实项目。");
  // 终止回执不能补出本轮没有完成的动作。
  if (stage === "stopped") {
    reply += paragraph(`${id}-stopped`, "<strong>已停止。</strong> 本轮没有完成修改或测试。", "thread-receipt");
    return turnShell(id, text, reply, files, note);
  }
  if (stage !== "start") {
    reply += paragraph(`${id}-read-evidence`, `${cite(CACHE, 42, `${id}-cache-42`)} 直接等待读源。等待期间没有为这个键登记正在进行的读取，所以后来者会再次读源。`);
    reply += tool(chat.folds, `${id}-read`, "Read", CACHE, "已读", "在第 42 行找到缓存未命中的分支，确认读取前没有登记同键的 Promise。此处仅展示样例。");
  }
  if (stage === "ask" && canEdit) {
    reply += paragraph(`${id}-proposed`, `建议仅修改 <code>${CACHE}</code> 的缓存未命中分支：同键共享等待中的 Promise，结束后清理占位。`);
  }
  if (stage === "done" && canEdit) {
    reply += tool(chat.folds, `${id}-edit`, "Edit", CACHE, "样例 · 已修改", "取出同键的 Promise；若没有，先登记新读取，再等待，并在 finally 中清理。");
    reply += paragraph(`${id}-changed`, `已完成 ${cite(CACHE, 42, `${id}-cache-diff`, "diff", "src/cache.ts 改动")} 的样例。不同键仍独立读源。`);
    reply += tool(chat.folds, `${id}-tests`, "Bash", "bun test src/cache.test.ts", "样例 · 2 项通过", "同键并发合并、读源失败后重试：2 项样例测试通过。本次没有实际执行命令。");
    reply += paragraph(`${id}-result`, `<strong>样例测试：2 项通过。</strong> 同键并发只读一次，失败后下一次仍能重试。可查看 ${cite(TEST, 1, `${id}-cache-tests`, "source", TEST)}。`, "thread-receipt");
  } else if (stage === "summary" || (stage === "done" && !canEdit)) {
    const label = mode === "分析" ? "分析结论" : "只读结论";
    reply += paragraph(`${id}-summary`, `<strong>${label}：</strong> 可按键共享等待中的 Promise，并在 <code>finally</code> 清理。本轮没有修改文件或运行测试。`, "thread-receipt");
  } else if (stage === "denied") {
    reply += paragraph(`${id}-denied`, "<strong>未获允许。</strong> 没有修改文件，也没有运行测试。", "thread-receipt");
  }
  return turnShell(id, text, reply, files, note);
}

/** 返回 #thread 的完整内容；锚点在当前会话内唯一，不随展开或追加改名。 */
export function threadHTML(chat) {
  const history = chat.id === "cache" ? cacheHistory(chat) : chat.id === "error" ? errorHistory() : "";
  return history + chat.turns.map((turn) => demoTurn(chat, turn)).join("");
}
