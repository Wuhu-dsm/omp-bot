/** 以两个隔离配置层与多个 Bun 进程验收原生设置写入、回读和重启。 */
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { verifyColdSettings } from './subagent-settings-cold.mjs';

const provider = 'settings-fixture';
const first = `${provider}/fast-fixture`;
const second = `${provider}/reason-fixture`;
const shared = 'shared-agent';
const projectOnly = 'project-agent';
const globalOnly = 'global-agent';
const legacy = 'old-agent';
const removable = 'remove-alone';
const edit = ({ name, source: scope, definition }, whenToUse, systemPrompt) =>
  ({ type: 'edit', name, scope, revision: definition.revision, whenToUse, systemPrompt });
const remove = ({ name, source: scope, definition }) => ({ type: 'delete', name, scope, revision: definition?.revision });
const create = (scope, identifier, systemPrompt) => ({ type: 'create', scope, identifier,
  whenToUse: '检查本地设置。', systemPrompt });
const role = (role, scope, value) => ({ type: 'role', role, scope, value });
const override = (name, property, value) => ({ type: 'override', name, property, value });
const toggle = (name, disabled) => ({ type: 'toggle', name, disabled });
const agent = (snapshot, name) => {
  const matches = snapshot.agents.filter(item => item.name === name);
  assert.equal(matches.length, 1, `发现唯一的 ${name}`);
  return matches[0];
};
const binding = (snapshot, id) => snapshot.roles.find(item => item.id === id);
const read = { type: 'read' };

async function child(phase, root) {
  const cwd = process.cwd();
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  const { openSubagentSettings } = await import('./subagent-settings.mjs');
  const request = await openSubagentSettings({ cwd, agentDir });
  if (phase === 'linked') {
    await assert.rejects(request(role('smol', 'project', second)), /配置链接指向所选范围之外/);
    await assert.rejects(request({ type: 'delete', name: 'outside-agent', scope: 'project', revision: '未授权' }),
      /配置链接指向所选范围之外/);
    assert.equal(await readFile(join(root, 'outside', 'config.yml'), 'utf8'), '# 不可修改\n');
    assert.match(await readFile(join(root, 'outside', 'agents', 'outside-agent.md'), 'utf8'), /链接外部定义/);
    console.log('子代理设置 linked：通过');
    return;
  }
  if (phase === 'other-project') {
    const result = await request(read);
    assert.equal(agent(result, shared).source, 'user');
    assert.equal(agent(result, shared).systemPrompt.trim(), '全局定义');
    assert.equal(agent(result, 'task').advisorOverride, 'on');
    console.log('子代理设置 other-project：通过');
    return;
  }
  if (phase === 'inherited' || phase === 'nearer') {
    const result = await request(read);
    const found = agent(result, shared);
    assert.equal(found.source, 'project');
    if (phase === 'inherited') {
      assert.equal(found.filePath, join(root, 'project', '.omp', 'agents', `${shared}.md`));
      assert.equal(found.definition, undefined);
      await assert.rejects(request({ type: 'delete', name: shared, scope: 'project', revision: '未授权' }),
        /可修改|不能编辑或删除|已变化/);
    } else {
      assert.equal(found.definition.path, join(cwd, '.omp', 'agents', 'nearer-file.md'));
      assert.equal(found.definition.fallback, 'user');
      assert.equal(agent(result, projectOnly).source, 'user');
      const updated = await request(edit(found, '更近的项目用途', '更近的项目新提示'));
      assert.equal(agent(updated, shared).systemPrompt, '更近的项目新提示');
    }
    assert.match(await readFile(join(root, 'project', '.omp', 'agents', `${shared}.md`), 'utf8'), /项目定义/);
    console.log(`子代理设置 ${phase}：通过`);
    return;
  }
  const expectPersisted = async () => {
    const result = await request(read);
    assert.equal(agent(result, shared).source, 'project');
    assert.equal(agent(result, shared).systemPrompt.trim(), '项目定义');
    assert.equal(agent(result, projectOnly).filePath, join(cwd, '.omp', 'agents', `${projectOnly}.md`));
    assert.equal(agent(result, globalOnly).filePath, join(agentDir, 'agents', `${globalOnly}.md`));
    assert.equal(agent(result, shared).disabled, true);
    assert.equal(agent(result, shared).overrideModel, '@smol:high');
    assert.equal(agent(result, shared).resolved, `${second}:high`);
    assert.equal(agent(result, shared).prewalkOverride, first);
    assert.equal(agent(result, shared).prewalk, first);
    assert.equal(agent(result, shared).advisorOverride, 'on');
    assert.equal(agent(result, shared).advisor, '@advisor');
    assert.equal(agent(result, shared).globalDisabled, true);
    assert.deepEqual(agent(result, shared).globalOverrides, { model: '@smol:high', prewalk: first, advisor: 'on' });
    const { allowedModels, ...smol } = binding(result, 'smol');
    assert.deepEqual(allowedModels.toSorted(), [first, second].sort());
    assert.deepEqual(smol, { id: 'smol', source: 'project', global: first, project: second, resolved: second });
    assert.deepEqual(binding(result, 'advisor'), { id: 'advisor', source: 'global', global: second, project: undefined,
      resolved: second, allowedModels });
    return result;
  };
  if (phase === 'write') {
    const initial = await request(read);
    await assert.rejects(request({ type: 'generate', description: '测试离线不调用模型', allowGeneration: true }), /未启用模型生成/);
    assert.deepEqual(initial.models.filter(m => !m.roleOnly).map(m => `${m.provider}/${m.id}`).sort(), [first, second]);
    assert.equal(JSON.stringify(initial).includes('fixture-private-key'), false);
    const { MODEL_ROLE_IDS } = await import('@oh-my-pi/pi-coding-agent/modes/view-model/overlays/model-browser');
    assert.deepEqual(initial.roles.map(item => item.id), [...MODEL_ROLE_IDS, 'custom-review']);
    const web = binding(initial, 'web').allowedModels[0];
    assert.ok(initial.models.some(m => m.roleOnly && `${m.provider}/${m.id}` === web));
    assert.equal(binding(await request(role('web', 'project', web)), 'web').project, web);
    await request(role('web', 'project', null));
    assert.equal(binding(initial, 'image').kindOnly, true);
    assert.deepEqual(binding(initial, 'image').allowedModels, []);
    await assert.rejects(request(role('image', 'global', first)), /可用模型/);
    for (const id of ['hidden-review', 'unknown-role']) await assert.rejects(request(role(id, 'project', first)), /设置请求无效/);
    for (const id of ['plan', 'custom-review']) {
      assert.equal(binding(await request(role(id, 'project', first)), id).resolved, first);
      await request(role(id, 'project', null));
    }
    assert.equal(binding(initial, 'smol').source, 'default');
    assert.equal(agent(initial, 'task').source, 'bundled');
    await assert.rejects(request(create('project', '../escape', '坏输入')), /子代理标识/);
    await assert.rejects(request(create('project', 'main', '单段名称')), /子代理标识/);
    await assert.rejects(request(create('user', 'one-two-three-four-five-six-seven', '超出段数')), /子代理标识/);
    await assert.rejects(request(create('project', 'empty-agent', ' ')), /系统提示词/);
    await assert.rejects(request(create('user', 'old-agent', '改写已有同名标识')), /已有同名/);
    const created = agent(await request(create('user', globalOnly, '全局独有')), globalOnly);
    assert.equal(created.systemPrompt, '全局独有');
    assert.equal(created.definition.path, join(agentDir, 'agents', `${globalOnly}.md`));
    await request(create('user', shared, '全局定义'));
    await request(create('project', projectOnly, '项目独有'));
    await request(create('project', shared, '项目定义'));
    for (const scope of ['project', 'user']) {
      await assert.rejects(request(create(scope, shared, '不可覆盖原定义')), /已有同名/);
    }
    const globalFile = join(agentDir, 'agents', `${shared}.md`);
    assert.match(await readFile(globalFile, 'utf8'), /全局定义/);
    const shadow = await request(create('user', projectOnly, '被项目遮蔽'));
    assert.match(shadow.notice, /项目同名/);
    assert.equal(agent(shadow, projectOnly).source, 'project');
    await request(role('smol', 'global', first));
    await request(role('smol', 'project', second));
    await request(role('advisor', 'global', second));
    await assert.rejects(request(role('smol', 'global', `${first}:high`)), /可用模型/);
    await assert.rejects(request(override(shared, 'model', 'not-a-registered-model')), /没有可用模型/);
    await assert.rejects(request(override(shared, 'model', `${second}:bad-effort`)), /没有可用模型/);
    await assert.rejects(request(override(shared, 'model', `${first}:high`)), /不支持/);
    await assert.rejects(request(toggle('missing-agent', true)), /未找到/);
    const direct = await request(override(shared, 'model', `${second}:high`));
    assert.equal(agent(direct, shared).resolved, `${second}:high`);
    const dependsOnRole = await request(override(shared, 'model', '@smol'));
    assert.equal(agent(dependsOnRole, shared).resolved, second);
    const rebound = await request(role('smol', 'project', first));
    assert.equal(binding(rebound, 'smol').project, first);
    assert.equal(agent(rebound, shared).resolved, first);
    await request(role('smol', 'project', second));
    const nativePattern = await request(override(shared, 'model', `unmatched-fixture, @smol:high`));
    assert.equal(agent(nativePattern, shared).resolved, `${second}:high`);
    await request(override(shared, 'model', '@smol:high'));
    await request(override(shared, 'prewalk', 'on'));
    await request(override(shared, 'prewalk', first));
    await request(override(shared, 'advisor', 'off'));
    await request(override(shared, 'advisor', 'on'));
    await request(toggle(shared, true));
    await expectPersisted();
    const masked = await request(override('task', 'advisor', 'on'));
    assert.equal(agent(masked, 'task').advisorOverride, 'off');
    assert.equal(agent(masked, 'task').globalOverrides.advisor, 'on');
    assert.match(masked.notice, /全局设置已保存/);
    // 从另一个 SDK 实例写入项目设置；原生刷新应在不重启时看到。
    const { Settings } = await import('@oh-my-pi/pi-coding-agent');
    const external = await Settings.loadIsolated({ cwd, agentDir });
    external.setProjectModelRole('slow', first);
    external.setModelRole('default', second);
    await external.flush();
    assert.equal(binding(await request(read), 'slow').project, first);
    await request(role('slow', 'project', null));
    // 不加载配置指定的扩展；初始目录里仅有三种原生来源。
    assert.equal((await request(read)).agents.some(item => item.name === 'outside-plugin'), false);
  } else if (phase === 'clear') {
    const loaded = await expectPersisted();
    assert.equal(agent(loaded, 'task').advisorOverride, 'off');
    assert.equal(binding(loaded, 'slow').source, 'default');
    const fallback = await request(role('smol', 'project', null));
    assert.equal(binding(fallback, 'smol').source, 'global');
    assert.equal(binding(fallback, 'smol').resolved, first);
    const inherited = await request(role('smol', 'global', null));
    const { allowedModels, ...smol } = binding(inherited, 'smol');
    assert.deepEqual(allowedModels.toSorted(), [first, second].sort());
    assert.deepEqual(smol, { id: 'smol', source: 'default', global: undefined, project: undefined, resolved: second });
    await request(role('advisor', 'global', null));
    await request(override(shared, 'model', null));
    await request(override(shared, 'prewalk', 'off'));
    await request(override(shared, 'prewalk', null));
    await request(override(shared, 'advisor', null));
    await request(toggle(shared, false));
  } else if (phase === 'restart') {
    const result = await request(read);
    assert.equal(agent(result, shared).disabled, false);
    for (const key of ['overrideModel', 'prewalkOverride', 'advisorOverride', 'prewalk', 'advisor']) {
      assert.equal(agent(result, shared)[key], undefined);
    }
    assert.equal(agent(result, 'task').advisorOverride, 'off');
    for (const id of ['smol', 'advisor']) assert.equal(binding(result, id).source, 'default');
    assert.equal(agent(result, globalOnly).source, 'user');
    assert.equal(agent(result, projectOnly).source, 'project');
    assert.equal(binding(result, 'smol').resolved, second);
  } else if (phase === 'definitions') {
    const initial = await request(read);
    const builtin = agent(initial, 'task');
    assert.equal(builtin.definition, undefined);
    await assert.rejects(request({ ...remove(builtin), scope: 'project', revision: '未授权' }),
      /可修改|不能编辑或删除|已变化/);
    const original = agent(initial, legacy);
    assert.equal(original.definition.path, join(agentDir, 'agents', 'legacy-name.md'));
    // 仅打开编辑或删除确认不写文件；无效编辑也不能改变原文件。
    const before = await readFile(original.filePath, 'utf8');
    assert.equal(agent(await request(read), legacy).definition.revision, original.definition.revision);
    await assert.rejects(request(edit(original, '新用途', ' ')), /系统提示词/);
    assert.equal(await readFile(original.filePath, 'utf8'), before);
    const changed = await request(edit(original, '全局新用途\n第二行', '全局新提示'));
    assert.equal(agent(changed, legacy).description, '全局新用途\n第二行');
    assert.equal(agent(changed, legacy).systemPrompt, '全局新提示');
    assert.match(await readFile(original.filePath, 'utf8'), /tools: \[Read\] # 工具声明\nextra: \{ key: 42 \} # 未声明字段/);
    await assert.rejects(request(remove(original)), /已变化/);
    const changing = agent(changed, projectOnly);
    await appendFile(changing.filePath, '\n外部编辑\n');
    await assert.rejects(request(edit(changing, '不可覆盖外部修改', '不应落盘')), /已变化/);
    assert.match(await readFile(changing.filePath, 'utf8'), /外部编辑/);
    await request(toggle(shared, true));
    const withOverride = await request(override(shared, 'model', first));
    const local = agent(withOverride, shared);
    assert.equal(local.definition.fallback, 'user');
    await assert.rejects(request({ ...remove(local), scope: 'user' }), /已变化/);
    const afterDelete = await request(remove(local));
    assert.equal(agent(afterDelete, shared).source, 'user');
    assert.equal(agent(afterDelete, shared).systemPrompt, '全局定义');
    assert.equal(agent(afterDelete, shared).disabled, true);
    assert.equal(agent(afterDelete, shared).overrideModel, first);
    await assert.rejects(readFile(local.filePath, 'utf8'), { code: 'ENOENT' });
    await Bun.write(join(cwd, '.omp', 'agents', 'local-builtin.md'),
      '---\nname: task\ndescription: 暂时遮蔽内置定义\n---\n\n本地任务\n');
    const localBuiltin = agent(await request(read), 'task');
    assert.equal(localBuiltin.definition.fallback, 'bundled');
    assert.equal(agent(await request(remove(localBuiltin)), 'task').source, 'bundled');
    const created = await request(create('project', removable, '临时定义'));
    assert.equal(agent(created, removable).definition.fallback, undefined);
    const gone = await request(remove(agent(created, removable)));
    assert.equal(gone.agents.some(item => item.name === removable), false);
  } else if (phase === 'definitions-restart' || phase === 'other-after') {
    const result = await request(read);
    assert.equal(agent(result, legacy).description, '全局新用途\n第二行');
    assert.equal(agent(result, legacy).systemPrompt, '全局新提示');
    const remaining = agent(result, shared);
    assert.equal(remaining.source, 'user');
    assert.equal(remaining.systemPrompt, '全局定义');
    assert.equal(remaining.disabled, true);
    assert.equal(remaining.overrideModel, first);
    assert.equal(agent(result, 'task').source, 'bundled');
    assert.equal(result.agents.some(item => item.name === removable), false);
    const projectAgent = agent(result, projectOnly);
    assert.equal(projectAgent.source, phase === 'definitions-restart' ? 'project' : 'user');
    assert.equal(projectAgent.systemPrompt.includes('外部编辑'), phase === 'definitions-restart');
  }
  console.log(`子代理设置 ${phase}：通过`);
}

async function verify() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'omp-subagent-')));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(systemroot|windir|comspec|pathext|systemdrive|processor_architecture|number_of_processors)$/i.test(key)));
    for (const [key, value] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'local',
      LOCALAPPDATA: 'local', XDG_CONFIG_HOME: 'config', XDG_DATA_HOME: 'data', XDG_CACHE_HOME: 'cache',
      XDG_STATE_HOME: 'state', XDG_RUNTIME_DIR: 'runtime', PI_CODING_AGENT_DIR: 'agent',
      TEMP: 'temp', TMP: 'temp', TMPDIR: 'temp' })) {
      env[key] = join(root, value);
      await mkdir(env[key], { recursive: true });
    }
    env.PATH = [dirname(process.execPath), ...(process.platform === 'win32'
      ? [env.SystemRoot && join(env.SystemRoot, 'System32')] : ['/usr/bin', '/bin'])].filter(Boolean)
      .join(process.platform === 'win32' ? ';' : ':');
    const cwd = join(root, 'project');
    const other = join(root, 'other-project');
    const linked = join(root, 'linked-project');
    const outside = join(root, 'outside');
    const childProject = join(cwd, 'child');
    const nearer = join(cwd, 'nearer');
    const model = (id, reasoning) => ({ id, reasoning, input: ['text'], contextWindow: 64_000, maxTokens: 2048,
      ...(reasoning && { thinking: { mode: 'effort', efforts: ['low', 'high'], defaultLevel: 'low' } }) });
    const agentDir = env.PI_CODING_AGENT_DIR;
    const plugin = join(root, 'plugin');
    await Promise.all([join(cwd, '.omp'), other, linked, outside, childProject, nearer]
      .map(path => mkdir(path, { recursive: true })));
    await symlink(outside, join(linked, '.omp'), process.platform === 'win32' ? 'junction' : 'dir');
    // 只预置隔离样例；评审写入由设置入口执行。
    await Promise.all([
      Bun.write(join(agentDir, 'models.yml'), Bun.YAML.stringify({ providers: { [provider]: {
        api: 'openai-completions', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'fixture-private-key',
        models: [model('fast-fixture', false), model('reason-fixture', true)],
      } } })),
      Bun.write(join(agentDir, 'agents', 'legacy-name.md'),
        '---\nname: old-agent\ndescription: >-\n  存量定义\n  跨行描述\ntools: [Read] # 工具声明\nextra: { key: 42 } # 未声明字段\n---\n\n旧提示\n'),
      Bun.write(join(nearer, '.omp', 'agents', 'nearer-file.md'),
        '---\nname: shared-agent\ndescription: 更近的定义\n---\n\n更近的项目提示\n'),
      Bun.write(join(outside, 'agents', 'outside-agent.md'),
        '---\nname: outside-agent\ndescription: 链接外部定义\n---\n\n不可修改\n'),
      Bun.write(join(cwd, '.omp', 'config.yml'), Bun.YAML.stringify({ extensions: [plugin],
        modelTags: { 'custom-review': { name: '复核' }, 'hidden-review': { hidden: true } }, task: { agentAdvisor: { task: 'off' } } })),
      Bun.write(join(plugin, 'agents', 'outside-plugin.md'), '---\nname: outside-plugin\ndescription: 不读取插件\n---\n\n插件提示\n'),
      Bun.write(join(outside, 'config.yml'), '# 不可修改\n'),
    ]);
    const draftOnly = process.argv.includes('--draft-only');
    for (const [phase, workDir] of draftOnly || process.argv.includes('--cold-only') ? [] : [
      ['linked', linked], ['write', cwd], ['other-project', other], ['inherited', childProject], ['nearer', nearer],
      ['clear', cwd], ['restart', cwd], ['definitions', cwd], ['definitions-restart', cwd], ['other-after', other],
    ]) {
      const run = Bun.spawn([process.execPath, '--no-env-file', import.meta.path, phase, root],
        { env, cwd: workDir, stdout: 'inherit', stderr: 'inherit', timeout: 45_000, windowsHide: true });
      assert.equal(await run.exited, 0, `隔离进程 ${phase} 失败`);
    }
    await verifyColdSettings(cwd, env, childProject, linked, draftOnly);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[2] && !['--cold-only', '--draft-only'].includes(process.argv[2])) await child(process.argv[2], process.argv[3]);
else await verify();
