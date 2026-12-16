/** 以真实 TypeScript 语言服务、两个同名路径和两个独立配置的会话验证工具与历史。 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cached, fixture, isolated } from './permissions-runtime.mjs';

const tools = ['ast_grep', 'ast_edit', 'glob', 'grep', 'lsp'];
const paths = ['one/value.ts', 'nested/two/value.ts'];
const config = enabled => ['astGrep', 'astEdit', 'glob', 'grep', 'lsp'].map(name => `${name}:\n  enabled: ${enabled}`).join('\n');
const marker = `PROBE_${crypto.randomUUID().replaceAll('-', '')}`;
const contents = [`export const lookup = () => '${marker}';\nconsole.log(lookup());\n`,
  'export const restrictedSymbol = 37;\nconsole.log(restrictedSymbol);\n'];
const app = "import { lookup } from './one/value';\nconst result = lookup();\n";
const unlisted = 'nested/two/unlisted.ts';
const unlistedContent = 'console.log(58);\n';

await isolated(import.meta.path, 'code-tools', async (root, worker) => {
  process.env.PATH += ';C:\\Program Files\\nodejs';
  const disabled = await fixture(root, worker, () => config(false), async ({ host, model, start, finish }) => {
    const caps = await host.getSessionCapabilities('A');
    const request = start('A', '禁用结构工具，仅列目录', { tool: 'read', args: { path: '.' } });
    await finish(request, 0);
    const names = model.calls[0].tools.map(t => t.function.name);
    for (const tool of tools) {
      assert.equal(names.includes(tool), false, `已关闭却声明了 ${tool}`);
      assert.equal(caps.denials.find(item => item.name === tool)?.reason, 'user_disabled', tool);
    }
    return tools;
  });
  // 原生语言服务在会话创建时决定项目根，不等第一次工具调用才扫描。
  {
    const a = join(root, 'project-a');
    await Promise.all(['one', 'nested/two'].map(dir => mkdir(join(a, dir), { recursive: true })));
    for (const [index, file] of paths.entries()) await writeFile(join(a, file), contents[index]);
    await writeFile(join(a, unlisted), unlistedContent);
    await writeFile(join(a, 'app.ts'), app);
    await writeFile(join(a, 'tsconfig.json'), '{"compilerOptions":{"module":"CommonJS","target":"ES2020"}}');
    await writeFile(join(a, 'package.json'), '{"name":"sample","private":true}');
  }
  return fixture(root, worker, a => `${config(true)}\ntools:\n  restrictedFolders:\n    - ${JSON.stringify(join(a, 'nested/two'))}`,
  async ({ a, host, model, start, finish, approval, answer, agent }) => {
    const original = await readFile(join(agent, 'config.yml'), 'utf8');
    const state = await host.initSession('A', { provider: 'localtest', modelId: 'offline-chat', ephemeral: false });
    const inspect = async changed => {
      for (const [index, file] of paths.entries()) assert.equal(await readFile(join(a, file), 'utf8'),
        changed ? contents[index].replace('console.log(', 'console.info(') : contents[index]);
      assert.equal(await readFile(join(a, 'app.ts'), 'utf8'), app);
      assert.equal(await readFile(join(a, unlisted), 'utf8'), unlistedContent);
    };
    const facts = [];
    const run = async (tool, args, choice, expectError = false, mode = 'yolo', subjects = []) => {
      const step = start('A', `验证工具 ${tool} 第 ${facts.length + 1} 步`, { tool, args }, mode);
      if (choice) {
        const request = await approval(step);
        assert.equal(request.request.meta.toolName, tool);
        assert.deepEqual(request.request.meta.scopes, ['once', 'deny']);
        for (const subject of subjects) assert.ok(request.request.message?.includes(subject), subject);
        await inspect(false);
        assert.equal(answer(request, choice), true);
      }
      const { text, result } = await finish(step, choice ? 1 : 0);
      const declared = model.calls[step.initialModel].tools.map(t => t.function);
      assert.ok(declared.some(t => t.name === tool), `${tool} 不在声明中`);
      assert.equal(result?.toolName, tool, text.slice(0, 260));
      assert.equal(result.isError, expectError, text.slice(0, 260));
      const cold = (await host.readColdTranscript(state.sessionFile)).filter(row => row.recording).at(-1).recording;
      const actual = cold.activities.flatMap(a => a.event ? [a.event] : []);
      assert.deepEqual(actual.map(e => e.type), ['tool_start', 'tool_end']);
      assert.equal(actual[0].toolCallId, result.toolCallId);
      assert.deepEqual(actual[1], result);
      facts.push({ tool, mode, choice, failed: result.isError, denied: !!result.payload?.denied, cold: true });
      const value = JSON.parse(text);
      const content = typeof value === 'string' ? value : value.map(item => item.text).join('\n');
      // SDK 把同目录的多个文件折叠为一个目录标题；后续的每一行文件标题都继承该目录。
      let directory = '';
      const textWithPaths = content.replaceAll('\\', '/').replace(/^# (.*\/)\n(?:## )?|^## /gm, (_, folder) => {
        if (folder) directory = folder;
        return directory;
      });
      return { text: textWithPaths.trim(), result, declared };
    };
    const listed = await run('read', { path: '.' });
    assert.match(listed.text, /nested/);
    assert.match(listed.text, /one/);
    const matched = await run('glob', { path: '**/value.ts' }, 'once');
    const matches = matched.text.split('\n');
    assert.deepEqual(matches.sort(), [...paths].sort());
    assert.ok(!matched.text.includes(marker));
    const hit = await run('grep', { pattern: marker, path: '.' }, 'once');
    assert.ok(hit.text.includes(marker) && hit.text.includes(paths[0]) && !hit.text.includes(paths[1]), hit.text);
    const search = await run('ast_grep', { pat: 'console.log($X)', path: '.' }, 'once');
    for (const file of paths) assert.ok(search.text.includes(file), search.text);
    const symbol = { file: 'app.ts', line: 2, symbol: 'lookup' };
    const definition = await run('lsp', { ...symbol, action: 'definition' });
    assert.match(definition.text, /one\/value\.ts:1/);
    const restrictedDefinition = { action: 'definition', file: paths[1], line: 2, symbol: 'restrictedSymbol' };
    const allowedRead = await run('lsp', restrictedDefinition, 'once', false, 'yolo', [paths[1]]);
    assert.match(allowedRead.text, /nested\/two\/value\.ts:1/);
    const refusedRead = await run('lsp', restrictedDefinition, 'deny', true, 'yolo', [paths[1]]);
    assert.equal(refusedRead.result.payload.denied, true);
    const diagnosticList = `${paths[0]};${paths[1]}`;
    const refusedBatch = await run('lsp', { action: 'diagnostics', file: diagnosticList },
      'deny', true, 'yolo', paths);
    assert.equal(refusedBatch.result.payload.denied, true);
    const diagnosticGlob = 'nested/**/*.ts';
    const refusedGlob = await run('lsp', { action: 'diagnostics', file: diagnosticGlob },
      'deny', true, 'yolo', [diagnosticGlob]);
    assert.equal(refusedGlob.result.payload.denied, true);
    const denied = await run('lsp', { ...symbol, action: 'rename', new_name: 'removed', apply: true }, undefined, true);
    assert.match(denied.text, /read.only|disabled/i);
    await inspect(false);
    const operation = { paths, ops: [{ pat: 'console.log($X)', out: 'console.info($X)' }] };
    const invalid = await run('ast_edit', { ...operation, paths: ['**/value.ts'] }, undefined, true);
    assert.match(invalid.text, /具体文件/);
    const previewOnly = await run('ast_edit', { ...operation, preview: true }, undefined, true);
    assert.match(previewOnly.text, /仅预览/);
    await inspect(false);
    const cachedRefusal = await run('ast_edit', operation, 'deny', true, cached, paths);
    assert.equal(cachedRefusal.result.payload.denied, true);
    const refusal = await run('ast_edit', operation, 'deny', true, 'yolo', paths);
    assert.equal(refusal.result.payload.denied, true);
    await inspect(false);
    const changed = await run('ast_edit', operation, 'once', false, 'yolo', paths);
    const declaration = changed.declared.find(tool => tool.name === 'ast_edit');
    assert.match(declaration.description, /immediately writes.*No resolve step or preview-only mode/);
    assert.doesNotMatch(declaration.description, /STAGED|\*\*\/\*/);
    assert.ok(!changed.declared.some(tool => ['resolve', 'reject'].includes(tool.name)));
    assert.ok(declaration.parameters.properties.paths && declaration.parameters.properties.ops);
    assert.ok(!('preview' in declaration.parameters.properties));
    await inspect(true);
    for (const path of paths) {
      assert.ok(changed.text.includes(path), changed.text);
      assert.ok(changed.result.payload.text.replaceAll('\\', '/').includes(path), '回看缺少实际改动文件');
    }
    assert.equal(await readFile(join(agent, 'config.yml'), 'utf8'), original);
    return { disabled, enabled: tools, facts, readOnly: true, definition: 'one/value.ts:1', paths };
  });
}, 'unit-e');
