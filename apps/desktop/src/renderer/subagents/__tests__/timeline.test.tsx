import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentEvent } from '../timeline';

function activity(toolName: string) {
  return renderToStaticMarkup(<AgentEvent event={{ id: 'activity', agentId: 'worker', batchId: 'batch', turnId: 'turn', at: 100,
    kind: 'tool', toolName, text: 'Write the notes without translating this sentence.' }}
    memory={{ disclosures: new Map(), offsets: new Map() }} expanded={false} />);
}

test('文件行动使用中文标签，仍可核对原生工具名且不把意图混进收起的标题', () => {
  const row = activity('write');
  expect(row).toContain('写入文件');
  expect(row).toContain('title="write"');
  expect(row).not.toContain('Write the notes');
});

test('未内置的工具仍显示准确标识，不能被误称为另一种动作', () => {
  const row = activity('vendor-tool');
  expect(row).toContain('调用工具');
  expect(row).toContain('<code>vendor-tool</code>');
});
