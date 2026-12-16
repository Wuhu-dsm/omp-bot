/** 固定脚本隔离供应商选择；工具、内核、审批、Blob 和冷读使用真实编译 Worker。 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cached, fixture, isolated } from './permissions-runtime.mjs';
import { kernelMedia } from './kernel-media.mjs';

const python = process.env.OMP_S15_PYTHON;
assert.ok(python && await Bun.file(python).exists(), 'OMP_S15_PYTHON 必须指定已安装的 Python 解释器');
const evalCall = (language, code, extra) => ({ tool: 'eval', args: { language, code, timeout: 12, ...extra } });
const languages = call => {
  const declaration = call?.tools?.find(x => x.function.name === 'eval')?.function;
  const schema = declaration?.parameters?.properties?.language;
  return schema?.enum ?? (schema?.const ? [schema.const] : null);
};
const messageText = body => {
  const text = body?.messages?.findLast(message => message.role === 'tool')?.content;
  return typeof text === 'string' ? text : JSON.stringify(text ?? '');
};
const nameOf = event => event.event?.type === 'tool_update' && event.event.toolName === 'eval';

await isolated(fileURLToPath(import.meta.url), 'kernel-acceptance', (root, worker) => fixture(root, worker,
  () => '', async api => {
    const { a, agent, host, model, events, start, approval, answer, finish } = api;
    const init = async (tabId, cwd) => {
      host.registerTab({ tabId, cwd, deferStart: true });
      return host.initSession(tabId, { provider: 'localtest', modelId: 'offline-chat', ephemeral: false });
    };
    await Promise.all(['A', 'B'].map(tab => host.closeTab(tab)));
    const report = { cases: {}, allowed: {}, failed: [], provider: 'deterministic-loopback' };
    const check = async (name, run) => {
      try { report.cases[name] = await run() ?? true; }
      catch (e) {
        report.failed.push(name);
        const at = e.stack?.match(/kernel-[a-z]+\.mjs:(\d+:\d+)/)?.[1];
        report.cases[name] = { ok: false, kind: e.name, at,
          ...(e.expected === undefined ? {} : { expected: String(e.expected), actual: typeof e.actual === 'boolean' ? e.actual : undefined }) };
      }
    };
    const workspaceFile = `found-${crypto.randomUUID()}.kernelprobe`;
    const marker = `VALUE_${crypto.randomUUID()}`;
    const fixtureDir = 'guarded';
    await mkdir(join(a, fixtureDir));
    await writeFile(join(a, fixtureDir, workspaceFile), marker);
    const absent = path => assert.rejects(readFile(join(a, path)), { code: 'ENOENT' });
    const configure = async ({ py = true, js = true, kernelMode = 'session', interpreter = python, glob = true, approvals = {} } = {}) => {
      await writeFile(join(agent, 'config.yml'), JSON.stringify({ retry: { enabled: false }, launch: { enabled: false },
        rules: { enabled: false }, skills: { enabled: false }, eval: { py, js, autoProvision: false },
        python: { kernelMode, interpreter }, glob: { enabled: glob }, tools: { approval: approvals } }));
      const catalog = await Bun.file(join(agent, 'models.yml')).json();
      for (const entry of catalog.providers.localtest.models) entry.input = ['text', 'image'];
      await Bun.write(join(agent, 'models.yml'), JSON.stringify(catalog));
    };
    const invoke = async (tab, label, language, code, extra) => {
      const turn = start(tab, label, evalCall(language, code, extra));
      const { result } = await finish(turn, 0);
      const requests = model.calls.slice(turn.initialModel);
      assert.equal(requests.length, 2);
      return { result, requests, text: messageText(requests[1]) };
    };
    const verify = async (tab, label, language, code, expected, extra) => {
      const result = await invoke(tab, label, language, code, extra);
      assert.equal(result.result?.isError, false);
      assert.ok(result.text.includes(expected));
      return result;
    };
    await configure({ approvals: { eval: 'prompt', glob: 'prompt', write: 'prompt', bash: 'prompt' } });
    await init('nested', a);
    const caps = await host.getSessionCapabilities('nested');
    report.allowed = { bridge: caps.capabilities.filter(x => x.surface === 'eval_bridge').map(x => x.name),
      preludes: caps.capabilities.filter(x => x.surface === 'eval_prelude').map(x => x.name) };
    for (const lang of ['js', 'py']) {
      const js = lang === 'js';
      const glob = js ? `print(await tool.glob({path:'${fixtureDir}/*.kernelprobe'}))` : `print(await tool.glob(path='${fixtureDir}/*.kernelprobe'))`;
      await check(`${lang}-nested-glob-approval`, async () => {
        const turn = start('nested', `${lang} 嵌套 glob 批准`, evalCall(lang, glob), cached);
        const parent = await approval(turn);
        assert.equal(parent.request.meta.toolName, 'eval');
        assert.equal(answer(parent, 'once'), true);
        const child = () => events.slice(turn.initial).filter(e => e.kind === 'ui_request' && e.request.meta?.approval).at(1);
        const request = await until(events, turn, e => e.request?.meta?.toolName === 'glob');
        assert.equal(request, child());
        assert.notEqual(request.request.meta.toolCallId, parent.request.meta.toolCallId);
        assert.equal(request.request.meta.target.includes('guarded'), true);
        assert.equal(answer(request, 'once'), true);
        assert.equal(answer(request, 'once'), false);
        const r = await finish(turn, 2);
        assert.equal(r.result.toolCallId, parent.request.meta.toolCallId);
        assert.ok(r.text.includes(workspaceFile));
      });
      await check(`${lang}-nested-write-refusal`, async () => {
        const code = js ? `await tool.write({path:'${lang}-denied.txt',content:'${marker}'})` :
          `await tool.write(path='${lang}-denied.txt',content='${marker}')`;
        const turn = start('nested', `${lang} 嵌套写入拒绝`, evalCall(lang, code), cached);
        assert.equal(answer(await approval(turn), 'once'), true);
        const request = await until(events, turn, e => e.request?.meta?.toolName === 'write');
        assert.equal(request.request.meta.target, `${lang}-denied.txt`);
        assert.equal(answer(request, 'deny', 'KEEP_FIXTURE_UNCHANGED'), true);
        const r = await finish(turn, 2);
        assert.match(r.text, /denied by user/);
        assert.match(r.text, /KEEP_FIXTURE_UNCHANGED/);
        await absent(`${lang}-denied.txt`);
      });
    }
    await check('nested-stale-approval', async () => {
      const code = `await tool.write({path:'nested-stale.txt',content:'${marker}'})`;
      const first = start('nested', '中断未答复的嵌套审批', evalCall('js', code), cached, true);
      assert.equal(answer(await approval(first), 'once'), true);
      const expired = await until(events, first, e => e.request?.meta?.toolName === 'write');
      assert.equal(expired.request.meta.target, 'nested-stale.txt');
      assert.equal((await host.abortSession('nested')).aborted, true);
      assert.equal((await first.pending).completed, false);
      assert.equal(answer(expired, 'once'), false);
      assert.equal(model.calls.length - first.initialModel, 1);
      await absent('nested-stale.txt');
      const old = await host.getSessionState('nested');
      const fresh = await host.initSession('nested', { provider: 'localtest', modelId: 'offline-fast', ephemeral: false });
      assert.notEqual(fresh.sessionInstanceId, old.sessionInstanceId);
      const retry = start('nested', '重建后同一调用仍须独立批准', evalCall('js', code), cached);
      assert.equal(answer(await approval(retry), 'once'), true);
      const current = await until(events, retry, e => e.request?.meta?.toolName === 'write');
      assert.notEqual(current.request.meta.toolCallId, expired.request.meta.toolCallId);
      assert.equal(current.request.meta.target, 'nested-stale.txt');
      assert.equal(answer(expired, 'once'), false);
      await absent('nested-stale.txt');
      assert.equal(answer(current, 'once'), true);
      const complete = await finish(retry, 2);
      assert.equal(complete.result.isError, false);
      assert.equal(await readFile(join(a, 'nested-stale.txt'), 'utf8'), marker);
    });
    await host.closeTab('nested');
    await configure({ approvals: { read: 'deny', write: 'deny', bash: 'deny' } });
    const helpers = 'helpers';
    await init(helpers, a);
    for (const lang of ['js', 'py']) {
      await check(`${lang}-internal-helpers`, async () => {
        const js = lang === 'js';
        const filename = `${lang}-helper.txt`;
        const r = await verify(helpers, `${lang} 本地简写辅助与原生工具审批分离`, lang, js ?
          `await write('${filename}', '${marker}'); print(await read('${filename}')); print(await sh('printf HELPER_SHELL', {timeout:2}));` :
          `write('${filename}', '${marker}')\nprint(read('${filename}'))\nprint(sh('printf HELPER_SHELL',timeout=2))`, marker);
        assert.match(r.text, /HELPER_SHELL/);
        assert.equal(await readFile(join(a, filename), 'utf8'), marker);
        for (const [tool, args] of [['read', { path: filename }], ['write', { path: filename, content: 'NO' }], ['bash', { command: 'printf NO' }]]) {
          const direct = await finish(start(helpers, `${lang} 显式拒绝 ${tool}`, { tool, args }), 0);
          assert.equal(direct.result.isError, true);
          assert.match(direct.text, /blocked by user policy/);
        }
        assert.equal(await readFile(join(a, filename), 'utf8'), marker);
      });
    }
    await host.closeTab(helpers);
    await configure();
    const state = await init('kernels', a);
    for (const lang of ['js', 'py']) {
      const js = lang === 'js';
      const print = value => `print(${value})`;
      await check(`${lang}-session`, async () => {
        const initial = await verify('kernels', `${lang} 设置变量`, lang, `hold = 137; ${print('hold')}`, '137');
        assert.deepEqual(new Set(languages(initial.requests[0])), new Set(['js', 'py']));
        await verify('kernels', `${lang} 跨单元变更`, lang, `hold += 12; ${print('hold')}`, '149');
        for (const bad of [js ? 'let = ???' : 'def invalid(:', js ? 'throw new Error("KERNEL_ERR")' : 'raise RuntimeError("KERNEL_ERR")']) {
          const r = await invoke('kernels', `${lang} 错误验证`, lang, bad);
          assert.match(r.text, /SyntaxError|KERNEL_ERR|Unexpected|invalid syntax/);
          assert.equal(r.result.isError, true);
          assert.notEqual(r.result.payload.exitCode, 0);
        }
        await verify('kernels', `${lang} 失败后续用`, lang, print('hold'), '149');
        await verify('kernels', `${lang} 真实重置`, lang, js ? print('typeof hold') : print("'hold' in globals()"), js ? 'undefined' : 'False', { reset: true });
        await verify('kernels', `${lang} 重置后继续`, lang, 'hold = 257; print(hold)', '257');
      });
      await check(`${lang}-interrupt`, async () => {
        const signal = `INTERRUPT_${lang}_${crypto.randomUUID()}`;
        const code = js ? `print('${signal}'); await new Promise(r=>setTimeout(r,25000)); print('LATE_RESULT')` :
          `import asyncio\nprint('${signal}')\nawait asyncio.sleep(25)\nprint('LATE_RESULT')`;
        const turn = start('kernels', `${lang} 中断内核`, evalCall(lang, code, { timeout: 30 }), 'yolo', true);
        await until(events, turn, e => nameOf(e) && e.event.payload?.text?.includes(signal));
        assert.equal((await host.abortSession('kernels')).aborted, true);
        assert.equal((await turn.pending).completed, false);
        assert.equal(model.calls.length - turn.initialModel, 1);
        assert.equal(events.slice(turn.initial).some(e => e.event?.payload?.text?.includes('LATE_RESULT')), false);
        const recovery = await verify('kernels', `${lang} 中断后继续`, lang, js ? 'print(typeof hold, 901)' : "print('hold' in globals(), 901)", '901');
        return { continued: true, variableRetained: js ? recovery.text.includes('number') : recovery.text.includes('True') };
      });
      await check(`${lang}-bridge-and-preludes`, async () => {
        const code = js ? `print(await tool.glob({path:'${fixtureDir}/*.kernelprobe'}));
          for(const n of ['task','video_read','archive']) try{await tool[n]({})}catch(e){print(n,String(e))};
          print([typeof read,typeof write,typeof sh,typeof completion,typeof judge,typeof archive,typeof computer].join(','));` :
          `print(await tool.glob(path='${fixtureDir}/*.kernelprobe'))
for n in ['task','video_read','archive']:
 try: await getattr(tool,n)()
 except Exception as e: print(n,str(e))
print(','.join(str(callable(globals().get(n))) for n in ['read','write','sh','completion','judge','archive','computer']))`;
        const r = await verify('kernels', `${lang} 受限桥接目录`, lang, code, workspaceFile);
        assert.equal((r.text.match(/Unknown tool|not available|not enabled/gi) ?? []).length, 3);
        assert.ok(r.text.includes(js ? 'function,function,function,function,function,undefined,undefined' : 'True,True,True,True,True,False,False'));
      });
    }
    await check('kernel-state-isolation', async () => {
      await verify('kernels', 'JS 内核设置重名变量', 'js', 'sharedName=401; print(sharedName)', '401');
      await verify('kernels', 'Python 内核设置重名变量', 'py', 'sharedName=503; print(sharedName)', '503');
      await verify('kernels', 'JS 内核值仍独立', 'js', 'print(sharedName)', '401');
      await verify('kernels', 'Python 内核值仍独立', 'py', 'print(sharedName)', '503');
    });
    await kernelMedia({ ...api, check, invoke, state, report });
    await kernelModes({ check, configure, invoke, verify, init, a, host, model, languages, workspaceFile });
    assert.equal(model.queue.length, 0);
    report.passed = report.failed.length === 0;
    if (!report.passed) process.exitCode = 1;
    return report;
  }), 'unit-f');

/** 看到真正的输出或审批以后才继续，不用固定延时猜测内核启动。 */
async function until(events, turn, matches) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const event = events.slice(turn.initial).find(e => e.tabId === turn.tab && matches(e));
    if (event) return event;
    if (await Promise.race([turn.pending.then(() => true), Bun.sleep(25).then(() => false)])) break;
  }
  throw new Error('缺少预期的内核观察事件');
}

/** 新会话分别覆盖真实缺后端、单后端显式关闭、两后端关闭和 per-call 模式。 */
async function kernelModes({ check, configure, invoke, verify, init, a, host, model, languages, workspaceFile }) {
  await check('python-per-call', async () => {
    await configure({ kernelMode: 'per-call' });
    await init('percall', a);
    await verify('percall', '逐调用 Python 初始化', 'py', 'hold = 417; print(hold)', '417');
    await verify('percall', '逐调用 Python 不保留变量', 'py', "print('hold' in globals())", 'False');
    await verify('percall', '逐调用不改变 JS 内核模式', 'js', 'hold = 518; print(hold)', '518');
    await verify('percall', '逐调用设置下 JS 仍保留', 'js', 'print(hold)', '518');
    await host.sleepTab('percall');
  });
  for (const lang of ['js', 'py']) {
    const off = lang === 'js' ? 'py' : 'js';
    await check(`${lang}-only`, async () => {
      await configure({ [off]: false, glob: false });
      await init(lang, a);
      const r = await verify(lang, `${lang} 单后端`, lang, 'print(417)', '417');
      assert.deepEqual(languages(r.requests[0]), [lang]);
      const disabled = await invoke(lang, `${off} 拒绝未声明后端`, off, 'print(50000 + 2417)');
      assert.equal(disabled.result.isError, true);
      assert.ok(!disabled.text.includes('52417'));
      const r2 = await invoke(lang, `${lang} 关闭 glob 无法从桥访问`, lang,
        lang === 'js' ? 'await tool.glob({path:"*.kernelprobe"})' : 'await tool.glob(path="*.kernelprobe")');
      assert.match(r2.text, /Unknown tool|not available|not enabled/i);
      assert.ok(!r2.text.includes(workspaceFile));
      await host.sleepTab(lang);
    });
  }
  await check('python-missing-interpreter', async () => {
    await configure({ interpreter: join(a, 'missing-python.exe') });
    await init('missing', a);
    const first = await invoke('missing', '显式缺失解释器不影响 JS', 'js', 'print(3017)');
    assert.ok(first.text.includes('3017'));
    const unavailable = await invoke('missing', '执行缺少解释器的 Python', 'py', 'print(50000 + 2417)');
    assert.equal(unavailable.result.isError, true);
    assert.ok(!unavailable.text.includes('52417'));
    const after = await verify('missing', 'Python 探测后 JS 仍可执行', 'js', 'print(3027)', '3027');
    const evidence = { first: languages(first.requests[0]), after: languages(after.requests[0]),
      correctOnFirstRequest: !languages(first.requests[0])?.includes('py') };
    assert.equal(evidence.correctOnFirstRequest, true);
    assert.deepEqual(evidence.after, ['js']);
    return evidence;
  });
  await check('both-disabled', async () => {
    await configure({ py: false, js: false });
    await init('neither', a);
    const before = host.getActiveWorkerCount();
    const initial = model.calls.length;
    model.queue.push({ parts: ['没有内核'] });
    assert.equal((await host.sendPrompt('neither', { message: '读取关闭后的模型声明', permission: 'yolo' })).completed, true);
    const call = model.calls[initial];
    assert.equal(model.calls.length - initial, 1);
    assert.equal(call.tools.some(x => x.function.name === 'eval'), false);
    assert.equal((await host.getSessionCapabilities('neither')).capabilities.some(x => x.name === 'eval'), false);
    assert.equal(host.getActiveWorkerCount(), before);
    return { declaration: languages(call), toolPresent: false };
  });
}
