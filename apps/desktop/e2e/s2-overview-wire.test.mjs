/** 对真实线协议形状检验出站投影，不发送网络请求。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorizeOverview, overviewEvidence, tokenFixture } from './s2-overview-wire.mjs';

const marks = { root: 'S2_ROOT_fixture', sample: 'S2_SAMPLE_fixture', samplesecret: 'fixture-not-a-key', command: 'S2_COMMAND_fixture' };
const captionSystem = 'You explain one background shell command to a person glancing at a list of running jobs.';
const widgetSystem = "You design the live status widget of a coding agent's background job (benchmark, eval, CI, tests, build, training, subagent).";

function capture(system, prompt, widget = false, extra = []) {
  const body = { model: 'registered-model', messages: [{ role: 'system', content: system },
    { role: 'user', content: [{ type: 'text', text: prompt }] }, ...extra],
  ...(widget && { tools: [{ type: 'function', function: { name: 'respond' } }],
    tool_choice: { type: 'function', function: { name: 'respond' } } }) };
  return overviewEvidence(JSON.stringify(body), body, marks);
}

const caption = command => `<job>\nWhy it was started: check phase transitions\nKilled after: 90s\nCommand:\n\`\`\`\n${command}\n\`\`\`\n</job>\n`;
const widget = lines => `<job>\nWhy it was started: check progress\n</job>\n<sources>\n## stream\n\`\`\`\n${lines}\n\`\`\`\n</sources>`;

test('普通会话即使包含辅助模型用户段也不误判，且不会将正文写入证据', () => {
  const row = capture('Normal assistant', `${widget(marks.sample)}\n${marks.root}`);
  assert.equal(row.kind, 'other');
  assert.equal(authorizeOverview(row), true);
  assert.equal(JSON.stringify(row).includes(marks.root), false);
});

test('说明允许带命令与时限，但拒绝输出、额外消息和超长命令', () => {
  const row = capture(captionSystem, caption(`node fixture ${marks.command}`));
  assert.equal(row.kind, 'caption');
  assert.equal(row.deadline, true);
  assert.deepEqual(row.marks, ['command']);
  assert.equal(authorizeOverview(row), true);
  assert.equal(authorizeOverview(capture(captionSystem, caption(marks.sample))), false);
  assert.equal(authorizeOverview(capture(captionSystem, caption('a'.repeat(4001)))), false);
  assert.equal(authorizeOverview(capture(captionSystem, caption('node fixture'), false, [{ role: 'assistant', content: 'extra' }])), false);
});

test('组件按真实 UTF-8 字节和原始行计数，拒绝未脱敏值，证据不含请求正文', () => {
  const secret = tokenFixture(marks.samplesecret);
  const row = capture(widgetSystem, widget(`${marks.sample}\n界\n[GitHubToken redacted]`), true);
  assert.equal(row.kind, 'widget');
  assert.equal(row.sampleBytes, 45);
  assert.deepEqual(row.sampleMarks, ['sample']);
  assert.equal(row.redacted, true);
  assert.equal(authorizeOverview(row), true);
  const leaked = capture(widgetSystem, widget(secret), true);
  assert.equal(leaked.leakedFixture, true);
  assert.equal(JSON.stringify(leaked).includes(secret), false);
  assert.equal(authorizeOverview(leaked), false);
  assert.equal(authorizeOverview(capture(widgetSystem, widget('a'.repeat(301)), true)), false);
  assert.equal(authorizeOverview(capture(widgetSystem, widget(Array(14).fill('界'.repeat(300)).join('\n')), true)), false);
  assert.equal(authorizeOverview(capture(widgetSystem, widget('plain text'), false)), false);
});
