/** 实际运行桌面产物；只读观测预加载桥事件，不向页面注入业务状态。 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';
import { desktopExecutable } from '../runtime.mjs';
import { assertScratch } from '../../../scripts/verification-platform.mjs';

const desktop = resolve(import.meta.dirname, '..');

/** 子进程只继承系统运行所需的变量；离线端点来自夹具配置或显式传入的回环授权地址。 */
export async function desktopEnvironment(root, kimiOAuthHost) {
  const live = process.argv.includes('--live');
  const hostHome = process.env.HOME;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(systemroot|windir|comspec|pathext|systemdrive|programfiles(?:\(x86\))?|programw6432|lang|lc_all|lc_ctype)$/i.test(key)
    || (live && /^(?:https?|all|no)_proxy$/i.test(key))));
  const dirs = { HOME: 'home', USERPROFILE: 'home', APPDATA: 'appdata', LOCALAPPDATA: 'localappdata',
    XDG_CONFIG_HOME: 'xdg-config', XDG_CACHE_HOME: 'xdg-cache', XDG_DATA_HOME: 'xdg-data', XDG_STATE_HOME: 'xdg-state',
    XDG_RUNTIME_DIR: 'runtime', BUN_INSTALL_CACHE_DIR: 'bun-cache', PI_CODING_AGENT_DIR: 'agent', PI_NATIVES_DIR: 'natives',
    TEMP: 'tmp', TMP: 'tmp', TMPDIR: 'tmp' };
  for (const [key, dir] of Object.entries(dirs)) env[key] = join(root, dir);
  await Promise.all([...new Set(Object.values(dirs))].map(dir => mkdir(join(root, dir), { recursive: true, mode: 0o700 })));
  Object.assign(env, { PATH: process.env.PATH, OMP_BOT_AGENT_DIR: env.PI_CODING_AGENT_DIR, PI_AUTH_NO_BORROW: '1',
    PI_NOTIFICATIONS: 'off', ...(process.env.PI_NO_TITLE === '1' && { PI_NO_TITLE: '1' }),
    // Linux 离屏 Electron 仍需继承显示服务；窗口本身保持隐藏，不占用前台。
    ...(process.env.DISPLAY && { DISPLAY: process.env.DISPLAY }),
    ...((process.env.XAUTHORITY || (hostHome && join(hostHome, '.Xauthority')))
      && { XAUTHORITY: process.env.XAUTHORITY || join(hostHome, '.Xauthority') }) });
  const daemon = process.env.OMP_BOT_E2E_DAEMON_DIR;
  // 验收编排负责它创建的守护根；直接调用则由 SDK 使用隔离用户目录，不借用本机守护进程。
  if (daemon) env.OMP_DAEMON_DIR = assertScratch(daemon, 'omp-daemon-smoke-');
  if (kimiOAuthHost) env.KIMI_CODE_OAUTH_HOST = kimiOAuthHost;
  return env;
}

/** 截图禁止包含真实用户目录或凭据。 */
export const privateScreenText = /\/Users\/|[a-z]:[\\/]Users[\\/]|Bearer\s+\S+|api[_-]?key\s*[:=]/i;

/** 测试进程与正式用户配置隔离，记录本次创建的 PID 以检验退出。 */
export async function openWindow(root, workspace, output, pick = false, { switches = [], media, initialSize, kimiOAuthHost, runtimeDaemon } = {}) {
  const env = await desktopEnvironment(root, kimiOAuthHost);
  // S2 由场景持有私有守护根，不能把它当成系统临时目录下的普通验收根。
  if (runtimeDaemon) env.OMP_DAEMON_DIR = assertScratch(runtimeDaemon, 'omp-daemon-smoke-', env.XDG_RUNTIME_DIR);
  // Playwright 通过 CDP 驱动隐藏页面。仅显式的原生选目录验收需要前台窗口。
  env.OMP_BOT_E2E_HIDDEN = pick ? '0' : '1';
  if (!process.argv.includes('--live')) env.PI_EDIT_VARIANT = 'sloppy';
  const beforeHandles = process.platform === 'win32' ? new Set(process._getActiveHandles?.() ?? []) : null;
  const app = await _electron.launch({ executablePath: desktopExecutable, cwd: pick ? root : workspace,
    args: [`--user-data-dir=${join(root, 'profile')}`, ...switches, desktop], env, timeout: 20000 });
  const child = app.process();
  const electronSockets = beforeHandles
    ? (process._getActiveHandles?.() ?? []).filter(handle => !beforeHandles.has(handle) &&
        handle?.remoteAddress === '127.0.0.1' && typeof handle.remotePort === 'number' && typeof handle.destroy === 'function')
    : [];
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
      const closed = once(child, 'exit', { signal: AbortSignal.timeout(12000) });
      // 关窗只驻留；离屏验收调用与托盘相同的原生退出菜单项。
      if (pick) await app.close();
      else await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('quit').click());
      await closed;
    }
    for (const pid of pids) assert.throws(() => process.kill(pid, 0), `未回收的内核 ${pid}`);
    assert.deepEqual(errors, []);
    if (process.platform === 'win32') {
      // Windows 脱离的守护进程或输入法可能继承宿主管道与调试套接字；宿主及内核退出后释放测试端句柄。
      for (const stream of child.stdio) stream?.destroy();
      for (const socket of electronSockets) socket.destroy();
      child.unref();
    }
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
  // 切换工作区后模型目录异步刷新；键盘操作不像 click 那样自动等待按钮可用。
  const ready = page.locator(':is(#welcomeSendBtn, #sendChatBtn):enabled:not([data-action=stop])');
  if (key === 'button') await ready.click();
  else {
    await ready.waitFor();
    await input.press(key);
  }
}

/** 原生档位探测会在结算时静默刷新当前模型能力；重试、降级告警和其他通知仍视作异常。 */
export function isUnexpectedNotice(event, provider, model) {
  if (event?.type !== 'notice') return false;
  if (!event.modelUpdate || event.message) return true;
  if (provider && event.modelUpdate.provider !== provider) return true;
  if (model && event.modelUpdate.id !== model) return true;
  return false;
}

/** 日志仅报告计数，原始载荷和凭证不进入报告。 */
export function assertFlow(win, live, target) {
  const events = win.events.filter(e => e.kind === 'session_event').map(e => e.event);
  const deltas = events.filter(e => e.type === 'message_delta' && e.deltaKind === 'text' && e.delta);
  const tools = events.filter(e => e.type === 'tool_end');
  assert.ok(deltas.length > 1, '不是增量输出');
  assert.ok(tools.some(e => e.toolName === 'read' && !e.isError), '没有真实的读取结果');
  if (live) {
    assert.ok(!tools.some(e => e.isError), '有失败工具');
    assert.ok(!events.some(e => e.payload?.error || isUnexpectedNotice(e, target?.provider, target?.model)), '真实链路出现错误或重试');
    assert.ok(win.startups[0] < 1200, `冷启动握手 ${win.startups[0]} ms`);
  }
  assert.equal(events.filter(e => e.type === 'agent_start').length, events.filter(e => e.type === 'agent_end').length);
  const report = { handshakeMs: win.startups, textDeltas: deltas.length, tools: tools.map(t => t.toolName),
    turns: events.filter(e => e.type === 'turn_end').length, completed: events.filter(e => e.type === 'agent_end').length };
  console.log(report);
  return report;
}
