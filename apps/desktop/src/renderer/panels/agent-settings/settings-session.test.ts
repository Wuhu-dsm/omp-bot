import { describe, expect, test } from 'bun:test';
import type { AgentSettingsChange, AgentSettingsSnapshot } from '@omp-bot/protocol';
import { createSettingsSession } from './settings-session';

const initial: AgentSettingsSnapshot = {
  agents: [], models: [],
  roles: [{ id: 'task', source: 'global', global: 'local/fast', resolved: 'local/fast', allowedModels: ['local/fast', 'local/deep'] }],
  projectAgentsPath: '/project/.omp/agents', userAgentsPath: '/profile/agents',
};

describe('模型与子代理设置', () => {
  test('清除项目角色绑定后只显示 SDK 回读结果，等待期间保留原绑定', async () => {
    const readback = Promise.withResolvers<AgentSettingsSnapshot>();
    const changes: AgentSettingsChange[] = [];
    const session = createSettingsSession(async change => {
      changes.push(change);
      if (change.type === 'read') return {
        ...initial, roles: [{ ...initial.roles[0]!, source: 'project', project: 'local/deep', resolved: 'local/deep' }],
      };
      return readback.promise;
    });
    await session.read();
    const updating = session.save({ type: 'role', role: 'task', scope: 'project', value: null });
    expect(session.getSnapshot().data?.roles[0]?.resolved).toBe('local/deep');
    readback.resolve(initial);
    await updating;
    expect(changes).toEqual([{ type: 'read' }, { type: 'role', role: 'task', scope: 'project', value: null }]);
    expect(session.getSnapshot().data?.roles[0]).toMatchObject({ source: 'global', resolved: 'local/fast' });
  });
  test('显式生成可取消，两次草稿均不保存定义，取消后的迟到结果不会生效', async () => {
    const draft = { identifier: 'test-reviewer', whenToUse: '检查回归', systemPrompt: '只审查变更。' };
    const pending = Promise.withResolvers<{ draft: typeof draft }>();
    const changes: AgentSettingsChange[] = [];
    const session = createSettingsSession(async change => {
      changes.push(change);
      if (change.type === 'generate') return change.description === '旧描述' ? pending.promise : { draft };
      return initial;
    });
    await session.read();
    const canceled = session.generate('旧描述');
    session.cancelGeneration();
    expect(await session.generate('检查测试')).toEqual(draft);
    pending.resolve({ draft: { ...draft, identifier: 'discard-me' } });
    expect(await canceled).toBeUndefined();
    expect(session.getSnapshot().data?.agents).toEqual([]);
    expect(changes).toEqual([
      { type: 'read' }, { type: 'generate', description: '旧描述' }, { type: 'generate', description: '检查测试' },
    ]);
  });
  test('删除已写入但发现失败时保留失败原因并禁止重复删除，重新读取后显示同名回退', async () => {
    const project = {
      name: 'test-reviewer', source: 'project', description: '项目定义', disabled: false, patterns: [], defaultPatterns: [],
      definition: { revision: 'selected-version', path: '/project/.omp/agents/test-reviewer.md', fallback: 'user' },
    } as const;
    const global = { ...project, source: 'user', description: '全局定义', definition: undefined } as const;
    const changes: AgentSettingsChange[] = [];
    let removed = false;
    const session = createSettingsSession(async change => {
      changes.push(change);
      if (change.type === 'delete') {
        removed = true;
        throw new Error('原文件已变更，但重新发现失败。请关闭编辑并重新读取。');
      }
      return { ...initial, agents: [removed ? global : project] };
    });
    await session.read();
    const deletion = { type: 'delete', name: project.name, scope: project.source, revision: project.definition.revision } as const;
    expect(await session.save(deletion)).toBe(false);
    expect(session.getSnapshot().error).toContain('重新发现失败');
    expect(await session.save(deletion)).toBe(false);
    expect(changes).toEqual([{ type: 'read' }, deletion]);
    await session.read();
    expect(session.getSnapshot().data?.agents[0]).toMatchObject({ name: project.name, source: 'user' });
  });
  test('读取、保存和生成只展示桌面已翻译的错误原因，不露出传输错误码', async () => {
    let reads = 0;
    const session = createSettingsSession(async change => {
      if (change.type === 'read' && reads++ > 0) throw new Error('Unexpected IPC payload');
      const details = {
        read: '请先添加该工作区',
        toggle: '未找到可修改的子代理。',
        generate: '未能生成草稿，请检查可用模型与连接。',
      };
      if (change.type === 'read' || change.type === 'toggle' || change.type === 'generate') {
        throw new Error(`DESKTOP_ERROR: ${details[change.type]}`);
      }
      throw new Error('Unexpected IPC payload');
    });
    expect(await session.read()).toBe(false);
    expect(session.getSnapshot().error).toBe('请先添加该工作区');
    expect(await session.save({ type: 'toggle', name: 'scout', disabled: true })).toBe(false);
    expect(session.getSnapshot().error).toBe('未找到可修改的子代理。');
    expect(await session.generate('检查测试')).toBeUndefined();
    expect(session.getSnapshot().error).toBe('未能生成草稿，请检查可用模型与连接。');
    expect(await session.read()).toBe(false);
    expect(session.getSnapshot().error).toBe('未能完成设置操作，请重新读取后再试。');
  });

  test('并发修改发生后保留所选定义，显式重新读取而不是重用过期版本', async () => {
    const saved = {
      name: 'test-reviewer', source: 'project', description: '原用途', disabled: false, patterns: [], defaultPatterns: [],
      definition: { path: '/project/.omp/agents/test-reviewer.md', revision: 'first' },
    } as const;
    const seen: AgentSettingsChange[] = [];
    const session = createSettingsSession(async change => {
      seen.push(change);
      if (change.type === 'edit') throw new Error('DESKTOP_ERROR: 子代理定义已变化，请刷新后重试。');
      const latest = seen.length === 1 ? saved : { ...saved, description: '外部用途', definition: { ...saved.definition, revision: 'second' } };
      return { ...initial, agents: [latest] };
    });
    await session.read();
    const change = { type: 'edit', name: saved.name, scope: saved.source, revision: 'first',
      whenToUse: '本地编辑内容', systemPrompt: '保留这份提示词。' } as const;
    expect(await session.save(change)).toBe(false);
    expect(session.getSnapshot().data?.agents[0]?.description).toBe('原用途');
    expect(session.getSnapshot().error).toBe('子代理定义已变化，请刷新后重试。');
    expect(await session.save(change)).toBe(false);
    expect(seen).toEqual([{ type: 'read' }, change]);
    await session.read();
    expect(session.getSnapshot().data?.agents[0]?.description).toBe('外部用途');
  });
});
