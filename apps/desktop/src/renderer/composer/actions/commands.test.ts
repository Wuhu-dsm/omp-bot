import { expect, spyOn, test } from 'bun:test';
import type { SessionScheduleCancelParams } from '@omp-bot/protocol';
import { message } from '../../components/ui';
import type { Chat, Draft, Workbench } from '../../model';
import { bindSubmit } from '../../runtime/submit';
import { fileCompletion, insertFile } from './tokens';
import { lookupSlash, slashCompletions } from './catalog';
import { routeSlashCommand } from './routing';
import { requestFileMatches } from './file-matches';
import { cropImageAnchors, sendInput } from '../../runtime/input';

test('斜杠识别真实别名、无效参数拦截，并只向桌面提交已审定的导航动作', () => {
  const calls: string[] = [];
  const route = (text: string, attached = false) => routeSlashCommand(text, attached, {
    open: action => { calls.push(action); return action !== 'jobs'; },
    warn: reason => calls.push(reason),
  });
  expect(route('请解释 /models')).toBe(false);
  expect(route('  /models')).toBe(true);
  expect(route('/providers:providers')).toBe(true);
  expect(route('/force: 请转发')).toBe(true);
  expect(route('/models nope')).toBe(true);
  expect(route('/rename')).toBe(true);
  expect(route('/任意扩展')).toBe(true);
  expect(route('/settings', true)).toBe(true);
  expect(route('/jobs')).toBe(true);
  expect(calls).toEqual(['model', 'providers', '桌面版未启用此命令。', '此命令不支持这些参数。', '请在命令后输入新的会话名称。',
    '未知命令，不会发送给模型。', '本机命令不能带附件，请先移除附件或编辑正文。', 'jobs', '当前没有可打开的目标。']);
  expect(lookupSlash('force:')?.name).toBe('force');
  expect(slashCompletions('providers').map(row => row.name)).toEqual(['setup']);
  expect(slashCompletions('settings').map(row => row.tuiOnly)).toEqual([true]);
});

test('发送修剪正文或引导命令时仍把边界图片夹在原文字之间', () => {
  const text = ' 甲🙂乙 ';
  const imageAnchors = [0, 4, 6].map((offset, index) => ({ assetId: `图${index}`, offset }));
  const files = imageAnchors.map(({ assetId: id }) => ({ id, name: '图', kind: 'image' as const }));
  const sent = sendInput({ text, files, imageAnchors, choices: {}, permission: 'yolo' });
  expect(sent.message).toBe('甲🙂乙');
  expect(sent.imageAnchors?.map(row => row.offset)).toEqual([0, 3, 4]);

  const command = '  /guided-goal:  甲🙂乙  ';
  const from = command.indexOf('甲');
  const anchors = [0, from + 3, command.length].map((offset, index) => ({ assetId: `图${index}`, offset }));
  const calls: unknown[] = [];
  const handled = routeSlashCommand(command, true, {
    open: (action, argument, offset) => {
      calls.push([action, argument, cropImageAnchors(anchors, offset, argument.length)?.map(item => item.offset)]);
      return true;
    },
    warn: reason => { throw new Error(reason); },
  });
  expect(handled).toBe(true);
  expect(calls).toEqual([['guidedGoal', '甲🙂乙', [0, 3, 4]]]);
});

test('工作树命令和长别名只调用本地目标，不允许跨行夹带正文', () => {
  const selections: string[] = [];
  for (const command of ['/wt', '/worktree wt/中文', '/wt wt/a\n正文']) {
    expect(routeSlashCommand(command, false, {
      open: (name, argument) => { selections.push(`${name}:${argument}`); return true; },
      warn: text => selections.push(text),
    })).toBe(true);
  }
  expect(selections).toEqual(['worktrees:', 'worktrees:wt/中文', '此命令不支持这些参数。']);
});

test('提交无效取消时保留草稿与定时列表，不排队；只有新增正文可跨行', () => {
  const schedules = [3, 4].map(id => ({ id, text: `任务 ${id}`, dueAt: 10_000, createdAt: 1 }));
  const model = { provider: 'test', id: 'model', name: '测试模型', reasoning: false, efforts: [], speeds: [], contextWindow: 10_000 };
  const draft: Draft = { text: '', files: [], choices: {}, permission: 'yolo', model };
  const chat: Chat = {
    id: 'active', name: '项目', cwd: '/project', title: '测试会话', pinned: false, updated: 1,
    draft, turns: [], requests: [], queue: [], running: true, paused: false, schedules,
  };
  const additions: Array<[string, string]> = [];
  const prompts: string[] = [];
  const state = {
    active: chat.id, chats: [chat], models: [model], prefs: { mode: 'steer' },
    edit: (patch: Partial<Draft>) => { chat.draft = { ...chat.draft, ...patch }; },
    scheduleAdd: async (when: string, text: string) => { additions.push([when, text]); },
    scheduleCancel: async (params: SessionScheduleCancelParams) => {
      chat.schedules = params.all ? [] : chat.schedules?.filter(item => item.id !== params.id);
    },
  } as unknown as Workbench;
  const submit = bindSubmit({
    get: () => state, set: () => {}, change: (_id, patch) => Object.assign(chat, patch),
    start: async (_id, sent) => { prompts.push(sent.text); },
    remember: () => {}, firstSend: async () => {}, narrow: { matches: false } as MediaQueryList,
  });
  const send = (text: string) => {
    chat.draft = { ...draft, text, selection: [text.length, text.length, 'none'] };
    submit();
  };
  const warn = spyOn(message, 'warning').mockReturnValue(1);
  try {
    const invalid = [
      '/schedule cancel', '/schedule cancel nope', '/schedule cancel 0', '/schedule cancel -3',
      '/schedule cancel 3.0', '/schedule cancel #', '/schedule cancel 0x3', '/schedule cancel 3e0',
      '/schedule cancel 9007199254740992', '/schedule cancel 3 4', '/schedule cancel 3 all',
      '/schedule cancel all 3', '/schedule cancel\nall', '/schedule cancel 3\n4',
      '/schedule\ncancel all', '/schedule cancel all\n', '/schedule list\n说明', '/schedule\n30m 提示',
    ];
    for (const text of invalid) {
      send(text);
      expect(chat.draft).toEqual({ ...draft, text, selection: [text.length, text.length, 'none'] });
      expect(chat.schedules).toEqual(schedules);
    }
    expect(warn).toHaveBeenCalledTimes(invalid.length);
    expect(additions).toEqual([]);
    expect(prompts).toEqual([]);
    expect(chat.queue).toEqual([]);

    for (const target of ['3', '#3']) {
      chat.schedules = schedules;
      send(`/schedule cancel ${target}`);
      expect(chat.schedules).toEqual([schedules[1]]);
      expect(chat.draft.text).toBe('');
    }
    send('/schedule cancel all');
    expect(chat.schedules).toEqual([]);
    expect(chat.draft.text).toBe('');

    send('/schedule 30m\n第一行\r\n第二行');
    expect(additions).toEqual([['30m', '第一行\r\n第二行']]);
    expect(chat.draft.text).toBe('');
  } finally {
    warn.mockRestore();
  }
});

test('冷补全保留光标前后文字，兼容空格、中文及选区', () => {
  const draft = '请看 @子 目录 以及后文';
  const at = draft.indexOf(' 以及');
  const token = fileCompletion(draft, at, at)!;
  expect(token.query).toBe('子 目录');
  expect(insertFile(draft, token, '子 目录/设计 稿.md')).toEqual({
    text: '请看 @"子 目录/设计 稿.md" 以及后文', caret: '请看 @"子 目录/设计 稿.md"'.length,
  });
  const quoted = '请看 @"子 目录"，再总结';
  const selected = quoted.indexOf('"，');
  expect(insertFile(quoted, fileCompletion(quoted, selected, selected)!, '子 目录/a.md').text)
    .toBe('请看 @"子 目录/a.md"，再总结');
  expect(fileCompletion('name@example.test', 17, 17)).toBeUndefined();
  expect(fileCompletion(draft, at - 1, at)).toBeUndefined();
  expect(fileCompletion('先前 @a\n后文', 9, 9)).toBeUndefined();
});

test('旧工作区的迟到结果不能接管新范围的文件建议', async () => {
  let late!: (paths: string[]) => void;
  let current!: (paths: string[]) => void;
  const first = new Promise<string[]>(resolve => { late = resolve; });
  const second = new Promise<string[]>(resolve => { current = resolve; });
  const displayed: Array<readonly string[] | undefined> = [];
  const leave = requestFileMatches(() => first, paths => displayed.push(paths));
  leave();
  requestFileMatches(() => second, paths => displayed.push(paths));
  current(['对照 目录/设计 乙.txt']);
  await second;
  late(['主项目/设计 甲.txt']);
  await first;
  expect(displayed).toEqual([['对照 目录/设计 乙.txt']]);
});

test('/plan 与 /plan-review 斜杠命令支持首句参数、精确前缀排序且无参数冲突', () => {
  const calls: string[] = [];
  const route = (text: string) => routeSlashCommand(text, false, {
    open: (action, argument) => { calls.push(`${action}:${argument ?? ''}`); return true; },
    warn: reason => calls.push(`warn:${reason}`),
  });
  expect(route('/plan')).toBe(true);
  expect(route('/plan 重构冷读索引')).toBe(true);
  expect(route('/plan-review')).toBe(true);
  expect(route('/plan-review extra')).toBe(true);
  expect(calls).toEqual(['plan:', 'plan:重构冷读索引', 'planReview:', 'warn:此命令不支持这些参数。']);
  expect(slashCompletions('p')[0]?.name).toBe('plan');
  expect(slashCompletions('plan').map(item => item.name)).toEqual(['plan', 'plan-review']);
});
