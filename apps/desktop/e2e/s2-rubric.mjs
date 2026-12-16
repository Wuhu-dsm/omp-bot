/** 正式交互量表：固定检查分母，未通过或未运行不计入分子。 */
export const rubric = [
  { dimension: '任务完成与隔离', max: 30, evidence: ['models', 'generation-offline', 'generation', 'role-rebind',
    'eval-agent', 'eval-workpool', 'concurrent', 'depth', 'role-denied', 'stop-pending', 'stop-round', 'stop-tree', 'rejected-dispatch'] },
  { dimension: '布局及滚动', max: 20, evidence: ['groups', 'view:layout'] },
  { dimension: '键盘与焦点', max: 15, evidence: ['view:entry', 'view:layout', 'definitions'] },
  { dimension: '反馈与错误恢复', max: 15, evidence: ['definitions', 'generation-cancel', 'generation-failure', 'generation-invalid', 'stop-race',
    'retry-recovered', 'retry-exhausted'] },
  { dimension: '主题与动效', max: 10, evidence: ['view:motion'] },
  { dimension: '冷读及后台连续性', max: 10, evidence: ['groups', 'handoff', 'view:replay'] },
];

/** 子检验只使用已记录证据；完整放行还要求全部独立场景通过。 */
export function score(reports, criteria = rubric) {
  const passed = new Set(reports.filter(report => report.status === '通过').flatMap(report => [
    report.name,
    ...(report.evidence ?? []).filter(point => typeof point === 'string').map(point => `${report.name}:${point}`),
  ]));
  const dimensions = criteria.map(({ dimension, max, evidence }) => {
    const missing = evidence.filter(point => !passed.has(point));
    return { dimension, max, total: evidence.length, passed: evidence.length - missing.length, missing };
  });
  const value = dimensions.reduce((sum, row) => sum + row.max * row.passed / row.total, 0);
  const qualified = value > 95 && dimensions.every(row => row.missing.length === 0) && reports.every(report => report.status === '通过');
  return { score: Number(value.toFixed(2)), qualified, dimensions };
}
