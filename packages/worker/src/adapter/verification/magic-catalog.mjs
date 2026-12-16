/** G 升级门禁：只导出锁定版原生目录与可重复的 UTF-16 正文样例。 */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { MAGIC_KEYWORDS } from '@oh-my-pi/pi-coding-agent/modes/magic-keywords';
import { containsMagicKeyword, magicKeywordRanges } from '@oh-my-pi/pi-coding-agent/session/magic-keywords';
import { cfgMagicKeyword, cfgMagicKeywordsEnabled } from '@oh-my-pi/pi-coding-agent/modes/settings';
import { runIsolated } from './magic-runtime.mjs';

export const catalog = MAGIC_KEYWORDS.map(({ id, word, requires }) => ({ id, word, requires: [...requires],
  setting: `magicKeywords.${id}`, noticeType: `${id}-notice` }));
export const notices = MAGIC_KEYWORDS.map(({ id, notice }) => ({ id, signature: notice({
  tools: ['read', 'bash', 'task', 'eval', 'wait'], scoutAvailable: false, evalTools: false, py: false,
  js: true, freshAgents: false, perCallModel: false,
}).split('\n')[1].trim() }));
export const ignored = ['请ultrathink', 'ultrathink请', 'UltraThink', 'ultrathink.ts', 'ultrathink()',
  '`ultrathink`', '```txt\nultrathink\n```', '~~~txt\nultrathink\n~~~', '<div>ultrathink</div>',
  '<tag a="ultrathink">ultrathink</tag>', 'src/ultrathink', 'src\\ultrathink', 'ultrathink/foo',
  'x::ultrathink', 'ultrathink_id', 'my-ultrathink', 'ultrathink2', 'workFlowz'];
const matchCases = [
  { text: '😀请 ultrathink！再说 ultrathink。', expected: [[4, 14, 'ultrathink'], [18, 28, 'ultrathink']] },
  { text: '请 ultrathink！', expected: [[2, 12, 'ultrathink']] },
  { text: '🧪“chillax”，jevify; orchestrate: workflowz.', expected: [[3, 10, 'chillax'], [12, 18, 'jevify'],
    [20, 31, 'orchestrate'], [33, 42, 'workflowz']] },
  { text: '`🧪 chillax` 后 chillax', expected: [[15, 22, 'chillax']] },
  ...ignored.map(text => ({ text, expected: [] })),
];

if (import.meta.main) await runIsolated(fileURLToPath(import.meta.url), 'magic-catalog', async ({ check, report }) => {
  const { Settings } = await import('@oh-my-pi/pi-coding-agent');
  const settings = Settings.isolated({});
  report.offsetEncoding = 'UTF-16';
  report.range = '[from,to)';
  report.globalSwitch = { setting: 'magicKeywords.enabled', default: cfgMagicKeywordsEnabled.get(settings) };
  report.catalog = catalog.map(entry => ({ ...entry, default: cfgMagicKeyword[entry.id].get(settings) }));
  await check('同版原生目录和开关默认值', record => {
    record({ entries: report.catalog.length });
    assert.ok(report.globalSwitch.default && report.catalog.every(entry => entry.default));
    assert.deepEqual(catalog.map(entry => [entry.id, entry.word, entry.requires]), [
      ['ultrathink', 'ultrathink', []], ['chillax', 'chillax', []], ['orchestrate', 'orchestrate', ['task']],
      ['workflow', 'workflowz', ['task', 'eval']], ['jevify', 'jevify', ['eval']],
    ]);
  });
  await check('正文 UTF-16、中文和代码路径边界', record => {
    const words = catalog.map(entry => entry.word);
    const matches = matchCases.map(({ text, expected }) => ({ text, expected,
      ranges: magicKeywordRanges(text, words), contains: words.filter(word => containsMagicKeyword(text, word)) }));
    record({ matches });
    for (const { text, expected, ranges, contains } of matches) {
      assert.deepEqual(ranges, expected.map(([from, to, word]) => ({ from, to, word })), text);
      assert.ok(ranges.every(({ from, to, word }) => text.slice(from, to) === word));
      assert.deepEqual(new Set(contains), new Set(ranges.map(range => range.word)));
    }
  });
});
