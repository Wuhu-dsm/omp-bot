/** 实际运行桌面产物；只读观测预加载桥事件，不向页面注入业务状态。 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';
import { desktopExecutable } from '../runtime.mjs';

const desktop = resolve(import.meta.dirname, '..');

/** 测试进程与正式用户配置隔离，记录本次创建的 PID 以检验退出。 */
export async function openWindow(root, workspace, output, pick = false, { switches = [], media, initialSize } = {}) {
  const env = { ...process.env, OMP_BOT_AGENT_DIR: join(root, 'agent'), PI_NATIVES_DIR: join(root, 'natives') };
  delete env.ELECTRON_RUN_AS_NODE;
  // Playwright 通过 CDP 驱动隐藏页面。仅显式的原生选目录验收需要前台窗口。
  env.OMP_BOT_E2E_HIDDEN = pick ? '0' : '1';
  if (!process.argv.includes('--live')) env.PI_EDIT_VARIANT = 'sloppy';
  delete env.OPENAI_API_KEY;
  delete env.OPENAI_API_BASE;
  delete env.OPENAI_BASE_URL;
  const app = await _electron.launch({ executablePath: desktopExecutable, cwd: pick ? root : workspace,
    args: [`--user-data-dir=${join(root, 'profile')}`, ...switches, desktop], env, timeout: 20000 });
  const errors = [];
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('request', r => { if (/^https?:/.test(r.url())) errors.push('渲染器发起了外部网络请求'); });
  const events = [];
  const pids = new Set();
  let start;
  const startups = [];
  const shot = async (name, inMotion = false) => {
    if (!inMotion) await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(animation =>
      animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished)));
    await page.screenshot({ path: join(output, `${name}.png`), scale: 'css' });
  };
  async function close() {
    if (!page.isClosed()) {
      const closed = once(app.process(), 'exit', { signal: AbortSignal.timeout(12000) });
      // 关窗只驻留；离屏验收调用与托盘相同的原生退出菜单项。
      if (pick) await app.close();
      else await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('quit').click());
      await closed;
    }
    for (const pid of pids) assert.throws(() => process.kill(pid, 0), `未回收的内核 ${pid}`);
    assert.deepEqual(errors, []);
    console.log(`退出后 ${pids.size} 个内核均已回收，页面错误 0`);
  }
  async function failure(error) {
    console.error('桌面验收失败：', error.message, errors, '事件末尾：', events.slice(-8).map(e =>
      e.kind === 'session_event' ? [e.event.type, e.event.toolName, e.event.isError, e.event.payload?.error] : e.kind));
    if (!page.isClosed()) {
      console.error((await page.locator('body').innerText()).slice(-900));
      await shot('failure');
    }
    await app.close();
    throw error;
  }
  try {
    await page.locator('#welcomeInput').waitFor();
    if (initialSize) {
      await app.evaluate(({ BrowserWindow }, { width, height }) =>
        BrowserWindow.getAllWindows()[0].setContentSize(width, height), initialSize);
    }
    if (media) {
      // Electron 第一个文档先于 CDP 连接运行。媒体设置生效后重新加载，在注册观测器之前重建首帧。
      await page.emulateMedia(media);
      await page.reload();
      await page.locator('#welcomeInput').waitFor();
    }
    const config = await app.evaluate(({ BrowserWindow }) => {
      const { sandbox, contextIsolation, nodeIntegration } = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
      return { sandbox, contextIsolation, nodeIntegration };
    });
    assert.deepEqual(config, { sandbox: true, contextIsolation: true, nodeIntegration: false });
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    assert.deepEqual(await page.evaluate(() => window.ompDesktop.host.listTabs()), []);
    await page.exposeFunction('recordDesktopEvent', e => {
      events.push(e);
      if (e.kind === 'tab_status') {
        if (e.tab.status === 'starting') start = performance.now();
        if (e.tab.pid) {
          if (!pids.has(e.tab.pid)) startups.push(Math.round(performance.now() - start));
          pids.add(e.tab.pid);
        }
      }
    });
    await page.evaluate(() => { window.ompDesktop.host.onEvent(e => { void window.recordDesktopEvent(e); }); });
    if (pick) {
      console.log(`原生目录选择：${workspace}`);
      await page.locator('#addWorkspaceBtn').click();
      await page.waitForFunction(name => document.querySelector('#headerBreadcrumb')?.textContent.includes(name),
        '验收项目', { timeout: 150000 });
    }
  } catch (err) { return failure(err); }
  return { app, page, shot, events, startups, pids, close, failure };
}

/** 从页面实际状态等待终态，禁止仅以网络完成视为成功。 */
export async function settled(page, expected, timeout = 30000) {
  await page.locator('#sendChatBtn[data-action="send"]').waitFor({ timeout });
  const turn = page.locator('.stream-turn[data-latest][data-stage=done]');
  await turn.getByText(expected, { exact: false }).last().waitFor({ timeout: 5000 });
}

/** 从视图输入，走键盘快捷键或原位圆形按钮。 */
export async function send(page, text, key = 'Enter') {
  const input = page.locator('#welcomeInput, #chatInput');
  await input.fill(text);
  if (key === 'button') await page.locator('#welcomeSendBtn, #sendChatBtn').click();
  else await input.press(key);
}

/** 日志仅报告计数，原始载荷和凭证不进入报告。 */
export function assertFlow(win, live) {
  const events = win.events.filter(e => e.kind === 'session_event').map(e => e.event);
  const deltas = events.filter(e => e.type === 'message_delta' && e.deltaKind === 'text' && e.delta);
  const tools = events.filter(e => e.type === 'tool_end');
  assert.ok(deltas.length > 1, '不是增量输出');
  assert.ok(tools.some(e => e.toolName === 'read' && !e.isError), '没有真实的读取结果');
  if (live) {
    assert.ok(!tools.some(e => e.isError), '有失败工具');
    assert.ok(!events.some(e => e.payload?.error || e.type === 'notice'), '真实链路出现错误或重试');
    assert.ok(win.startups[0] < 1200, `冷启动握手 ${win.startups[0]} ms`);
  }
  assert.equal(events.filter(e => e.type === 'agent_start').length, events.filter(e => e.type === 'agent_end').length);
  const report = { handshakeMs: win.startups, textDeltas: deltas.length, tools: tools.map(t => t.toolName),
    turns: events.filter(e => e.type === 'turn_end').length, completed: events.filter(e => e.type === 'agent_end').length };
  console.log(report);
  return report;
}
