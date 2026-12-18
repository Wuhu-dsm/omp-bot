import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AdvisorSettingsChange, AdvisorSettingsSnapshot } from '@omp-bot/protocol';
import { AdvisorPower } from '..';
import { AdvisorEffective, AdvisorRoster, AdvisorTools } from '../roster';
import { advisorDraft, advisorReloadRequired, createAdvisorSettingsSession } from '../session';

function fixture(): AdvisorSettingsSnapshot {
  return {
    enabled: true, effectiveEnabled: false,
    layers: {
      user: { revision: 'u1', document: { instructions: '全局共享', advisors: [{ name: '继承审阅' }] } },
      project: { revision: 'p1', document: { maxNotesPerUpdate: 7, advisors: [{ name: '本项目审阅', tools: ['Read'],
        reviewInterval: 2, includeReasoning: false, scope: 'subagent', maxNotesPerUpdate: 3 }] } },
    },
    effective: [{ name: '继承审阅', source: 'user' }, { name: '本项目审阅', source: 'project' }],
    sharedInstructions: '全局共享',
  };
}

test('项目草稿不复制继承项，关闭总开关不丢草稿，空工具和未编辑的原生字段照常保存', async () => {
  const original = fixture();
  const calls: AdvisorSettingsChange[] = [];
  const session = createAdvisorSettingsSession(async change => {
    calls.push(change);
    if (change.type === 'advisor_toggle') return { ...original, enabled: change.enabled };
    if (change.type === 'advisor_save') return { ...original, enabled: false,
      layers: { ...original.layers, project: { revision: 'p2', document: change.document } } };
    return original;
  });
  await session.read();
  session.selectScope('project');
  session.edit(document => ({ ...document, advisors: document.advisors.map(entry => ({ ...entry, tools: [] })) }));
  await session.toggle(false);
  expect(session.getSnapshot().draft?.document.advisors[0]?.tools).toEqual([]);
  await session.save();
  expect(calls.at(-1)).toMatchObject({
    type: 'advisor_save', scope: 'project', revision: 'p1',
    document: { maxNotesPerUpdate: 7, advisors: [{ name: '本项目审阅', tools: [], reviewInterval: 2,
      includeReasoning: false, scope: 'subagent', maxNotesPerUpdate: 3 }] },
  });
  expect(session.getSnapshot().data?.layers.user.document).toEqual(original.layers.user.document);
});

test('写盘成功且部分热应用失败时保留回读，重读配置后仍可仅重试应用', async () => {
  let data = fixture();
  let writes = 0;
  let retries = 0;
  const session = createAdvisorSettingsSession(async change => {
    if (change.type === 'advisor_save') {
      writes++;
      data = { ...data, layers: { ...data.layers, user: { revision: 'u2', document: change.document } } };
      return { ...data, application: { applied: 1, failed: 2 } };
    }
    if (change.type === 'advisor_apply') {
      retries++;
      expect(change.scope).toBe('user');
      return { ...data, application: { applied: 2, failed: 0 } };
    }
    return data;
  });
  await session.read();
  expect(session.retry('user')).toBeUndefined();
  session.edit(document => ({ ...document, advisors: [] }));
  await session.save();
  expect(session.getSnapshot().draft).toBeUndefined();
  expect(session.getSnapshot().data?.layers.user.document.advisors).toEqual([]);
  expect(session.getSnapshot().data?.enabled).toBe(true);
  await session.read();
  expect(session.getSnapshot().failures.user?.failed).toBe(2);
  await session.retry('user');
  expect(session.getSnapshot().failures.user).toBeUndefined();
  expect({ writes, retries }).toEqual({ writes: 1, retries: 1 });
});

test('外部修改导致保存失败时保留草稿，但重新读回前禁止旧版本再次写入', async () => {
  let saves = 0;
  let data = fixture();
  const session = createAdvisorSettingsSession(async change => {
    if (change.type === 'advisor_save') {
      saves++;
      throw new Error('名册已被其他进程修改。');
    }
    return data;
  });
  await session.read();
  const edit = () => session.edit(document => ({ ...document, instructions: '未保存' }));
  edit();
  await session.save();
  expect(session.getSnapshot().draft?.document.instructions).toBe('未保存');
  expect(session.getSnapshot().error).toBe('名册已被其他进程修改。');
  expect(session.save()).toBeUndefined();
  expect(saves).toBe(1);
  data = { ...data, layers: { ...data.layers, user: { revision: 'u2', document: { advisors: [], instructions: '外部修改' } } } };
  await session.read();
  expect(session.getSnapshot().draft).toBeUndefined();
  expect(session.getSnapshot().data?.layers.user.document.instructions).toBe('外部修改');
});

test('切换总开关读到名册的新修订号时不自动把旧草稿变成新修订的提交', async () => {
  const data = fixture();
  const session = createAdvisorSettingsSession(async change => change.type === 'advisor_toggle'
    ? { ...data, enabled: false, layers: { ...data.layers, user: { revision: 'u2', document: { advisors: [] } } } }
    : data);
  await session.read();
  session.edit(document => ({ ...document, instructions: '未保存' }));
  await session.toggle(false);
  expect(advisorReloadRequired(session.getSnapshot())).toBe(true);
  expect(session.save()).toBeUndefined();
});

test('审阅间隔不允许部分输入、零或超出安全整数范围的值落盘', async () => {
  const data = fixture();
  const saved: number[] = [];
  const session = createAdvisorSettingsSession(async change => {
    if (change.type === 'advisor_save') saved.push(change.document.advisors[0]!.reviewInterval!);
    return data;
  });
  await session.read();
  for (const value of ['-', '0', '1.5', '9007199254740992', '4']) {
    session.edit(document => ({ ...document, advisors: document.advisors.map(entry => ({ ...entry, reviewInterval: value })) }));
    await session.save();
  }
  expect(saved).toEqual([4]);
});

test('项目编辑器单列原始条目，合并视图注明继承来源且保存值和会话值独立', () => {
  const data = fixture();
  const html = renderToStaticMarkup(<>
    <AdvisorPower data={data} toggle={() => {}} />
    <AdvisorRoster document={advisorDraft(data.layers.project.document)} scope="project" selected={0} locked={false}
      selectScope={() => {}} select={() => {}} add={() => {}} />
    <AdvisorEffective data={data} />
  </>);
  const entries: string[] = [];
  new HTMLRewriter().on('[data-advisor-roster] [data-advisor-entry]', { element(element) {
    entries.push(element.getAttribute('data-advisor-entry')!);
  } }).transform(html);
  expect(entries).toEqual(['本项目审阅']);
  expect(html).toContain('继承审阅 · 全局');
  expect(html).toContain('本项目审阅 · 当前项目');
  expect(html).toContain('data-advisor-saved-enabled="true"');
  expect(html).toContain('data-advisor-effective-enabled="false"');
});

test('未知工具目录不伪造选项，仍显示已有工具且明确区分清空和继承', () => {
  const render = (value?: string[]) => renderToStaticMarkup(<AdvisorTools value={value} change={() => {}} />);
  const existing = render(['Read']);
  expect(existing).toContain('type="checkbox"');
  expect(existing).toContain('Read');
  expect(existing).not.toContain('Write');
  expect(render([])).toContain('明确不使用任何工具');
  expect(render()).not.toContain('明确不使用任何工具');
});
