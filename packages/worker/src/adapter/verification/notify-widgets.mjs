/** 同版 SDK 正对照：开启真实原生组件；与编译 Worker 验收共享回环供应方和作业类型。 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { assertScratch, lockedOmpVersion, samePath } from '../../../../../scripts/verification-platform.mjs';
import { setAgentDir } from '@oh-my-pi/pi-utils/dirs';
import { Settings, ModelRegistry, SessionManager, discoverAuthStorage, createAgentSession, VERSION } from '@oh-my-pi/pi-coding-agent';
import { shellJobController } from '@oh-my-pi/pi-coding-agent/exec/shell-job-controller';
import { cfgAsyncWidgets, cfgLaunchEnabled, cfgToolsApprovalMode } from '@oh-my-pi/pi-coding-agent/tools/settings';

const cwd = process.cwd();
const agentDir = process.env.PI_CODING_AGENT_DIR;
const root = assertScratch(dirname(agentDir), 'omp-bot-jobs-');
assert.ok(samePath(cwd, join(root, 'native-widgets')) && samePath(dirname(cwd), root));
assert.equal(VERSION, lockedOmpVersion);
setAgentDir(agentDir);
const authStorage = await discoverAuthStorage(agentDir);
const modelRegistry = new ModelRegistry(authStorage, join(agentDir, 'models.yml'));
await modelRegistry.refresh('offline');
const settings = await (await Settings.init({ cwd, agentDir })).cloneForCwd(cwd);
assert.equal(cfgAsyncWidgets.get(settings), true);
cfgLaunchEnabled.override(settings, false);
cfgToolsApprovalMode.override(settings, 'yolo');
const { session } = await createAgentSession({
  cwd, agentDir, settings, authStorage, modelRegistry, model: modelRegistry.find('localtest', 'offline-chat'),
  sessionManager: SessionManager.inMemory(cwd), backgroundLifecycle: 'externalHost', waitShellJobs: true, timedPromotion: true,
  hasUI: true, autoTitle: false, enableMCP: false, enableLsp: false, spawns: '', toolNames: ['bash', 'wait'],
  restrictToolNames: true, disableExtensionDiscovery: true, disableModelFallback: true, disableServerSideFallback: true,
  cacheWarming: 'off',
});
try {
  const settled = Promise.withResolvers();
  const unsubscribe = session.subscribe(event => { if (event.type === 'agent_end') settled.resolve(); });
  try {
    const prompt = session.prompt('正对照：允许 SDK 生成原生后台作业组件。');
    let observed = false;
    const presentation = setInterval(() => {
      for (const job of session.asyncJobManager.getAllJobs()) {
        if (job.origin !== 'command' || job.foreground || job.status !== 'running') continue;
        const view = session.inspectAsyncJob(job.id);
        if (view?.widget) observed = true;
      }
    }, 120);
    try {
      const deadline = Date.now() + 10_000;
      while (!(await Bun.file(join(cwd, 'steer')).exists()) && Date.now() < deadline) await Bun.sleep(35);
      assert.ok(await Bun.file(join(cwd, 'steer')).exists());
      await session.prompt('将前台命令转为后台等待。', { streamingBehavior: 'steer' });
      await prompt;
      await settled.promise;
      assert.ok(observed, '正对照未打开原生作业视图');
    } finally {
      clearInterval(presentation);
    }
  } finally {
    unsubscribe();
  }
} finally {
  await shellJobController(session.asyncJobManager).terminate({ ownerId: session.getAgentId() });
  await session.dispose();
}
