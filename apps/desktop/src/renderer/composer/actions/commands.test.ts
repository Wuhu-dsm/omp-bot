import { expect, test } from 'bun:test';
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
  expect(route('/任意扩展')).toBe(true);
  expect(route('/settings', true)).toBe(true);
  expect(route('/jobs')).toBe(true);
  expect(calls).toEqual(['model', 'providers', '桌面版未启用此命令。', '此命令不支持这些参数。', '未知命令，不会发送给模型。',
    '本机命令不能带附件，请先移除附件或编辑正文。', 'jobs', '当前没有可打开的目标。']);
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
