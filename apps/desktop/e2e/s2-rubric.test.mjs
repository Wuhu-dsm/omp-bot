import { strict as assert } from 'node:assert';
import test from 'node:test';
import { rubric, score } from './s2-rubric.mjs';

const names = new Set(rubric.flatMap(row => row.evidence.map(value => value.split(':')[0])));
const results = Array.from(names, name => ({ name, status: '通过',
  evidence: name === 'view' ? ['entry', 'layout', 'motion', 'replay'] : [] }));

test('即使平均分超过九十五，单项缺失仍未通过', () => {
  const oneMissing = score(results.filter(row => row.name !== 'stop-pending'));
  assert.ok(oneMissing.score > 95);
  assert.equal(oneMissing.qualified, false);
  assert.deepEqual(oneMissing.dimensions[0].missing, ['stop-pending']);
});

test('失败的半程证据不能贡献布局和主题分，缺少冷读子项也不放行', () => {
  const failed = score(results.map(row => row.name === 'view' ? { ...row, status: '失败' } : row));
  assert.ok(failed.dimensions.find(row => row.dimension === '主题与动效').missing.includes('view:motion'));
  const incomplete = score(results.map(row => row.name === 'view' ? { ...row, evidence: row.evidence.slice(0, -1) } : row));
  assert.equal(incomplete.qualified, false);
  assert.equal(score(results).qualified, true);
});
