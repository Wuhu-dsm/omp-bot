/** 工作树变更期间，目录与子目录不能重新登记写者。 */
import { isAbsolute, relative, sep } from 'node:path';
import type { Preferences } from '../shared/desktop';

/** 使用平台路径语义，避免把相同前缀或另一个盘符误判为后代。 */
export function containsWorkspace(parent: string, cwd: string) {
  const rest = relative(parent, cwd);
  return !isAbsolute(rest) && rest !== '..' && !rest.startsWith(`..${sep}`);
}

/** 独立于内核的短操作锁，覆盖异步复核和 Git/会话实际提交之间的窗口。 */
export class WorktreeOperations {
  private readonly pending = new Set<string>();

  /** 登记和唤醒前检查，目录删除与会话写入不能交叠。 */
  assertAvailable(cwd: string) {
    for (const root of this.pending) if (containsWorkspace(root, cwd)) throw new Error('该工作树正在变更，请稍后重试');
  }

  /** 相互包含的两个目录不能同时开始变更。 */
  async run<T>(cwd: string, operation: () => Promise<T>): Promise<T> {
    this.assertAvailable(cwd);
    for (const root of this.pending) if (containsWorkspace(cwd, root)) throw new Error('子目录中的工作树正在变更');
    this.pending.add(cwd);
    try { return await operation(); }
    finally { this.pending.delete(cwd); }
  }
}

type PathPreferences = Pick<Preferences, 'pinned' | 'hidden' | 'unread' | 'titles'>;

/** 只有真实历史迁移完成后才能改变用户可见的路径键。 */
export function movedPreferences(prefs: PathPreferences, from: string, to: string): PathPreferences {
  const replace = (key: string) => key === from ? to : key;
  const titles = { ...prefs.titles };
  if (Object.hasOwn(titles, from)) {
    titles[to] = titles[from];
    delete titles[from];
  }
  return { titles, pinned: prefs.pinned.map(replace), hidden: prefs.hidden.map(replace), unread: prefs.unread.map(replace) };
}
