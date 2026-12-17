/** 专项验收只替换回环模型端点；审批、IPC 与工具均经真实编译 Worker。 */
import assert from 'node:assert/strict';
import { appendFile, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createHostControlFacade } from '@omp-bot/host-core';
import { LOCKED_OMP_VERSION } from '@omp-bot/protocol';
import { offlineProvider } from '../../../../../apps/desktop/e2e/provider.mjs';

const bun = process.execPath;
const temp = 'D:/tmp';
const repo = resolve(import.meta.dir, '../../../../..');
const normalize = value => value.replaceAll('\\', '/').toLowerCase();
export const cached = 'always-ask-cached';
export const labels = { once: '仅允许这一次', session: '本次会话中始终允许', always: '始终允许', deny: '拒绝' };
export const writeTool = (path, content) => ({ tool: 'write', args: { path, content } });
export const readTool = path => ({ tool: 'read', args: { path } });
export const bashTool = (command, extra) => ({ tool: 'bash', args: { command, ...extra } });
export const evalTool = code => ({ tool: 'eval', args: { language: 'js', code, timeout: 12 } });

async function stageNatives(root) {
  const require = createRequire(import.meta.url);
  const natives = require.resolve('@oh-my-pi/pi-natives/package.json');
  const v = (await Bun.file(natives).json()).version;
  assert.equal(v, LOCKED_OMP_VERSION);
  const leaf = createRequire(natives).resolve('@oh-my-pi/pi-natives-win32-x64/package.json');
  const nativeDir = join(root, 'natives');
  const name = 'pi_natives.win32-x64.node';
  await mkdir(join(nativeDir, v), { recursive: true });
  await copyFile(join(dirname(leaf), name), join(nativeDir, v, name));
  return nativeDir;
}

/** 外层用最小环境另起测试；内层才允许读取 SDK 配置或启动 Worker/守护进程。 */
export async function isolated(entry, name, run, unit = 'unit-c') {
  assert.equal(normalize(process.env.TEMP ?? ''), normalize(temp));
  assert.equal(normalize(process.env.TMP ?? ''), normalize(temp));
  assert.equal(Bun.version, '1.4.5');
  const worker = resolve(process.argv[2] ?? join(repo, 'dist/worker/omp-bot-worker.exe'));
  assert.notEqual(normalize(worker), normalize(bun));
  assert(await Bun.file(worker).exists(), '缺少已编译的候选 Worker');
  const root = process.env.OMP_PERMISSIONS_ROOT;
  if (!root) {
    const scratch = await mkdtemp(`${temp}/omp-permissions-`);
    const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'SystemDrive', 'OMP_S15_PYTHON']
      .filter(key => process.env[key]).map(key => [key, process.env[key]]));
    Object.assign(env, {
      PATH: `${dirname(bun)};${env.SystemRoot}\\System32`, TEMP: temp, TMP: temp, TMPDIR: temp,
      OMP_PERMISSIONS_ROOT: scratch, PI_NO_PTY: '1', PI_NO_TITLE: '1', NO_COLOR: '1',
      HTTPS_PROXY: '', HTTP_PROXY: '', ALL_PROXY: '',
    });
    for (const [key, dir] of Object.entries({
      HOME: 'home', USERPROFILE: 'home', APPDATA: 'appdata', LOCALAPPDATA: 'localappdata',
      XDG_CONFIG_HOME: 'xdg-config', XDG_CACHE_HOME: 'xdg-cache', XDG_DATA_HOME: 'xdg-data',
      XDG_STATE_HOME: 'xdg-state', XDG_RUNTIME_DIR: 'runtime',
      PI_CODING_AGENT_DIR: 'agent', OMP_DAEMON_DIR: 'daemon',
    })) {
      env[key] = join(scratch, dir);
      await mkdir(env[key], { recursive: true });
    }
    try {
      const child = Bun.spawn([bun, '--no-env-file', entry, worker], {
        cwd: scratch, env, stdout: 'inherit', stderr: 'inherit', stdin: 'ignore',
      });
      process.exitCode = await child.exited;
    } finally {
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    }
    return;
  }
  assert.match(normalize(root), /^d:\/tmp\/omp-permissions-[a-z0-9]+$/);
  assert.equal(process.env.OMP_DAEMON_DIR, join(root, 'daemon'));
  assert.equal(process.env.PI_CODING_AGENT_DIR, join(root, 'agent'));
  assert.equal(normalize(process.cwd()), normalize(root));
  process.env.PI_NATIVES_DIR = await stageNatives(root);
  const options = { cwd: root, env: { ...process.env }, stdout: 'ignore', stderr: 'inherit', stdin: 'ignore' };
  const daemonProcess = Bun.spawn([worker, '__omp_worker_daemon'], options);
  const { probeDaemon } = await import('@oh-my-pi/pi-coding-agent/daemon/client');
  let daemon;
  let report;
  try {
    const deadline = Date.now() + 5_000;
    do {
      assert.equal(daemonProcess.exitCode, null, '隔离守护进程启动失败');
      daemon = await probeDaemon();
      if (daemon) break;
      await Bun.sleep(25);
    } while (Date.now() < deadline);
    assert.equal(daemon?.welcome.daemon.pid, daemonProcess.pid, '验收只能连接本次启动的编译守护进程');
    report = await run(root, worker);
  } finally {
    try {
      if (daemon) await daemon.request({ op: 'shutdown' }, AbortSignal.timeout(5_000));
    } finally {
      daemon?.close();
      if (!daemon) daemonProcess.kill();
      let timer;
      try {
        const code = await Promise.race([daemonProcess.exited, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('隔离守护进程未正常退出')), 5_000);
        })]);
        if (daemon) assert.equal(code, 0);
      } finally {
        clearTimeout(timer);
        if (daemonProcess.exitCode === null) {
          daemonProcess.kill();
          await daemonProcess.exited;
        }
      }
    }
  }
  const output = join(repo, 'out/m2-s1.5', unit);
  await mkdir(output, { recursive: true });
  await writeFile(join(output, `${name}.json`), JSON.stringify({ compiled: true, ...report, sdk: LOCKED_OMP_VERSION }, null, 2));
  console.log(`${name}：通过`);
}

export async function fixture(root, worker, configure, run, requireS15 = true) {
  const agent = join(root, 'agent');
  const a = join(root, 'project-a');
  const b = join(root, 'project-b');
  await Promise.all([a, b].map(dir => mkdir(dir, { recursive: true })));
  const nativesDir = process.env.PI_NATIVES_DIR;
  const model = await offlineProvider(agent);
  const events = [];
  const listeners = new Set();
  const host = createHostControlFacade({ workerExecutable: worker, requireS15,
    agentDir: agent, nativesDir, tempDir: root, idleSleepMs: 0 });
  const unlisten = host.subscribe(event => {
    events.push(event);
    for (const listener of listeners) listener(event);
  });
  try {
    await appendFile(join(agent, 'config.yml'), `${configure(a, b)}\n`);
    const init = async (tabId, cwd = tabId === 'B' ? b : a) => {
      host.registerTab({ tabId, cwd, deferStart: true });
      return await host.initSession(tabId, { provider: 'localtest', modelId: 'offline-chat' });
    };
    const start = (tab, description, first, permission = 'yolo', holdFinal = false) => {
      const initial = events.length;
      const initialModel = model.calls.length;
      const final = { parts: [`完成：${description}`] };
      model.queue.push(first);
      if (!holdFinal) model.queue.push(final);
      const pending = host.sendPrompt(tab, { message: description, permission, startedAt: Date.now() });
      pending.catch(() => {});
      return { initial, initialModel, tab, pending, description, final };
    };
    const approval = async turn => {
      const accept = event => event.kind === 'ui_request' && event.tabId === turn.tab && event.request.meta?.approval;
      const seen = events.slice(turn.initial).find(accept);
      if (seen) return seen;
      const waiting = Promise.withResolvers();
      const listener = event => { if (accept(event)) waiting.resolve(event); };
      listeners.add(listener);
      let timer;
      try {
        return await Promise.race([waiting.promise,
          turn.pending.then(status => {
            const own = events.slice(turn.initial).filter(event => event.tabId === turn.tab);
            throw new Error(`审批前已结算（${turn.description}）：${JSON.stringify({
              status, events: own.map(event => event.event?.type ?? event.kind),
              tools: results(turn), modelCalls: model.calls.length - turn.initialModel,
            })}`);
          }),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`等待 ${turn.tab} 审批超时`)), 12_000); }),
        ]);
      } finally {
        clearTimeout(timer);
        listeners.delete(listener);
      }
    };
    const answer = (request, choice, alternative) => host.respondUi(request.requestId,
      { cancelled: false, value: labels[choice], alternative });
    function results(turn) {
      return events.slice(turn.initial).filter(event => event.kind === 'session_event' && event.tabId === turn.tab &&
        event.event.type === 'tool_end').map(event => event.event);
    }
    const finish = async (turn, expectedApprovals) => {
      const status = await turn.pending;
      assert.equal(status.completed, true);
      const own = events.slice(turn.initial).filter(event => event.tabId === turn.tab);
      assert.equal(own.filter(event => event.kind === 'session_event' && event.event.type === 'agent_end').length, 1);
      assert.equal(own.filter(event => event.kind === 'ui_request' && event.request.meta?.approval).length, expectedApprovals);
      const last = model.calls.slice(turn.initialModel).findLast(call => call.messages.some(message =>
        message.role === 'user' && JSON.stringify(message.content).includes(turn.description ?? '')));
      const toolResult = last?.messages.findLast(message => message.role === 'tool');
      return { result: results(turn).at(-1), text: JSON.stringify(toolResult?.content ?? '') };
    };
    await init('A');
    await init('B');
    return await run({ a, b, agent, host, model, events, init, approval, answer, finish, start });
  } finally {
    unlisten();
    await host.dispose();
    model.close();
  }
}
