/** 通过正式单请求 Worker 验证跨进程版本、原生层回读和意外访问拦截。 */
import assert from 'node:assert/strict';
import { appendFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const read = { type: 'read' };
const entry = fileURLToPath(new URL('../../main.ts', import.meta.url));

/** 复用现有隔离夹具，不创建个人目录或调用任何在线模型。 */
export async function verifyColdSettings(cwd, env, nested, linked, draftOnly = false) {
  const agentDir = env.PI_CODING_AGENT_DIR;
  const decoyDir = join(env.HOME, 'different-profile');
  const decoyFile = join(decoyDir, 'agents', 'decoy-agent.md');
  const decoyText = '---\nname: decoy-agent\ndescription: 不属于宿主选择的配置\n---\n\n不得读取。\n';
  await Bun.write(decoyFile, decoyText);
  const workerEnv = { ...env, PI_CODING_AGENT_DIR: decoyDir };
  async function call(change, project = cwd, raw) {
    const input = raw ?? JSON.stringify(change);
    const child = Bun.spawn([process.execPath, '--no-env-file', entry, '--agent-settings', agentDir], {
      cwd: project, env: workerEnv, stdin: new Blob([input]), stdout: 'pipe', stderr: 'pipe', timeout: 20_000, windowsHide: true,
    });
    const [status, output, errors] = await Promise.all([child.exited, child.stdout.text(), child.stderr.text()]);
    assert.equal(status, 0, errors);
    return JSON.parse(output);
  }
  async function apply(change) {
    const reply = await call(change);
    assert.equal(reply.ok, true, reply.error);
    return reply.result;
  }
  const name = 'cold-probe';
  const find = snapshot => snapshot.agents.find(item => item.name === name);
  const marker = join(env.HOME, 'command-ran');
  const command = `!echo private > "${marker.replaceAll('\\', '/')}"`;
  const model = 'cold-local/online-not-needed';
  const config = join(agentDir, 'models.yml');
  const yaml = Bun.YAML.parse(await readFile(config, 'utf8'));
  yaml.providers['cold-local'] = { api: 'openai-completions', baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: command,
    models: [{ id: 'online-not-needed', input: ['text'], contextWindow: 65536, maxTokens: 2048 }] };
  const requests = [];
  const sampleDraft = { identifier: 'wire-audit-agent', whenToUse: 'Use this agent when checking titles.', systemPrompt: 'Read headings.' };
  const endpoint = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    const body = await request.text();
    requests.push({ method: request.method, path: new URL(request.url).pathname, body,
      commandHeader: request.headers.get('X-Unsafe-Command') });
    // 回环端点为 SDK 请求提供确定的协议帧，不参与真实模型验收。
    const finish = body.includes('draft-output-limit') ? 'length' : body.includes('draft-refused') ? 'content_filter'
      : body.includes('draft-normal') ? 'stop' : undefined;
    if (finish) {
      const frame = (delta, finishReason) => `data: ${JSON.stringify({ id: 'draft-audit-reply', model: 'draft-fixture',
        object: 'chat.completion.chunk', created: 1, choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
      const delta = finish === 'content_filter' ? { refusal: 'fixture-provider-detail' } : { content: JSON.stringify(sampleDraft) };
      return new Response(frame({ role: 'assistant' }, null) + frame(delta, null) + frame({}, finish) + 'data: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return Response.json({ error: { message: 'fixture-provider-detail' } }, {
      status: body.includes('draft-rate-limited') ? 429 : body.includes('draft-redirect') ? 307 : 400,
      headers: { 'Retry-After': '0', ...(body.includes('draft-redirect') && { Location: '/v1/chat/completions?unexpected-retry' }) },
    });
  } });
  try {
    yaml.providers['draft-audit'] = { api: 'openai-completions', baseUrl: new URL('v1', endpoint.url).href,
      apiKey: 'audit-private-key', headers: { 'X-Unsafe-Command': command },
      models: [{ id: 'draft-fixture', input: ['text'], contextWindow: 65536, maxTokens: 2048,
        reasoning: true, thinking: { mode: 'effort', efforts: ['low'], unverified: true } }] };
    await Bun.write(config, Bun.YAML.stringify(yaml));
    await Bun.write(join(cwd, 'AGENTS.md'), 'project-context-must-not-leave');
    const savedConfig = join(agentDir, 'config.yml');
    const values = (await Bun.file(savedConfig).exists()) ? Bun.YAML.parse(await readFile(savedConfig, 'utf8')) : {};
    values.modelRoles ??= {};
    values.modelRoles.default = 'draft-audit/draft-fixture';
    await Bun.write(savedConfig, Bun.YAML.stringify(values));
    assert.ok((await apply(read)).models.some(model => model.provider === 'draft-audit'));
    assert.equal(requests.length, 0);
    const description = 'draft-responsibility-from-explicit-request';
    const failure = await call({ type: 'generate', description });
    assert.match(failure.error, /未能生成草稿/);
    assert.equal(failure.error.includes('fixture-provider-detail'), false);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].path, '/v1/chat/completions');
    assert.equal(requests[0].commandHeader, null);
    assert.equal(await Bun.file(marker).exists(), false);
    const payload = JSON.parse(requests[0].body);
    assert.equal(payload.model, 'draft-fixture');
    assert.equal(payload.tools?.length ?? 0, 0);
    assert.equal(payload.reasoning_effort, undefined);
    assert.equal(payload.thinking, undefined);
    assert.deepEqual(payload.messages.map(message => message.role), ['system', 'user']);
    assert.match(JSON.stringify(payload.messages[0]), /systemPrompt/);
    assert.match(JSON.stringify(payload.messages[1]), new RegExp(description));
    for (const forbidden of ['project-context-must-not-leave', '旧提示', 'report_issue', 'audit-private-key']) {
      assert.equal(JSON.stringify(payload.messages).includes(forbidden), false);
    }
    assert.equal(await Bun.file(join(agentDir, 'sessions')).exists(), false);
    assert.equal((await readdir(env.TMP)).some(name => name.startsWith('omp-agent-draft-')), false);
    const limitStart = requests.length;
    const limited = await call({ type: 'generate', description: 'draft-rate-limited' });
    assert.match(limited.error, /未能生成草稿/);
    assert.equal(requests.length - limitStart, 1, '单次点击遇到 429 不得重新向供应商发送请求');
    for (const [description, error] of [
      ['draft-normal', undefined],
      ['draft-output-limit', /达到输出上限/],
      ['draft-refused', /未能生成草稿|草稿格式不符合要求/],
      ['draft-redirect', /未能生成草稿/],
    ]) {
      const start = requests.length;
      const generated = await call({ type: 'generate', description });
      assert.equal(requests.length - start, 1, `${description} 只能发出一次请求`);
      const sent = JSON.parse(requests[start].body);
      assert.equal(sent.tools?.length ?? 0, 0);
      assert.deepEqual(sent.messages.map(message => message.role), ['system', 'user']);
      if (error) assert.match(generated.error, error);
      else {
        assert.equal(generated.ok, true, generated.error);
        assert.deepEqual(generated.result, { draft: sampleDraft });
      }
    }
    assert.equal(await Bun.file(join(agentDir, 'sessions')).exists(), false);
  } finally {
    endpoint.stop(true);
  }
  if (draftOnly) {
    console.log('子代理草稿单请求：通过');
    return;
  }
  const racedName = 'cold-create-race';
  const raced = ['首次正文', '并发正文'].map(systemPrompt => ({ type: 'create', scope: 'project',
    identifier: racedName, whenToUse: '验证并发新建的排他性。', systemPrompt }));
  const results = await Promise.all(raced.map(change => call(change)));
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.match(results.find(result => !result.ok).error, /已有同名/);
  const winner = raced[results.findIndex(result => result.ok)].systemPrompt;
  assert.match(await readFile(join(cwd, '.omp', 'agents', `${racedName}.md`), 'utf8'), new RegExp(winner));

  const initial = await apply(read);
  assert.equal(await Bun.file(marker).exists(), false);
  assert.equal(initial.models.some(({ provider, id }) => `${provider}/${id}` === model), true);
  assert.equal(JSON.stringify(initial).includes('command-ran'), false);
  assert.equal(initial.projectAgentsPath, join(cwd, '.omp', 'agents'));
  assert.equal(initial.userAgentsPath, join(agentDir, 'agents'));
  assert.equal(initial.agents.some(agent => agent.name === 'decoy-agent'), false);
  const created = await apply({ type: 'create', scope: 'project', identifier: name, whenToUse: '验证冷读。',
    systemPrompt: '最初定义。', cwd: linked, agentDir: linked });
  assert.equal(find(created)?.systemPrompt, '最初定义。');
  const { path, revision } = find(await apply(read)).definition;
  const operation = { type: 'edit', name, scope: 'project', revision, whenToUse: '验证版本。', systemPrompt: '已编辑定义。' };
  const changed = find(await apply(operation));
  assert.equal(changed.systemPrompt, '已编辑定义。');
  assert.notEqual(changed.definition.revision, revision);
  assert.match((await call(operation)).error, /已变化/);
  await appendFile(path, '\n外部编辑\n');
  assert.match((await call({ type: 'delete', name, scope: 'project', revision: changed.definition.revision })).error, /已变化/);
  assert.match(await readFile(path, 'utf8'), /外部编辑/);
  const fresh = find(await apply(read));
  assert.equal(find(await apply({ type: 'delete', name, scope: 'project', revision: fresh.definition.revision })), undefined);
  const inheritedTarget = results.find(result => result.ok).result.agents.find(agent => agent.name === racedName);
  const rejectedEdit = { type: 'edit', name: racedName, scope: 'project', revision: inheritedTarget.definition.revision,
    whenToUse: '不能修改祖先定义。', systemPrompt: '不能落盘。' };
  const linkedChild = join(linked, 'nested-linked');
  await mkdir(linkedChild);
  const [ancestor, deniedEdit, deniedDelete, junction, inheritedJunction, extra] = await Promise.all([
    call(read, nested), call(rejectedEdit, nested),
    call({ type: 'delete', name: racedName, scope: 'project', revision: inheritedTarget.definition.revision }, nested),
    call(read, linked), call(read, linkedChild), call(undefined, cwd, '{}\n{}'),
  ]);
  assert.equal(ancestor.ok, true, ancestor.error);
  const inherited = ancestor.result.agents.find(agent => agent.name === racedName);
  assert.equal(inherited.filePath, inheritedTarget.filePath);
  assert.equal(inherited.inherited, true);
  assert.equal(inherited.definition, undefined);
  assert.equal(ancestor.result.projectAgentsPath, join(nested, '.omp', 'agents'));
  assert.match(deniedEdit.error, /不能编辑或删除/);
  assert.match(deniedDelete.error, /不能编辑或删除/);
  assert.match(await readFile(inherited.filePath, 'utf8'), new RegExp(winner));
  assert.match(junction.error, /配置链接/);
  assert.match(inheritedJunction.error, /配置链接/);
  const shadow = await call({ type: 'create', scope: 'project', identifier: racedName, whenToUse: '仅写入已选择子目录。',
    systemPrompt: '本地同名定义。' }, nested);
  assert.equal(shadow.ok, true, shadow.error);
  const local = shadow.result.agents.find(agent => agent.name === racedName);
  assert.equal(local.definition.path, join(nested, '.omp', 'agents', `${racedName}.md`));
  assert.equal(local.inherited, undefined);
  assert.equal(local.systemPrompt, '本地同名定义。');
  assert.match(await readFile(inherited.filePath, 'utf8'), new RegExp(winner));
  assert.match(extra.error, /请求无效/);
  const [oversized, invalidProperty, emptyDraft] = await Promise.all([
    call(undefined, cwd, ' '.repeat(257 * 1024)),
    call({ type: 'override', name: 'task', property: 'constructor', value: model }),
    call({ type: 'generate', description: ' ' }),
  ]);
  assert.match(oversized.error, /超过 256 KB/);
  assert.match(invalidProperty.error, /请求无效/);
  assert.match(emptyDraft.error, /请先描述/);
  assert.equal(await Bun.file(marker).exists(), false);
  // 正式模型草稿禁止向日常目录创建会话或定义；无效输入也不能产生文件。
  assert.equal(await Bun.file(join(agentDir, 'sessions')).exists(), false);
  assert.deepEqual(await readdir(decoyDir), ['agents']);
  assert.equal(await readFile(decoyFile, 'utf8'), decoyText);
  console.log('子代理设置正式冷进程：通过');
}
