/** 通过正式编译 Worker 的 Eval 调用验证根授权，绝不让外层进程碰到本机真实历史。 */
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { link, mkdir, rm, symlink } from 'node:fs/promises';
import { evalTool, fixture, isolated } from './permissions-runtime.mjs';

await isolated(import.meta.path, 'archive', async (root, worker) => {
  const { seedHistory, hash } = await import('./eval-isolation-fixtures.mjs');
  const cwd = join(root, 'project-a');
  const agent = join(root, 'agent');
  const config = join(agent, 'config.yml');
  const shared = join(homedir(), '.omp', 'agent');
  assert.equal(homedir(), join(root, 'home'));
  const query = crypto.randomUUID();
  const inside = crypto.randomUUID(), outside = crypto.randomUUID();
  await Promise.all([cwd, shared].map(dir => mkdir(dir, { recursive: true })));
  const own = await seedHistory(agent, cwd, `${query} ${inside}`);
  const foreign = await seedHistory(shared, cwd, `${query} ${outside}`);
  const report = [];
  const run = (name, value, expected, s15 = true) => fixture(root, worker,
    () => value === undefined ? '' : `archive:\n  enabled: ${value}`,
    async ({ b, host, start, finish, model }) => {
      const bytes = hash(await Bun.file(config).text());
      const state = await host.getSessionCapabilities('A');
      const preludes = state.capabilities.filter(item => item.surface === 'eval_prelude');
      const denial = state.denials.find(item => item.name === 'archive');
      assert.deepEqual(preludes.map(item => item.name), expected ? ['archive'] : [], name);
      const rejected = ['autoresearch', 'video_read', 'resolve', 'reject', 'propose', 'task', 'computer', 'browser'];
      assert.equal(state.capabilities.some(item => rejected.includes(item.name)), false);
      if (!s15) assert.ok(!state.capabilities.some(item => item.name === 'wait'));
      const exec = async code => {
        const turn = start('A', `隔离查询 ${name}`, evalTool(code));
        const { text, result } = await finish(turn, 0);
        assert.equal(result?.toolName, 'eval');
        assert.equal(result.isError, false, text.slice(0, 240));
        assert.ok(!text.includes(outside));
        assert.equal(model.calls.length - turn.initialModel, 2);
        return text;
      };
      let fileLinkKind;
      if (expected) {
        assert.ok(!denial);
        assert.equal(preludes[0].advertised, 'advertised');
        const grep = `${JSON.stringify(query)}, {project:'*', sources:['user']}`;
        const found = await exec(`globalThis.savedArchive = archive.grep; await archive.grep(${grep})`);
        assert.ok(found.includes(inside), found.slice(0, 300));
        const read = ref => exec(`try { await archive.transcript(${JSON.stringify(ref)}) } catch (e) { print(String(e)) }`);
        assert.ok((await read(own.id)).includes(inside));
        assert.match(await read(foreign.id), /当前配置根中没有唯一的匹配会话/);
        for (const path of [foreign.file, relative(cwd, foreign.file)]) assert.match(await read(path), /仅接受会话 ID/);
        const deniedBulk = async calls => {
          const steps = calls.map(([name, call]) => `[${JSON.stringify(name)}, () => ${call}]`);
          const output = await exec(`for (const [name, fn] of [${steps}]) {
            try { await fn(); print(name + ": 不应执行"); }
            catch (e) { print(name + ": " + String(e)); }
          }`);
          assert.ok(!output.includes('不应执行'), output);
          for (const [name] of calls) {
            assert.match(output, new RegExp(`${name}: [^\\\\]*当前配置根的 Archive 历史包含链接或越界路径`));
          }
        };
        const fileLink = join(dirname(own.file), basename(foreign.file));
        // Windows 未授予创建符号链接的权限时，用同一根外文件的硬链接验证文件边界。
        try {
          await symlink(foreign.file, fileLink, 'file');
          fileLinkKind = 'symlink';
        } catch (error) {
          if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
          await link(foreign.file, fileLink);
          fileLinkKind = 'hardlink';
        }
        try {
          await deniedBulk([
            ['grep', `archive.grep(${grep})`],
            ['projects', 'archive.projects()'],
            ['sessions', "archive.sessions({project:'*'})"],
            ['calls', "archive.calls({project:'*'})"],
            ['stats', "archive.stats({project:'*'})"],
            ['search', `archive.search(${JSON.stringify(query)}, {project:'*'})`],
          ]);
          assert.match(await read(foreign.id), /当前配置根中没有唯一的匹配会话/);
          assert.ok((await read(own.id)).includes(inside));
        } finally {
          await rm(fileLink);
        }
        const { sessionDirForCwd } = await import('@oh-my-pi/pi-coding-agent/session/session-paths');
        const dirLink = sessionDirForCwd(b, join(agent, 'sessions'));
        await symlink(dirname(foreign.file), dirLink, 'junction');
        try {
          await deniedBulk([['grep', `archive.grep(${JSON.stringify(query)},
            {project:${JSON.stringify(b)}, sources:['user']})`]]);
          assert.match(await read(foreign.id), /当前配置根中没有唯一的匹配会话/);
        } finally {
          await rm(dirLink);
        }
        assert.ok((await exec(`await globalThis.savedArchive(${grep})`)).includes(inside));
        assert.equal(hash(await Bun.file(config).text()), bytes);

        // 不重载 SDK 设置，先保证已捕获的函数在同一活动会话立即失效，再在同进程重建。
        await rm(config);
        const revoked = await host.getSessionCapabilities('A');
        assert.equal(revoked.sessionInstanceId, state.sessionInstanceId);
        assert.ok(!revoked.capabilities.some(item => item.name === 'archive'));
        assert.equal(revoked.denials.find(item => item.name === 'archive')?.reason, 'policy_denied');
        const stale = await exec(`try { await globalThis.savedArchive(${grep}); print("不应执行"); }
          catch (e) { print(String(e)); }`);
        assert.match(stale, /not enabled in the current session|当前会话未授权访问 Archive/);
        assert.ok(!stale.includes(inside) && !stale.includes('不应执行'));
        const rebuilt = await host.initSession('A', { provider: 'localtest', modelId: 'offline-chat' });
        assert.notEqual(rebuilt.sessionInstanceId, state.sessionInstanceId);
        const after = await host.getSessionCapabilities('A');
        assert.ok(!after.capabilities.some(item => item.name === 'archive'));
        assert.equal(after.denials.find(item => item.name === 'archive')?.reason, 'policy_denied');
        assert.match(await exec('print(typeof globalThis.archive)'), /undefined/);
        assert.equal(await Bun.file(config).exists(), false);
      } else {
        assert.equal(denial?.reason, value === false ? 'user_disabled' : 'policy_denied');
        assert.match(await exec('print(typeof globalThis.archive)'), /undefined/);
        assert.equal(hash(await Bun.file(config).text()), bytes);
      }
      report.push({ name, authorized: expected, denial: denial?.reason, fileLinkKind, requests: model.calls.length });
    }, s15);
  await run('默认不开放', undefined, false);
  await run('独立配置明确授权', true, true);
  await run('重新启动后撤权', false, false);
  const project = join(cwd, '.omp', 'config.yml');
  await Bun.write(project, 'archive:\n  enabled: true\n');
  await run('仅项目配置不得授权', undefined, false);
  await rm(project);
  for (const seed of [own, foreign]) assert.equal(hash(await Bun.file(seed.file).text()), seed.digest);
  // 原独立根上分别做了热访问和关闭；仅在临时目录中改为指向共享根的联接。
  await rm(agent, { recursive: true, force: true, maxRetries: 6 });
  await symlink(shared, agent, 'junction');
  await run('直接或经联接访问共享根均不开放', true, false);
  return { report, sdkHistoryUnchanged: true, foreignPayloadExposed: false };
}, 'unit-f');
