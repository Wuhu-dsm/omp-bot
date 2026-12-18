/** 验证目标模式底栏胶囊采用对标 Codex 的紧凑一体化样式，关闭按钮绝不出现 flex-1 拉伸。 */
import { beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SystemUI } from '../../components/ui';
import { GoalDetailPane } from '../../right-drawer/goal-pane';
import { bootShellWorkbench } from '../../shell/__tests__/boot';
import { setWorkbenchForTest, useWorkbench } from '../../store';
import { ModeCapsule } from '../mode-capsule';

beforeAll(bootShellWorkbench);

test('切叶后旧目标标签不展示其他分支的运行目标或操作按钮', () => {
  const html = renderToStaticMarkup(<GoalDetailPane goalId="old" chat={{
    goal: { id: 'new', status: 'active', objective: '另一个分支的目标', turns: 2, tokensUsed: 310 },
  }} />);
  expect(html).toContain('当前会话暂无目标记录');
  expect(html).not.toContain('另一个分支的目标');
  expect(html).not.toContain('放弃目标');
});

test('起草态与运行态目标胶囊的关闭按钮固定为紧凑圆形且不含 flex-1', () => {
  const base = useWorkbench.getState();
  setWorkbenchForTest({ ...base, active: 'chat-goal-ui', goalCompose: 'chat-goal-ui' });

  const composingHtml = renderToStaticMarkup(
    <SystemUI theme="dark">
      <ModeCapsule chat={{}} menus={{ current: null, set: () => {} }} />
    </SystemUI>,
  );
  expect(composingHtml).toContain('wf-mode-capsule');
  expect(composingHtml).toContain('data-goal-exit=""');
  const exitMatch = composingHtml.match(/<button[^>]*data-goal-exit=""[^>]*>/);
  expect(exitMatch?.[0]).toBeTruthy();
  expect(exitMatch?.[0]).toContain('w-[20px]');
  expect(exitMatch?.[0]).toContain('h-[20px]');
  expect(exitMatch?.[0]).toContain('flex-none');
  expect(exitMatch?.[0]).not.toContain('flex-1');

  setWorkbenchForTest({ ...base, active: 'chat-goal-ui', goalCompose: undefined });
  const activeHtml = renderToStaticMarkup(
    <SystemUI theme="dark">
      <ModeCapsule
        chat={{
          goal: {
            id: 'goal-1',
            status: 'active',
            objective: '完成右侧抽屉重构',
            turns: 2,
            tokensUsed: 1800,
          },
        }}
        menus={{ current: null, set: () => {} }}
      />
    </SystemUI>,
  );
  expect(activeHtml).toContain('目标中 · 2轮 · 1.8k');
  const activeExit = activeHtml.match(/<button[^>]*data-goal-exit=""[^>]*>/);
  expect(activeExit?.[0]).toContain('w-[20px]');
  expect(activeExit?.[0]).not.toContain('flex-1');
});
