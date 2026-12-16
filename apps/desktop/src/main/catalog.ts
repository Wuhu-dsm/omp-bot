/** 冷目录只投影允许公开的字段，不把模型配置或认证对象送入页面。 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import type { ModelSummary } from '@omp-bot/protocol';
import type { Repository } from '../shared/desktop';

interface CatalogModel extends ModelSummary {
  /** SDK 目录中的模型用途，旧聊天条目未标明。 */
  kind?: string;
  /** 可覆盖供应商默认接口。 */
  api?: string;
}

interface Provider {
  /** 用户显式配置的模型。 */
  models?: CatalogModel[];
}

/** 合并已配置提供商的最近缓存及显式条目，绝不触发在线刷新。 */
export function coldModels(agentDir: string): ModelSummary[] {
  const config = join(agentDir, 'models.yml');
  if (!existsSync(config)) return [];
  const providers: Record<string, Provider> = parse(readFileSync(config, 'utf8'))?.providers ?? {};
  const cache = join(agentDir, 'models.db');
  const db = existsSync(cache) ? new DatabaseSync(cache, { readOnly: true }) : undefined;
  try {
    const latest = db?.prepare(`SELECT models FROM model_cache WHERE provider_id = ? OR instr(provider_id, ? || ':') = 1
      ORDER BY updated_at DESC LIMIT 1`);
    const models = new Map<string, ModelSummary>();
    for (const [provider, config] of Object.entries(providers)) {
      const row = latest?.get(provider, provider);
      const cached: CatalogModel[] = row ? JSON.parse(String(row.models)) : [];
      for (const m of cached.concat(config.models ?? [])) {
        const key = `${provider}/${m.id}`;
        // 图片模型由 SDK 的 image 角色挑选，不能当成首轮对话模型。
        if (m.kind === 'image' || m.api === 'openai-images') {
          models.delete(key);
          continue;
        }
        const prior = models.get(key);
        models.set(key, {
          provider, id: m.id, name: m.name || prior?.name || m.id,
          reasoning: m.reasoning ?? prior?.reasoning ?? false,
          contextWindow: m.contextWindow ?? prior?.contextWindow ?? 0,
        });
      }
    }
    return [...models.values()];
  } finally {
    db?.close();
  }
}

const execute = promisify(execFile);
/** 只查询本地引用和已存在的工作树。不接收来自页面的命令或参数。 */
export async function repository(cwd: string): Promise<Repository | null> {
  if (!existsSync(join(cwd, '.git'))) return null;
  const git = async (...args: string[]) => (await execute('git', args, { cwd, windowsHide: true })).stdout.trim();
  const [branch, refs, list] = await Promise.all([
    git('branch', '--show-current'), git('for-each-ref', '--format=%(refname:short)', 'refs/heads'),
    git('-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain'),
  ]);
  const head = branch || await git('rev-parse', '--short', 'HEAD');
  const trees = list.split(/\r?\n\r?\n/).flatMap(block => {
    const folder = /^worktree (.+)$/m.exec(block)?.[1];
    if (!folder || resolve(folder) === cwd) return [];
    return [{ name: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] || basename(folder), cwd: resolve(folder) }];
  });
  return { head, branches: [head, ...refs.split(/\r?\n/).filter(ref => ref && ref !== head)], trees };
}
