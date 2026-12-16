/** 汇总正式门禁。仅使用每项最近报告，缺证或回归不能用更早的绿灯替代。 */
import { execFileSync } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { rubric, score } from './s2-rubric.mjs';

const root = resolve(import.meta.dirname, '../../../out/m2-s2/live');
const expected = new Set();
for (const suite of ['live', 'magic-parity', 'overview', 'tools', 'input', 'worktrees']) {
  const script = join(import.meta.dirname, `s2-${suite}.mjs`);
  const catalog = execFileSync(process.execPath, [script, '--list'], { encoding: 'utf8', windowsHide: true });
  for (const line of catalog.trim().split(/\r?\n/)) {
    if (!/^(?:[a-z-]+: )?[a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*)*$/.test(line)) continue;
    for (const id of line.replace(/^[a-z-]+: /, '').split(' ')) {
      expected.add(suite === 'magic-parity' ? `magic-pair-${id}` : id);
    }
  }
}
const latest = new Map();
for (const entry of await readdir(root, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const name = entry.name.replace(/-[a-f0-9]{16}$/, '');
  if (!expected.has(name)) continue;
  const path = join(root, entry.name);
  // 拷贝目录会重置创建时间；按报告落盘时间选择，未完成的运行保留为阻塞项。
  const time = await stat(join(path, 'report.json')).then(info => info.mtimeMs, async error => {
    if (error.code !== 'ENOENT') throw error;
    return (await stat(path)).mtimeMs;
  });
  if (!latest.has(name) || time > latest.get(name).time) latest.set(name, { time, path });
}

const reports = [];
let upstream = 0, realCases = 0, noCalls = 0, screenshots = 0;
for (const name of expected) {
  const path = latest.get(name)?.path;
  if (!path) { reports.push({ name, status: '未运行' }); continue; }
  const record = await readFile(join(path, 'report.json'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!record) { reports.push({ name, status: '报告未完成' }); continue; }
  const report = JSON.parse(record);
  if (report.name !== name || !report.checks?.length) report.status = '缺少本场景断言';
  const real = report.requests.filter(request => request.http === 200).length;
  if (real) realCases++;
  if (!report.requests.length) noCalls++;
  upstream += real;
  for (const file of report.screenshots) {
    if (!/^[\w.-]+\.png$/.test(file) || !(await stat(join(path, file)))?.size) throw new Error(`截图缺失：${name}`);
    screenshots++;
  }
  reports.push(report);
}

// 六维分值与 A 单独验收一致；其他切片的独立检查按实际测试内容归类。
const extra = {
  任务完成与隔离: ['linked-definition', ...Array.from(expected).filter(name => name.startsWith('magic-') || name.startsWith('tools-')),
    'overview-services', 'input-shell', 'input-media', 'input-vision', 'worktrees-first-send'],
  布局及滚动: ['overview-combined', 'tools-read-bundles', 'tools-edit-apply-patch', 'input-attachments', 'input-formula', 'worktrees-selection'],
  键盘与焦点: ['magic-editor', 'input-actions', 'input-formula', 'input-attachments', 'worktrees-migration-cleanup'],
  反馈与错误恢复: ['overview-recovery', 'tools-edit-failed', 'tools-computer-deny', 'tools-computer-stop', 'input-accounts', 'worktrees-selection'],
  主题与动效: ['overview-combined', 'input-attachments', 'input-formula', 'worktrees-selection', 'magic-editor'],
  冷读及后台连续性: ['overview-runtime', 'overview-handoff', 'overview-widgets-default', 'overview-widgets-off', 'tools-computer-screenshot',
    'input-attachments-send', 'input-shell', 'input-media', 'worktrees-first-send', 'worktrees-migration-cleanup'],
};
const grade = score(reports, rubric.map(row => ({ ...row, evidence: [...row.evidence, ...extra[row.dimension]] })));
const failed = reports.filter(report => report.status !== '通过').map(row => row.name);
console.log(JSON.stringify({ cases: expected.size, failed, realCases, upstream, noCalls, screenshots, ...grade }));
if (!grade.qualified) process.exitCode = 1;
