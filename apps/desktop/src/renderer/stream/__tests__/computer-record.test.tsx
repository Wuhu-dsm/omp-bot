import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecordedTurn, ToolEventPayload } from '@omp-bot/protocol';
import { historyTurns } from '../../runtime/reduce';
import { ComputerRecord } from '../computer-record';

function replay(payload: ToolEventPayload) {
  const call = { toolCallId: '操作', toolName: 'eval' };
  const activities: RecordedTurn['activities'] = [
    { at: 1, after: 0, event: { type: 'tool_start', ...call, payload: { code: 'private clipboard' } } },
    { at: 2, after: 0, event: { type: 'tool_end', ...call, payload } },
  ];
  const block = historyTurns([{ role: 'user', text: '查看记录', messageCount: 1,
    recording: { anchorId: '轮次', activities, started: 0, ended: 2 } }])[0]?.blocks[0];
  if (block?.kind !== 'tool') throw new Error('活动未从历史恢复');
  return renderToStaticMarkup(<ComputerRecord chatId="历史" tool={block.tool} live={false} visible
    disclosures={new Map([['操作:computer', true]])} />);
}

test('冷重开区分前台拒绝、受保护画面、原生不可用和未返回截图', () => {
  const html = replay({ computer: [
    { id: 1, action: 'input', status: 'denied', started: 1, ended: 2, confirmation: 'takeover' },
    { id: 2, action: 'screenshot', status: 'complete', started: 1, ended: 2, capture: 'protected' },
    { id: 3, action: 'capabilities', status: 'unavailable', started: 1, ended: 2 },
    { id: 4, action: 'screenshot', status: 'complete', started: 1, ended: 2, capture: 'not-returned' },
  ] });
  expect(html).toContain('data-computer-status="denied"');
  expect(html).toContain('已拒绝前台接管');
  expect(html).toContain('受保护的画面不可预览');
  expect(html).toContain('当前系统会话未提供电脑操作能力');
  expect(html).toContain('未返回可预览的截图');
  expect(html).not.toContain('停止当前操作');
  expect(html).not.toContain('private clipboard');
});

test('普通 Eval 多图仍回看，图片原始引用不写进页面', () => {
  const ref = `blob:sha256:${'a'.repeat(64)}`;
  const html = replay({ evalImages: [{ ref, mimeType: 'image/png' }, { ref, mimeType: 'image/png' }] });
  expect(html).toContain('Eval 图片 1');
  expect(html).toContain('Eval 图片 2');
  expect(html).not.toContain(ref);
  expect(html).not.toContain('保存图片');
  expect(html).not.toContain('data-computer-record');
});

test('19.7.0/19.7.1 新增画布、系统音频动作与细分敏感确认使用准确中文标签', () => {
  const html = replay({ computer: [
    { id: 1, action: 'canvas', status: 'complete', started: 1, ended: 2 },
    { id: 2, action: 'audio', status: 'denied', started: 3, ended: 4, confirmation: 'audio' },
    { id: 3, action: 'screenshot', status: 'denied', started: 5, ended: 6, confirmation: 'frames' },
    { id: 4, action: 'input', status: 'denied', started: 7, ended: 8, confirmation: 'paste' },
  ] });
  expect(html).toContain('展示窗口标注');
  expect(html).toContain('系统音频操作');
  expect(html).toContain('已拒绝录制系统音频');
  expect(html).toContain('已拒绝连续截取画面');
  expect(html).toContain('已拒绝粘贴内容');
});
