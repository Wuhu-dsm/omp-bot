/** 同版 Shell 原生作业和供应商请求对照；不依据命令文本猜测是否保持本轮。 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { offlineProvider } from '../../../../../apps/desktop/e2e/provider.mjs';

// SDK 按进程持有 SQLite 连接；Windows 由父进程在子进程退出后删除隔离目录。
if (!process.argv[2]) {
  const dir = await mkdtemp(join(tmpdir(), 's15-receipt-'));
  try {
    const run = Bun.spawn([process.execPath, import.meta.path, dir], { stdout: 'inherit', stderr: 'inherit' });
    process.exitCode = await run.exited;
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  process.exit(process.exitCode);
}
const root = process.argv[2];
const agentDir = join(root, 'agent');
const cwd = join(root, 'work');
await Promise.all([agentDir, cwd].map(p => mkdir(p)));
Object.assign(process.env, { OMP_DAEMON_DIR: join(root, 'daemon'), PI_NO_TITLE: '1', PI_NO_PTY: '1' });
const provider = await offlineProvider(agentDir);
const { isolateDaemonForSmokeTest } = await import('@oh-my-pi/pi-coding-agent/daemon/client');
const cleanup = await isolateDaemonForSmokeTest();
const { setAgentDir } = await import('@oh-my-pi/pi-utils/dirs');
setAgentDir(agentDir);
const { Settings, ModelRegistry, SessionManager, discoverAuthStorage, createAgentSession, VERSION } = await import('@oh-my-pi/pi-coding-agent');
const { shellJobController } = await import('@oh-my-pi/pi-coding-agent/exec/shell-job-controller');
const { cfgAsyncWidgets, cfgLaunchEnabled, cfgToolsApprovalMode } = await import('@oh-my-pi/pi-coding-agent/tools/settings');
const proof = [];
try {
  const authStorage = await discoverAuthStorage(agentDir);
  const modelRegistry = new ModelRegistry(authStorage, join(agentDir, 'models.yml'));
  await modelRegistry.refresh('offline');
  const settings = await Settings.init({ cwd, agentDir });
  cfgAsyncWidgets.override(settings, false);
  cfgLaunchEnabled.override(settings, false);
  cfgToolsApprovalMode.override(settings, 'yolo');
  for (const [lifecycle, waitShellJobs, timeout, expected] of [
    ['externalHost', true, 10, true], ['externalHost', true, undefined, false],
    ['externalHost', true, 0, false], ['externalHost', false, 10, false], ['interactive', true, 10, true],
  ]) {
    const { session } = await createAgentSession({ cwd, agentDir, settings, authStorage, modelRegistry,
      sessionManager: SessionManager.inMemory(cwd), model: modelRegistry.find('localtest', 'offline-chat'),
      backgroundLifecycle: lifecycle, waitShellJobs, timedPromotion: true, autoTitle: false,
      hasUI: true, enableMCP: false, enableLsp: false, spawns: '', cacheWarming: 'off',
      restrictToolNames: true, disableExtensionDiscovery: true, toolNames: ['bash', 'wait'] });
    const start = provider.calls.length;
    const phases = [];
    const done = Promise.withResolvers();
    session.subscribe(event => {
      if (event.type.startsWith('agent_')) phases.push(event.type);
      if (event.type === 'agent_end') done.resolve();
    });
    try {
      provider.queue.push({ tool: 'bash', args: { command: '(sleep 0.7; echo done) &', timeout } },
        { parts: ['收到'] }, ...expected ? [{ parts: ['已结束'] }] : []);
      await session.prompt('执行一次后台验证');
      await Promise.race([done.promise, Bun.sleep(10000).then(() => { throw Error('等待结算超时'); })]);
      const calls = provider.calls.slice(start);
      const info = session.asyncJobManager.getAllJobs().filter(j => j.origin === 'shellChild');
      const text = JSON.stringify(calls[1]?.messages.findLast(m => m.role === 'tool')?.content ?? '');
      assert.equal(info.length, 1, text.slice(-500));
      assert.equal(info[0].holdsRun, expected);
      assert.equal(text.includes('nohup'), lifecycle === 'interactive');
      if (lifecycle === 'externalHost') {
        assert.equal(text.includes('do not keep your final answer open'), !expected);
        assert.equal(text.includes('results auto-deliver'), expected);
        const wait = calls[0].tools.find(t => t.function.name === 'wait').function.description;
        assert.match(wait, /auto-deliver/);
        assert.match(wait, /observe-only/);
      }
      assert.equal(calls.length, expected ? 3 : 2);
      assert.equal(phases.filter(p => p === 'agent_end').length, 1);
      proof.push({ lifecycle, waitShellJobs, timeout: timeout ?? 'omitted', holdsRun: info[0].holdsRun,
        automatic: text.includes('results auto-deliver'), tuiNotice: text.includes('nohup'), requests: calls.length, phases });
    } finally {
      await shellJobController(session.asyncJobManager).terminate({ ownerId: session.getAgentId() });
      await session.dispose();
    }
  }
  const evidence = resolve('out/m2-s1.5/patch');
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, 'receipts.json'), JSON.stringify({ version: VERSION, proof }, null, 2));
  console.log(proof);
} finally {
  provider.close();
  await cleanup();
}
