/** 桌面主进程认领一次性 Worker 成功创建的 Git 工作树。 */
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { WorktreeResult } from '@omp-bot/protocol';
import type { Repository } from '../shared/desktop';
import { atomicWriteFileSync } from './atomic-file';
import { git, identity, inventory, linkedWorktreeParent, verifyClean } from './worktrees/git';

const invalid = '不是本应用创建的工作树，或工作树的身份已变化';

/** 从已授权的工作目录管理同一仓库的工作树。 */
export class Worktrees {
  private readonly file: string;

  constructor(private readonly dataDir: string, private readonly occupied: (cwd: string) => Promise<boolean>) {
    this.file = join(dataDir, 'worktrees.json');
  }

  private read(): Map<string, string> {
    try {
      return new Map(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
      throw new Error('无法读取工作树归属记录', { cause: error });
    }
  }

  // 以同步的读改写提交一个小记录，避免并行创建覆盖彼此；不产生半份 JSON。
  private save(cwd: string, key?: string): void {
    const owned = this.read();
    if (key !== undefined) owned.set(cwd, key);
    else owned.delete(cwd);
    try {
      mkdirSync(this.dataDir, { recursive: true });
      atomicWriteFileSync(this.file, JSON.stringify([...owned]), 0o600);
    } catch (error) {
      throw new Error('无法保存工作树归属记录', { cause: error });
    }
  }

  /** 仅接收主进程验证后的 Worker 创建结果，不接受页面提交的认领。 */
  async remember(source: string, result: WorktreeResult): Promise<void> {
    const key = await identity(await inventory(source), result.cwd, result.branch);
    if (!key) throw new Error(invalid);
    this.save(result.cwd, key);
  }

  /** 只给 Git 实时身份仍与创建时一致的树提供管理入口。 */
  async describe(source: string, repo: Repository): Promise<Repository> {
    const owned = this.read();
    if (!repo.trees.some(tree => owned.has(tree.cwd))) return repo;
    const registered = await inventory(source);
    const trees = await Promise.all(repo.trees.map(async tree => {
      const key = owned.get(tree.cwd);
      return key && key === await identity(registered, tree.cwd, tree.name) ? { ...tree, managed: true } : tree;
    }));
    return { ...repo, trees };
  }

  private async verifyOwned(source: string, target: string, branch: string, owned: string): Promise<void> {
    const registered = await inventory(source);
    if (owned !== await identity(registered, target, branch)) throw new Error(invalid);
    if (registered.trees.get(target)?.blocked) throw new Error('工作树已锁定或登记已失效，无法移除');
  }

  /** 解析已链接工作树所属主仓库根目录；目录已清理时回退查本地归属登记。 */
  parentOf(cwd: string): string | undefined {
    const direct = linkedWorktreeParent(cwd);
    if (direct) return direct;
    try {
      const target = resolve(cwd);
      const owned = this.read();
      let record = owned.get(target);
      if (!record && process.platform === 'win32') {
        const lower = target.toLowerCase();
        for (const [key, value] of owned) if (key.toLowerCase() === lower) { record = value; break; }
      }
      if (!record) return;
      const parsed: unknown = JSON.parse(record);
      const common = Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : undefined;
      if (!common || basename(common).toLowerCase() !== '.git') return;
      const parent = dirname(common);
      return statSync(parent).isDirectory() ? parent : undefined;
    } catch {
      return;
    }
  }

  /** 移除无会话使用且没有本地内容的工作树，不删除它的分支。 */
  async remove(source: string, target: string, branch: string): Promise<void> {
    const owned = this.read().get(target);
    if (!owned) throw new Error(invalid);
    await this.verifyOwned(source, target, branch, owned);
    const fromTarget = relative(target, await realpath(source));
    if (!isAbsolute(fromTarget) && fromTarget !== '..' && !fromTarget.startsWith(`..${sep}`)) {
      throw new Error('无法移除当前项目所在的工作树');
    }
    if (await this.occupied(target)) throw new Error('工作树仍有会话占用，无法移除');
    await verifyClean(target);
    // 冷历史及磁盘检查都可能等待，最终还要确认记录仍指向同一个检出。
    await this.verifyOwned(source, target, branch, owned);
    try {
      await git(source, 'worktree', 'remove', '--', target);
    } catch (error) {
      throw new Error('Git 拒绝移除工作树，请刷新后检查工作树状态', { cause: error });
    }
    this.save(target);
  }
}
