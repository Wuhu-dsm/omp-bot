/** 同版本、配置、项目、原文与真实上游，独立驱动桌面与官方交互式 CLI。 */
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { check, runCase } from './s2-profile.mjs';
import { observed, pane, sessionFile, turn } from './s2-drive.mjs';
import { allWords, effort, inspectWire, limits } from './s2-magic-turns.mjs';
import { fingerprint } from './s2-magic-wire.mjs';

const bun = process.env.OMP_S2_BUN ?? process.env.OMP_S15_BUN;
const tui = fileURLToPath(new URL('../../../packages/worker/src/adapter/verification/magic-live-tui.mjs', import.meta.url));
const words = allWords.join(' ');
const ids = allWords.map(word => word === 'workflowz' ? 'workflow' : word);
const matrix = new Map(allWords.map((word, index) => [word, { text: word, notices: [ids[index]] }]));
matrix.set('combined', { text: `${words}，ultrathink、workflowz。`, notices: ids });
matrix.set('ordinary', { text: '正常文字，不进行其他任务。', notices: [] });
matrix.set('excluded', { text: '`ultrathink` /chillax/a orchestrate.ts workflowz_id <tag>jevify</tag>', notices: [] });
matrix.set('disabled', { text: words, notices: [], disabled: true });
matrix.set('selective', { text: words, notices: ['ultrathink', 'orchestrate', 'jevify'], switches: { chillax: false, workflow: false } });
matrix.set('no-tools', { text: 'orchestrate workflowz jevify', notices: [], task: false, evaluation: false });
matrix.set('task-only', { text: 'orchestrate workflowz jevify', notices: ['orchestrate'], evaluation: false });
matrix.set('eval-only', { text: 'orchestrate workflowz jevify', notices: ['jevify'], task: false });

async function terminal(ctx, item, tools, level) {
  // 终端子进程仅拿本次随机配置根、已隔离的守护进程、模型 ID 与本机中继令牌。
  const env = { ...process.env, TERM: 'xterm-256color' };
  delete env.PI_NO_PTY;
  delete env.NO_COLOR;
  const proc = spawn(bun, ['--no-env-file', tui], { cwd: ctx.workspace, env, windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'], timeout: 95000 });
  const closed = new Promise(resolve => proc.once('close', resolve));
  proc.stdin.on('error', () => {});
  const worker = fileURLToPath(new URL('../../../dist/worker/omp-bot-worker.exe', import.meta.url));
  proc.stdin.end(JSON.stringify({ provider: ctx.provider, model: ctx.model, tools, level, body: item.body, answer: item.answer, worker }));
  // 终端先绘出答复、供应商随后才发 usage 和终止帧；禁止按已经看到答复推断本轮已结束。
  const barrier = observed(ctx, () => {
    const row = ctx.requests[1];
    return proc.exitCode !== null || row?.terminal || row?.end || row?.status === 'aborted';
  }, '终端上游未达到结束条件', 85000).then(() =>
    writeFile(join(ctx.root, 'runtime', 'tui-settled'), '', { flag: 'wx' }));
  let output = '';
  for await (const chunk of proc.stdout) output += chunk.toString();
  await barrier;
  const code = await closed;
  check(code === 0 && output.trim().startsWith('{'), `原生终端驱动退出异常（${code}）`);
  const proof = JSON.parse(output);
  ctx.report.tui = proof;
  ctx.observe();
  check(proof.rendered && proof.answered && proof.closed && proof.daemonExited && !proof.leaked && proof.mode === 'ConPTY',
    '未证实同版 TUI 的真实呈现、答复、隐藏或正常关闭');
}

function scene(name, { text, notices, disabled, switches, task = true, evaluation = true }) {
  const level = name === 'ultrathink' || name === 'combined' ? 'auto' : 'high';
  return { marks: ['pair'], budget: 2, magic: limits, settings: {
    magicKeywords: { enabled: !disabled, ...switches }, task: { maxRecursionDepth: task ? 2 : 0, isolation: { enabled: false } },
    eval: { py: false, js: evaluation, autoProvision: false, tools: { enabled: false } },
  }, async run(ctx) {
    const mark = ctx.marks.pair;
    const tag = mark.split('_').at(-1).slice(0, 6);
    const item = { key: 'pair', answer: `ACK_${tag}`, body: `${mark}\n${text}\n这是一次极短的字符串拼接测试。不调用工具、不派发。只回复 ACK_ 紧接 ${tag}，中间不加空格或引号。\n${mark}` };
    ctx.phase('正式离屏桌面发出原文与原生提示');
    await pane(ctx);
    await effort(ctx.page, level);
    const run = await turn(ctx, item.body, item.answer);
    await run.done();
    const desktop = await inspectWire(ctx, 0, item, notices, 'high');
    const file = await sessionFile(ctx, run);
    const archive = (await readFile(file, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line))
      .filter(row => row.type === 'custom_message' && ids.some(id => row.customType === `${id}-notice`));
    const tools = desktop.tools;
    ctx.report.pair = { name, level, input: fingerprint(item.body), expected: notices,
      stored: archive.map(entry => ({ id: entry.customType, hash: fingerprint(entry.content), hidden: entry.display === false,
        author: entry.attribution === 'user' ? 'user' : '未知' })) };
    check(ctx.requests.length === 1 && tools.includes('task') === task && tools.includes('eval') === evaluation,
      '桌面实际工具开关或发出次数异常');
    check(!run.events('tool_start').length && desktop.priorTools === 0, '桌面实际执行了无关工具');
    if (name === 'combined' || name === 'disabled') await ctx.shot(`magic-parity-${name}`);
    await ctx.close();
    ctx.phase('正式交互 TUI 发出相同原文与原生提示');
    await terminal(ctx, item, tools, level);
    const native = await inspectWire(ctx, 1, item, notices, desktop.effort, { previous: null });
    check(ctx.requests.length === 2 && native.priorTools === 0 && same([...tools].sort(), [...native.tools].sort()),
      '两端模型调用次数或工具清单不相同');
    ctx.phase('核对完整原生提示、落盘归属、网络顺序与真实终态');
    const blocks = desktop.magic.blocks;
    check(same(blocks.map(block => block.id), notices) && blocks.every(block => block.role === 'user' && block.position === 'before'),
      '桌面完整提示块缺失、重复或未置于用户原文之前');
    check(same(blocks, native.magic.blocks), 'TUI 和桌面端完整提示、协议归属或注入位置不一致');
    check(same(ctx.report.pair.stored, blocks.map(block => ({ id: `${block.id}-notice`, hash: block.hash, hidden: true, author: 'user' }))),
      'SDK 原生隐藏记录与已发出提示不一致');
    ctx.passed('真实 TUI 与桌面原文、完整提示、位置、次数、归属、权限、模型、思考档位及上游响应均核验');
  } };
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--list') console.log([...matrix.keys()].join(' '));
else if (!args.length || args.some(key => key !== '--all' && !matrix.has(key))) {
  console.error('用法：node apps/desktop/e2e/s2-magic-parity.mjs --list | --all | <场景> […]');
  process.exitCode = 2;
} else {
  for (const key of args.includes('--all') ? matrix.keys() : new Set(args)) {
    const result = await runCase(`magic-pair-${key}`, scene(key, matrix.get(key)));
    if (result.status !== '通过') {
      process.exitCode = 1;
      if (result.status !== '失败' || !result.tui?.answered) break;
    }
  }
}
