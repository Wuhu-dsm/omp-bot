/** 运行：TEMP=TMP=D:/tmp <固定 Bun> .../verification/permissions.mjs <候选 Worker.exe> */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bashTool, cached, evalTool, fixture, isolated, readTool, writeTool } from './permissions-runtime.mjs';

await isolated(fileURLToPath(import.meta.url), 'permissions', async (root, worker) => {
  const candidate = await fixture(root, worker,
  a => `launch:\n  enabled: false\ntools:\n  approval:\n    eval: deny\n    read: prompt\n  restrictedFolders:\n    - ${JSON.stringify(join(a, 'guarded'))}`,
  async ({ a, b, agent, host, model, init, start, approval, answer, finish }) => {
    const mark = crypto.randomUUID();
    const verify = (tab, path, expected) => expected === undefined
      ? assert.rejects(readFile(join(tab, path), 'utf8'), { code: 'ENOENT' })
      : readFile(join(tab, path), 'utf8').then(actual => assert.equal(actual, expected));
    const run = async (tab, name, tool, mode, choice, scopes, alternative) => {
      const turn = start(tab, name, tool, mode);
      if (choice) {
        const req = await approval(turn);
        if (scopes) assert.deepEqual(req.request.meta.scopes, scopes);
        assert.equal(answer(req, choice, alternative), true);
      }
      const result = await finish(turn, choice ? 1 : 0);
      assert.equal(result.result?.isError, choice === 'deny');
      return result;
    };
    const once = ['once', 'deny'];
    const remembered = ['once', 'session', 'always', 'deny'];
    await mkdir(join(a, 'guarded'));
    await writeFile(join(a, 'known.txt'), mark);

    // 两个外部模型调用都已进入真实审批；逆序答复，核对工具 ID、两份磁盘和各自的模型结果。
    const A = start('A', '并行甲', writeTool('same-a.txt', `A-${mark}`), cached, true);
    const reqA = await approval(A);
    const B = start('B', '并行乙', writeTool('same-b.txt', `B-${mark}`), cached);
    const reqB = await approval(B);
    assert.notEqual(reqA.requestId, reqB.requestId);
    assert.notEqual(reqA.request.meta.toolCallId, reqB.request.meta.toolCallId);
    assert.equal(reqA.request.meta.target, 'same-a.txt');
    assert.equal(reqB.request.meta.target, 'same-b.txt');
    await Promise.all([verify(a, 'same-a.txt'), verify(b, 'same-b.txt')]);
    assert.equal(answer(reqB, 'once'), true);
    const resultB = await finish(B, 1);
    assert.equal(resultB.result.toolCallId, reqB.request.meta.toolCallId);
    assert.match(resultB.text, /same-b\.txt/);
    await verify(a, 'same-a.txt');
    const advice = '请选一个不会覆盖原文件的方法';
    model.queue.push(A.final);
    assert.equal(answer(reqA, 'deny', advice), true);
    const resultA = await finish(A, 1);
    assert.equal(resultA.result.toolCallId, reqA.request.meta.toolCallId);
    assert.equal(resultA.result.payload.denied, true);
    assert(resultA.text.includes(advice));
    assert(!resultB.text.includes(advice));
    assert.equal(answer(reqA, 'once'), false);
    assert.equal(answer(reqB, 'once'), false);
    await Promise.all([verify(a, 'same-a.txt'), verify(a, 'same-b.txt'), verify(b, 'same-a.txt'), verify(b, 'same-b.txt', `B-${mark}`)]);

    const declared = model.calls[0].tools.map(tool => tool.function.name);
    for (const allowed of ['wait', 'glob', 'write', 'read', 'bash', 'eval', 'generate_image', 'lsp', 'ast_edit', 'web_search']) {
      assert(declared.includes(allowed), allowed);
    }
    for (const denied of ['task', 'archive', 'ls', 'ast_grep', 'resolve']) assert(!declared.includes(denied), denied);
    await run('B', '单次仍须再次提问', writeTool('same-b.txt', mark), cached, 'session', remembered);
    await run('B', '相同文件复用', writeTool('same-b.txt', '复用'), cached);
    await run('B', '相邻文件重新询问', writeTool('next.txt', mark), cached, 'deny', remembered);
    await verify(b, 'next.txt');
    await run('B', '长期精确文件授权', writeTool('global.txt', mark), cached, 'always', remembered);
    await run('B', '长期精确命令授权', bashTool(`printf 'cached-${mark}'`), cached, 'always', remembered);
    await init('C', b);
    await run('C', '新会话沿用长期文件', writeTool('global.txt', '长期'), cached);
    assert((await run('C', '新会话沿用长期命令', bashTool(`printf 'cached-${mark}'`), cached)).text.includes(mark));
    await run('C', '新会话不沿用临时授权', writeTool('same-b.txt', '不准'), cached, 'deny', remembered);
    await run('C', '相邻命令参数不继承', bashTool(`printf 'other-${mark}'`), cached, 'deny', remembered);
    await verify(b, 'same-b.txt', '复用');
    await verify(b, 'global.txt', '长期');
    assert(!(await readFile(join(agent, 'approval-cache.db'))).includes(mark), '授权库不落原始命令');
    // 同一共享目录中 TUI 的广泛目录授权不应放行桌面中的相邻文件。
    const { approvalDirectoryKey, approvalGrantKey, getApprovalGrants } =
      await import('@oh-my-pi/pi-coding-agent/tools/approval-cache');
    const broad = approvalGrantKey('write', approvalDirectoryKey(b));
    getApprovalGrants(agent).record(broad, 'write', 'global');
    await run('C', '共享库中的泛目录授权在桌面仍询问', writeTool('broad.txt', mark), cached, 'deny', remembered);
    await verify(b, 'broad.txt');

    const explicitlyDenied = start('A', '免批仍遵守显式拒绝', evalTool('print(123)'));
    const blocked = await finish(explicitlyDenied, 0);
    assert.equal(blocked.result.isError, true);
    assert.match(blocked.text, /blocked by user policy/);
    assert((await run('A', '免批下显式询问', readTool('known.txt'), 'yolo', 'once', once)).text.includes(mark));
    await run('A', '受限目录只允许本次', writeTool('guarded/data.txt', mark), 'yolo', 'once', once);
    await run('A', '受限目录再次询问', writeTool('guarded/data.txt', '不准'), 'yolo', 'deny', once);
    await verify(a, 'guarded/data.txt', mark);

    const stopped = start('A', '审批期间测试插话和停止', writeTool('stopped.txt', mark), cached, true);
    const expired = await approval(stopped);
    await assert.rejects(host.sendPrompt('A', { message: '插话不得提权', streamingBehavior: 'steer', permission: 'yolo' }), /权限|permission/i);
    assert.equal((await host.abortSession('A')).aborted, true);
    assert.equal((await stopped.pending).completed, false);
    assert.equal(answer(expired, 'once'), false);
    assert.equal(model.calls.length - stopped.initialModel, 1);
    await verify(a, 'stopped.txt');
    const old = await host.getSessionState('A');
    const fresh = await host.initSession('A', { provider: 'localtest', modelId: 'offline-fast' });
    assert.notEqual(fresh.sessionInstanceId, old.sessionInstanceId);
    assert.equal(fresh.modelId, 'offline-fast');
    await run('A', '会话重建后受限目录仍需确认', writeTool('guarded/data.txt', '不准'), 'yolo', 'deny', once);
    await verify(a, 'guarded/data.txt', mark);
    return { reverseReplies: true, preciseTargets: true, deniedWithAdvice: true, expiredRejected: true, sessionRebind: true,
      explicitPolicies: true, oneTime: true, sessionGrant: true, persistentGrant: true,
      broadGrantIgnored: true, noPermissionEscalation: true, declared };
  });
  const legacy = await fixture(root, worker, () => 'launch:\n  enabled: false', async ({ start, finish, model }) => {
    const result = await finish(start('A', '正式模式沿用原生读取', readTool('known.txt')), 0);
    assert.equal(result.result.isError, false);
    const declared = model.calls[0].tools.map(tool => tool.function.name).sort();
    const upgrade = new Set(['glob', 'wait', 'lsp', 'ast_edit', 'web_search']);
    assert.deepEqual(declared, candidate.declared.filter(name => !upgrade.has(name)).sort());
    return declared;
  }, false);
  return { ...candidate, legacy };
});
