import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AdvisorCard, AdvisorSummary } from '@omp-bot/protocol';
import { SystemUI } from '../../components/ui';
import type { Turn } from '../../model';
import { AdvisorOverview } from '../../overview/advisors';
import { historyTurns } from '../../runtime/reduce';
import type { TurnViewState } from '../tool-group';
import { TurnView } from '../turn';
import { bootTestWorkbench } from './boot';

beforeAll(bootTestWorkbench);

const review: AdvisorSummary = { enabled: true, catchingUp: false, advisors: [
  { name: '安全顾问', status: 'running', model: 'test/reviewer', reviewing: false, backlog: 2, noteCount: 4 },
  { name: '架构顾问', status: 'no_model', model: '@advisor', reviewing: false, backlog: 0, noteCount: 0, reason: '尚未绑定有效模型' },
] };
const card: AdvisorCard = { id: 'native-card', at: 10, notes: [
  { note: '第一条原文', severity: 'blocker', advisor: '安全顾问' },
  { note: '第二条原文', severity: 'concern', advisor: '架构顾问' },
  { note: '第三条原文', severity: 'nit' },
  { note: '原样保留 <字面标签>' },
] };

function renderTurn(turn: Turn, advisors?: AdvisorSummary, memory: TurnViewState = {
  groups: new Map(), offsets: new Map(), disclosures: new Map(), live: false,
}) {
  return renderToStaticMarkup(<SystemUI theme="light"><TurnView chatId="测试会话" turn={turn} advisors={advisors}
    pending={false} latest memory={memory} editable={false} editReady={false} editSubmitting={false} /></SystemUI>);
}

test('冷读意见属于原生可见消息之后，不计入录制消息数，也不需要展开整轮执行记录', () => {
  const turns = historyTurns([
    { role: 'user', entryId: 'u1', text: '检查发布方案', messageCount: 4,
      recording: { anchorId: 'u1', started: 1, ended: 100, activities: [] } },
    { role: 'assistant', entryId: 'a1', text: '收集到前置信息' },
    { role: 'user', entryId: 'u2', text: '补充约束' },
    { role: 'assistant', entryId: 'a2', text: '发布方案', advisorCards: [card, card], usage: { input: 2, output: 3 } },
    { role: 'user', entryId: 'u3', text: '单独下一问' },
    { role: 'assistant', entryId: 'a3', text: '不受顾问计数影响' },
  ]);
  expect(turns.map(turn => turn.user)).toEqual(['检查发布方案', '单独下一问']);
  expect(turns[0].blocks).toEqual([
    { kind: 'text', text: '收集到前置信息' }, { kind: 'user', text: '补充约束', userEntry: 'u2' },
    { kind: 'text', text: '发布方案' }, { kind: 'advisor', card },
  ]);
  expect(turns[0].usage).toEqual({ input: 2, output: 3 });
  const closed = renderTurn(turns[0], { ...review, enabled: false });
  expect(closed.match(/data-advisor-card="native-card"/g)).toHaveLength(1);
  expect(closed.indexOf('补充约束')).toBeLessThan(closed.lastIndexOf('发布方案'));
  expect(closed.lastIndexOf('发布方案')).toBeLessThan(closed.indexOf('data-advisor-card='));
  const [preview, extra] = closed.split('<details data-advisor-more=');
  expect(preview.match(/data-advisor-note=/g)).toHaveLength(3);
  expect(preview).toContain('阻断');
  expect(preview).toContain('关注');
  expect(preview).toContain('建议');
  expect(preview).toContain('架构顾问');
  expect(extra.split('>')[0]).not.toContain('open=');
  expect(extra).toContain('无级别');
  expect(extra).toContain('原样保留 &lt;字面标签&gt;');
  const expanded = renderTurn(turns[0], undefined, {
    groups: new Map(), offsets: new Map(), disclosures: new Map([['advisor:native-card', true]]), live: false,
  });
  expect(expanded).toMatch(/<details(?=[^>]*\bdata-advisor-more=)[^>]*\bopen=""/);
});

test('概览分开展示失败、积压与意见数；聊天进度只承认原生审阅和追赶', () => {
  const overview = renderToStaticMarkup(<AdvisorOverview summary={review} />);
  const header = overview.slice(0, overview.indexOf('</summary>'));
  expect(header).toContain('缺少可用模型');
  expect(header).not.toContain('审阅中');
  expect(overview).toContain('待处理 2');
  expect(overview).toContain('4 条意见');
  expect(overview).toContain('test/reviewer');
  expect(overview).toContain('尚未绑定有效模型');
  expect(overview).toContain('data-advisor-settings-shortcut');
  expect(renderToStaticMarkup(<AdvisorOverview summary={{ ...review, enabled: false }} />)).toBe('');

  const [turn] = historyTurns([{ role: 'user', text: '解释结果' }, { role: 'assistant', text: '主轮已结束' }]);
  expect(renderTurn(turn, review)).not.toContain('data-advisor-progress');
  const executing = { ...review, advisors: [{ ...review.advisors[0], reviewing: true }, review.advisors[1]] };
  expect(renderTurn(turn, executing)).toContain('顾问审阅中');
  expect(renderTurn(turn, { ...review, catchingUp: true })).toContain('顾问正在追赶审阅积压');
  const idle = renderTurn(turn, { ...executing, enabled: false });
  expect(idle).not.toContain('data-advisor-progress');
  expect(idle).not.toContain('data-advisor-card');
});
