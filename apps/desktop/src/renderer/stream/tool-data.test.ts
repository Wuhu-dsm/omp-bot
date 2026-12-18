/** 验证安全标题和预览原因，不执行或重新读取任何工具输入。 */
import { expect, test } from 'bun:test';
import type { Tool } from '../model';
import { readRangeHint, safeIntent, toolInfo } from './tool-data';

function operation(record: Partial<Tool>): Tool {
  return { id: 'step', name: 'bash', args: {}, started: 0, status: 'success', output: '', ...record };
}

test('英文意图优先于备用字段，长标题、中英混排与标点不影响显示', () => {
  const intent = 'Check project environment: package.json and end-to-end tests';
  const tool = operation({ intent, args: { i: '核对 SDK 依赖', command: 'bun --version' } });
  expect(toolInfo(tool)).toMatchObject({ detail: intent, verb: '', hasIntent: true });
  expect(toolInfo(operation({ name: 'glob', status: 'running', intent: 'Checking existing local artifacts' })))
    .toMatchObject({ detail: 'Checking existing local artifacts', hasIntent: true });
  for (const key of ['i', 'summary', 'title', 'description']) {
    expect(safeIntent(operation({ args: { [key]: '  Verify UI 布局 (v2.1)  ' } }))).toBe('Verify UI 布局 (v2.1)');
  }
  const code = operation({ name: 'eval', intent: '核对环境\n读取配置', args: { title: '核对当前环境', code: 'print(42)' } });
  expect(safeIntent(code)).toBe('核对当前环境');
});

test('命令、代码、地址、参数与未知工具名称不作常显标题', () => {
  const command = operation({ intent: 'printf 中文', args: { command: 'printf 中文' } });
  expect(toolInfo(command)).toMatchObject({ detail: '终端命令', input: 'printf 中文', hasIntent: false });
  const evalTool = operation({ name: 'eval', args: { code: 'print(21 * 2)', title: 'print(21 * 2)' } });
  expect(toolInfo(evalTool)).toMatchObject({ detail: '代码', input: 'print(21 * 2)', hasIntent: false });
  const grep = operation({ name: 'grep', args: { i: '项目配置', pattern: '项目配置' } });
  expect(toolInfo(grep)).toMatchObject({ detail: '内容', hasIntent: false });
  const unknown = operation({ name: 'VendorOperation', intent: '检查 https://example.org/?key=secret' });
  expect(toolInfo(unknown)).toMatchObject({ detail: '工具调用', hasIntent: false });
  expect(safeIntent(operation({ intent: 'Check https://example.org' }))).toBeUndefined();
  expect(safeIntent(operation({ intent: 'Read /private/config' }))).toBeUndefined();
  expect(safeIntent(operation({ intent: 'Show\u202ecommand' }))).toBeUndefined();
});

test('非零退出码按失败呈现，不覆盖进度中的运行状态', () => {
  const failure = operation({ exitCode: 1 });
  expect(toolInfo(failure)).toMatchObject({ state: 'error', verb: '运行失败' });
  expect(toolInfo(operation({ exitCode: 0 })).state).toBe('success');
  expect(toolInfo(operation({ status: 'running', exitCode: 1 })).state).toBe('running');
});

test('结构原因使用实际省略量，字段缺失时不编造段数或行数', () => {
  expect(readRangeHint('summary')).toEqual({ detail: '本次返回结构概览。' });
  expect(readRangeHint(undefined, { source: 'file', result: 'code', elidedSpans: 2, elidedLines: 31 }))
    .toEqual({ detail: '本次返回结构概览，省略了 2 段，共 31 行。' });
  expect(readRangeHint('summary', { source: 'file', elidedLines: 31 })).toEqual({ detail: '本次返回结构概览，省略了 31 行。' });
});

test('截断、未核实和快照大小各自只报告有据原因', () => {
  expect(readRangeHint(undefined, { source: 'file', truncated: true })).toEqual({ detail: '本次返回的内容已截断。' });
  expect(readRangeHint('unverified')).toEqual({ detail: '未能核对原文，无法定位行号。' });
  expect(readRangeHint({ limitBytes: 256 * 1024 })).toEqual({ detail: '文件超过 256 KiB，未保存全文，无法定位行号。' });
  expect(readRangeHint(undefined, { source: 'file', result: 'lines' })).toBeUndefined();
});

test('goal 工具按操作类型展示中文动词与简洁目标摘要', () => {
  expect(toolInfo(operation({ name: 'goal', status: 'running', args: { op: 'create', objective: '补齐全部单测\n并通过检查' } })))
    .toMatchObject({ verb: '正在设定', detail: '目标 · 补齐全部单测 并通过检查', hasIntent: false });
  expect(toolInfo(operation({ name: 'goal', status: 'success', args: { op: 'complete' } })))
    .toMatchObject({ verb: '已完成', detail: '目标', hasIntent: false });
  expect(toolInfo(operation({ name: 'goal', status: 'success', args: { op: 'pause' } })))
    .toMatchObject({ verb: '已暂停', detail: '目标', hasIntent: false });
  expect(toolInfo(operation({ name: 'goal', status: 'success', args: { op: 'resume' } })))
    .toMatchObject({ verb: '已恢复', detail: '目标', hasIntent: false });
  expect(toolInfo(operation({ name: 'goal', status: 'error', args: { op: 'drop' } })))
    .toMatchObject({ verb: '放弃失败', detail: '目标', hasIntent: false });
  expect(toolInfo(operation({ name: 'goal', status: 'success', args: { op: 'get' } })))
    .toMatchObject({ verb: '已查看', detail: '目标状态', hasIntent: false });
});