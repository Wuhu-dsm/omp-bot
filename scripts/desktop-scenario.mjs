/** 通过可访问控件操作真实工作台，断言读取独立账本和工作文件，绝不修改渲染器状态。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** 只关闭本次隔离 Main 唯一启动的具名控制面，不触及 Chromium 其他服务。 */
async function interruptUtility(app) {
  const metrics = () =>
    app.evaluate(({ app }) =>
      app
        .getAppMetrics()
        .filter(
          (item) =>
            item.type === "Utility" &&
            item.name === "OMP 控制面" &&
            item.serviceName === "node.mojom.NodeService",
        )
        .map(({ pid, creationTime }) => ({ pid, creationTime })),
    );
  const before = await metrics();
  assert.equal(before.length, 1);
  const [old] = before;
  process.kill(old.pid, "SIGKILL");
  const deadline = performance.now() + 15000;
  while (performance.now() < deadline) {
    const [child] = await metrics();
    if (child && (child.pid !== old.pid || child.creationTime !== old.creationTime))
      return child.pid;
    await delay(100);
  }
  assert.fail("旧控制面退出后没有重建");
}

/** 故障由测试模型和报告通道定点触发，不伪造服务端事件或 UI 状态。 */
export async function exerciseWorkbench({ app, page, db, project, output }) {
  const input = page.getByRole("textbox", { name: "输入提示" });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const shot = async (name) => {
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    );
    await page.screenshot({ path: join(output, `${name}.png`), animations: "disabled" });
  };
  const send = async (text, action = "发送") => {
    await input.fill(text);
    await button(action).click();
  };
  const current = () =>
    page.locator('[data-session-id][aria-current="page"]').first().getAttribute("data-session-id");
  const history = page.getByLabel("对话历史");
  const end = async () => {
    // agent_end 可以先于宿主收到操作回执；不能仅凭按钮变更判断已退回空闲。
    await page.waitForFunction(
      async (sessionId) => {
        const snapshot = await window.ompDesktop.request({ type: "snapshot", sessionId });
        return !snapshot.running && snapshot.pendingUiRequests.length === 0;
      },
      await current(),
    );
    await button("中止").waitFor({ state: "hidden" });
    await button("发送").waitFor();
  };
  const approve = button("允许本次执行");
  const file = () => readFileSync(join(project, "变更记录.txt"), "utf8");
  const status = (kind) =>
    db
      .prepare("SELECT status FROM runtime_operations WHERE kind=? ORDER BY rowid DESC LIMIT 1")
      .get(kind)?.status;
  // UI 取消与 abort 的独立操作回执没有先后保证，跨进程读取须等待实际终态。
  const settled = async (kind) => {
    const deadline = performance.now() + 5000;
    let state = status(kind);
    while ((state === undefined || state === "dispatched") && performance.now() < deadline) {
      await delay(25);
      state = status(kind);
    }
    return state;
  };
  const count = () => db.prepare("SELECT count(*) n FROM runtime_operations").get().n;
  const reopen = (id) => page.locator(`[data-session-id="${id}"]`).first().click();
  await page.getByRole("main", { name: "新建会话欢迎页" }).waitFor();
  await page.getByText("桌面工作台", { exact: true }).first().waitFor();
  await shot("01-dark-welcome");
  await button("切换浅色主题").click();
  await button("切换深色主题").waitFor();
  await shot("02-light-welcome");
  await button("切换深色主题").click();
  await input.fill("尚未完成的输入法选词");
  await input.dispatchEvent("compositionstart");
  await input.press("Enter");
  await input.dispatchEvent("compositionend");
  assert.equal(count(), 0);
  await send("请梳理本次发布计划，按步骤说明验证范围。");
  await history
    .getByText(/第一步，检查本轮/)
    .first()
    .waitFor();
  const id = await current();
  assert(id);
  const sessionRow = db.prepare(
    "SELECT model_id, model_provider, model_raw_id, model_upstream, session_file FROM runtime_sessions WHERE session_id=?",
  );
  const initial = sessionRow.get(id);
  assert.equal(initial.model_id, "openai/gpt-5");
  assert.equal(initial.model_provider, "openai");
  assert.equal(initial.model_raw_id, "gpt-5");
  assert.equal(initial.model_upstream, null);
  assert(initial.session_file);
  await shot("03-stream");
  await send("请优先说明草稿恢复。", "插话");
  await history
    .getByText(/离线处理完成/)
    .first()
    .waitFor();
  await end();
  assert.equal(status("steer"), "completed");
  await send("持续输出，直到我中止。");
  await button("中止").click();
  await end();
  assert.equal(await settled("abort"), "completed");
  console.log("双主题、真实逐段流、插话、中止与输入法通过");

  await send("询问发布范围，再继续处理。");
  await button("提交表单").waitFor();
  await shot("04-question");
  const prior = count();
  await button("新建会话").click();
  await send("记录另一条独立的项目备忘。");
  await button("取消发送").click();
  assert.equal(count(), prior);
  // 侧栏使用被取消的登记后，欢迎页再次提交必须分配全新身份。
  const registered = page.locator(`[data-session-id]:not([data-session-id="${id}"])`).first();
  const cancelledId = await registered.getAttribute("data-session-id");
  await registered.click();
  await send("从项目列表继续已登记会话。");
  await button("确认共享目录并发送").click();
  await history
    .getByText(/离线处理完成/)
    .first()
    .waitFor();
  await end();
  assert.equal(await current(), cancelledId);
  await button("新建会话").click();
  assert.equal(await input.inputValue(), "记录另一条独立的项目备忘。");
  await button("发送").click();
  await button("确认共享目录并发送").click();
  await history
    .getByText(/离线处理完成/)
    .first()
    .waitFor();
  await end();
  assert.notEqual(await current(), id);
  assert.notEqual(await current(), cancelledId);
  assert.equal(await history.getByText("从项目列表继续已登记会话。").count(), 0);
  await input.fill("仅第二个会话保存的草稿");
  const other = await current();
  await reopen(id);
  await button("提交表单").waitFor();
  assert.equal(await input.inputValue(), "");
  await button("提交表单").click();
  await end();
  await reopen(other);
  assert.equal(await input.inputValue(), "仅第二个会话保存的草稿");
  await reopen(id);
  await send("更新变更记录，先确认发布说明。");
  await approve.waitFor();
  await shot("05-approval");
  await button("拒绝执行").click();
  await end();
  assert.equal(file(), "原始发布说明。\n");
  assert.equal(status("file_write"), undefined);
  console.log("表单、共享目录取消与确认、跨会话草稿、拒绝不写通过");

  await send("重新更新变更记录，等待确认。");
  await approve.waitFor();
  await button("中止").click();
  await approve.waitFor({ state: "hidden" });
  await end();
  assert.equal(file(), "原始发布说明。\n");
  await send("更新变更记录，加入草稿恢复说明。");
  await approve.waitFor();
  const before = count();
  await page.reload();
  await page.getByRole("textbox", { name: "输入提示" }).waitFor();
  await reopen(id);
  await approve.waitFor();
  assert.equal(count(), before);
  await approve.click();
  await end();
  assert.equal(file(), "发布说明：会话切换时保留未发送的草稿。\n");
  assert.equal(status("file_write"), "completed");
  const change = db
    .prepare("SELECT turn_id,status,patch FROM runtime_turn_diffs WHERE session_id=? AND path=?")
    .get(id, "变更记录.txt");
  assert(change?.turn_id && change.status === "modified");
  assert.match(change.patch, /原始发布说明/);
  assert.match(change.patch, /保留未发送的草稿/);
  await send("委托整理讨论纪要。");
  await approve.click();
  await end();
  assert.equal(readFileSync(join(project, "摘要.txt"), "utf8"), "子任务：核对里程碑。\n");
  assert.equal(
    db
      .prepare("SELECT status FROM runtime_turn_diffs WHERE session_id=? AND path=?")
      .get(id, "摘要.txt")?.status,
    "added",
  );
  console.log("主动撤销、重载恢复、单次放行、主助手和真实子任务前后像通过");

  await send("请再次梳理本次发布计划。");
  await button("中止").waitFor();
  await send("模拟落笔后失联。", "排队追问");
  await approve.waitFor();
  assert.equal(status("follow_up"), "completed");
  await approve.click();
  const unknown = page.getByRole("article", { name: "结果未知" }).filter({ hasText: "待核对.txt" });
  await unknown.waitFor();
  assert.equal(status("file_write"), "outcome_unknown");
  assert.equal(status("follow_up"), "completed");
  assert.equal(readFileSync(join(project, "待核对.txt"), "utf8"), "实际文件已变更，回执未送达。\n");
  assert.equal(
    db.prepare("SELECT count(*) n FROM runtime_turn_diffs WHERE path=?").get("待核对.txt").n,
    0,
  );
  if (process.argv.includes("--native")) {
    // 首次账本事件先于写者退出；等退役后的冷读视图接管，再核对该视图的本地提示。
    await history.getByText("调用工具 workspace_write", { exact: true }).last().waitFor();
    await unknown.getByRole("button", { name: "核对结果" }).click();
    console.log("原生核对窗口待操作：选择保留未知");
    await unknown.getByText("已保留未知状态。").waitFor({ timeout: 120000 });
    assert.equal(status("file_write"), "outcome_unknown");
  }
  const attempts = count();
  await page.reload();
  await input.waitFor();
  await reopen(id);
  // 写者退役会短暂清空视图；在重载后的冷历史与未知卡同时就绪时留证。
  await history.getByRole("article").last().waitFor();
  await unknown.waitFor();
  await shot("06-unknown");
  assert.equal(count(), attempts);
  await send("继续处理另一项独立请求。");
  // Worker 就绪不代表新命令已经入账；待已受理的草稿清空，再检查这一笔独立账目。
  await page.waitForFunction((editor) => editor.value === "", await input.elementHandle());
  assert.equal(count(), attempts + 1);
  assert.equal(await settled("send_prompt"), "completed");
  assert.equal(status("file_write"), "outcome_unknown");
  assert.deepEqual(sessionRow.get(id), initial, "断线后必须恢复原文件与预设模型");
  const presets = readFileSync(initial.session_file, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.type === "model_preset");
  assert.equal(presets.length, 1, "冷恢复不能重复绑定已记录的预设");
  assert.equal(presets[0].preset, "work");
  console.log("默认预设、追问入队与落笔分账、未知结果重连不重投、独立新请求通过");

  await end();
  await send("持续输出，等待控制面重建。");
  await button("中止").waitFor();
  const inFlight = count();
  const newUtility = await interruptUtility(app);
  await page.waitForFunction(
    async (sessionId) => {
      try {
        const state = await window.ompDesktop.request({ type: "snapshot", sessionId });
        return (
          state.worker.exitConfirmed && state.worker.isolationState === "normal" && !state.running
        );
      } catch {
        return false;
      }
    },
    id,
    { polling: 150, timeout: 30000 },
  );
  await input.waitFor();
  await button("发送").waitFor();
  assert.equal(count(), inFlight);
  assert.equal(status("send_prompt"), "outcome_unknown");
  assert.equal(await current(), id);
  await unknown.waitFor();
  console.log("控制面强杀后重建、旧写者退役、悬挂操作保留未知且未重发通过");
  await send("请重新询问发布范围。");
  await button("提交表单").waitFor();
  const submitted = count();
  // Playwright 的旧 Page 在真正崩溃后永久失效；只读新文档，绝不脚本重载或替用户提交。
  const recovered = await app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const original = contents.getOSProcessId();
    await new Promise((done) => {
      contents.once("did-finish-load", done);
      contents.forcefullyCrashRenderer();
    });
    const selected = await contents.executeJavaScript(`new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error("原会话和锁定表单未能恢复")),15000);
      const read=()=>{
        const current=document.querySelector('[data-session-id][aria-current="page"]');
        if(!current || !document.body.innerText.includes("提交表单"))return;
        clearTimeout(timeout);
        observer.disconnect();
        resolve(current.dataset.sessionId);
      };
      const observer=new MutationObserver(read);
      observer.observe(document.body,{subtree:true,childList:true,attributes:true});
      read();
    })`);
    return { selected, restarted: original !== contents.getOSProcessId() };
  });
  assert.deepEqual(recovered, { selected: id, restarted: true });
  assert.equal(count(), submitted);
  console.log("崩溃后自动重建渲染进程、定位原会话、恢复待答且不重投通过");
  return newUtility;
}
