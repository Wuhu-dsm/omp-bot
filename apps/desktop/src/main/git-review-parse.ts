/** Git 差异解析、路径校验、仓库探测与本地未跟踪文件安全计数辅助模块。 */
import { execFile } from 'node:child_process';
import { lstat, open, readFile, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { GitFileStatus, GitStagingState } from '../shared/git-review';
import { git } from './worktrees/git';

const execute = promisify(execFile);
const repositoryOverrides = /^(?:GIT_DIR|GIT_COMMON_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_NAMESPACE|GIT_OBJECT_DIRECTORY|GIT_ALTERNATE_OBJECT_DIRECTORIES|GIT_CONFIG|GIT_CONFIG_PARAMETERS|GIT_CONFIG_COUNT|GIT_CEILING_DIRECTORIES|GIT_PREFIX|GIT_QUARANTINE_PATH|GIT_IMPLICIT_WORK_TREE|GIT_SUPER_PREFIX|GIT_SHALLOW_FILE|GIT_GRAFT_FILE|GIT_NO_REPLACE_OBJECTS|GIT_REPLACE_REF_BASE)$/i;
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !repositoryOverrides.test(name)));

/** 单文件文本对比上限（512 KiB），超出则返回 too_large 退化提示。 */
export const MAX_DIFF_FILE_BYTES = 512 * 1024;
/** 未跟踪文件行数统计上限（2 MiB），避免大产物文件拖慢汇总。 */
const MAX_UNTRACKED_SCAN_BYTES = 2 * 1024 * 1024;
/** 一次汇总最多主动扫描的未跟踪文件数。 */
export const MAX_UNTRACKED_SCAN_COUNT = 500;
const BINARY_PROBE_BYTES = 8192;
const SAFE_REF_PATTERN = /^[A-Za-z0-9._/@][A-Za-z0-9._/@-]{0,200}$/;

/** 仓库探测结果，供摘要与单文件读取复用。 */
export interface RepoProbe {
  /** 仓库根目录绝对路径。 */
  root: string;
  /** 规范化后的物理根路径。 */
  realRoot: string;
  /** 当前工作树目录简称。 */
  worktreeName: string;
  /** 是否为独立链接工作树（`.git` 为指针文件）。 */
  isLinkedWorktree: boolean;
  /** 当前分支或游离提交短名。 */
  head?: string;
  /** 是否处于游离 HEAD 状态。 */
  detached: boolean;
  /** 尚无首个提交。 */
  unborn: boolean;
  /** 候选对比基线分支。 */
  baseCandidates: string[];
}

/** 单个路径的增删行数或二进制标记。 */
export interface NumstatEntry {
  /** 新增行数。 */
  added?: number;
  /** 删除行数。 */
  removed?: number;
  /** 二进制文件标记。 */
  binary?: true;
}

/** 以 Buffer 模式只读执行 Git 命令，供 git show 读取原始字节。 */
export async function gitBytes(cwd: string, ...args: string[]): Promise<Buffer> {
  const { stdout } = await execute('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd, env: gitEnv, windowsHide: true, timeout: 30_000, maxBuffer: MAX_DIFF_FILE_BYTES * 2, encoding: 'buffer',
  });
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
}

/** 校验用户传入或解析得到的分支/引用名，拦截选项注入与异常语法。 */
export function isValidRefName(ref: string): boolean {
  return Boolean(ref) && !ref.startsWith('-') && !ref.includes('..') && !ref.includes('@{') && SAFE_REF_PATTERN.test(ref);
}

/** 校验目标绝对路径严格位于指定根目录之内。 */
export function insideRoot(root: string, target: string): boolean {
  const rel = process.platform === 'win32'
    ? relative(root.toLowerCase(), target.toLowerCase())
    : relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/** 严格校验相对仓库路径，拒绝选项注入、绝对路径与越界遍历。 */
export function validateRelPath(root: string, rawPath: string): {
  /** 规范化 POSIX 相对路径。 */ rel: string;
  /** 仓库内绝对路径。 */ abs: string;
} {
  if (typeof rawPath !== 'string' || !rawPath || rawPath.startsWith('-') || /[\x00-\x1f\x7f]/.test(rawPath)) {
    throw new Error('文件路径无效');
  }
  const normalized = rawPath.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error('仅允许读取仓库内相对路径');
  }
  const segments = normalized.split('/');
  if (segments.some(part => !part || part === '.' || part === '..')) {
    throw new Error('路径包含非法目录段');
  }
  const abs = resolve(root, ...segments);
  if (!insideRoot(root, abs)) throw new Error('路径越出仓库范围');
  return { rel: segments.join('/'), abs };
}

/** 探测目录是否为 Git 仓库并收集当前 HEAD 与候选对比基线分支。 */
export async function probeRepo(cwd: string): Promise<RepoProbe | null> {
  let root: string;
  try {
    root = (await git(cwd, 'rev-parse', '--path-format=absolute', '--show-toplevel')).replace(/\r?\n$/, '');
  } catch {
    return null;
  }
  if (!root) return null;
  const realRoot = await realpath(root).catch(() => root);
  const worktreeName = basename(root);
  const isLinkedWorktree = await lstat(join(root, '.git')).then(stat => stat.isFile()).catch(() => false);
  let head: string | undefined;
  let detached = false;
  try {
    head = (await git(root, 'symbolic-ref', '--quiet', '--short', 'HEAD')).trim() || undefined;
  } catch {
    head = await git(root, 'rev-parse', '--short', 'HEAD').then(v => v.trim() || undefined).catch(() => undefined);
    detached = Boolean(head);
  }
  const unborn = await git(root, 'rev-parse', '--verify', '--quiet', 'HEAD').then(() => false).catch(() => true);

  const candidates: string[] = [];
  const push = (ref: string | undefined) => {
    if (!ref || ref === head || candidates.includes(ref) || !isValidRefName(ref)) return;
    candidates.push(ref);
  };
  if (!unborn) {
    const upstream = await git(root, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}')
      .then(v => v.trim()).catch(() => '');
    push(upstream);
    const localRaw = await git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').catch(() => '');
    const remoteRaw = await git(root, 'for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin').catch(() => '');
    const locals = localRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const remotes = remoteRaw.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.endsWith('/HEAD'));
    for (const ref of ['dev', 'main', 'master', 'origin/dev', 'origin/main', 'origin/master']) {
      if (locals.includes(ref) || remotes.includes(ref)) push(ref);
    }
    for (const ref of [...locals, ...remotes]) {
      if (candidates.length >= 32) break;
      push(ref);
    }
  }
  return { root, realRoot, worktreeName, isLinkedWorktree, head, detached, unborn, baseCandidates: candidates };
}

/** 计算指定基线引用与 HEAD 的合并基点。 */
export async function resolveMergeBase(root: string, ref: string): Promise<{
  /** 生效基线名。 */ ref: string;
  /** 合并基点完整提交哈希。 */ mergeBase: string;
} | undefined> {
  if (!isValidRefName(ref)) return undefined;
  const verified = await git(root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`).then(() => true).catch(() => false);
  if (!verified) return undefined;
  const mergeBase = (await git(root, 'merge-base', ref, 'HEAD').catch(() => '')).trim();
  return mergeBase ? { ref, mergeBase } : undefined;
}

/** 解析 git diff --numstat -z（兼容 -M 重命名的双路径空字段格式）。 */
export function parseNumstatZ(raw: string): Map<string, NumstatEntry> {
  const map = new Map<string, NumstatEntry>();
  const tokens = raw.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    const firstTab = token.indexOf('\t');
    const secondTab = firstTab >= 0 ? token.indexOf('\t', firstTab + 1) : -1;
    if (firstTab < 0 || secondTab < 0) continue;
    const addRaw = token.slice(0, firstTab);
    const delRaw = token.slice(firstTab + 1, secondTab);
    let targetPath = token.slice(secondTab + 1);
    if (targetPath === '') {
      i += 2;
      targetPath = tokens[i] ?? '';
    }
    if (!targetPath) continue;
    if (addRaw === '-' || delRaw === '-') {
      map.set(targetPath, { binary: true });
    } else {
      const added = Number(addRaw);
      const removed = Number(delRaw);
      if (Number.isSafeInteger(added) && Number.isSafeInteger(removed)) map.set(targetPath, { added, removed });
    }
  }
  return map;
}

/** 扫描未跟踪或新建磁盘文件的行数与二进制特征，拦截符号链接越界。 */
export async function scanLocalFileStats(root: string, realRoot: string, rel: string): Promise<NumstatEntry> {
  try {
    const { abs } = validateRelPath(root, rel);
    const info = await lstat(abs);
    if (info.isSymbolicLink()) {
      const real = await realpath(abs);
      if (!insideRoot(realRoot, real)) return {};
    }
    if (!info.isFile()) return {};
    if (info.size === 0) return { added: 0, removed: 0 };
    if (info.size > MAX_UNTRACKED_SCAN_BYTES) {
      const handle = await open(abs, 'r');
      try {
        const probe = Buffer.allocUnsafe(Math.min(info.size, BINARY_PROBE_BYTES));
        const { bytesRead } = await handle.read(probe, 0, probe.length, 0);
        return probe.subarray(0, bytesRead).includes(0) ? { binary: true } : {};
      } finally {
        await handle.close();
      }
    }
    const buf = await readFile(abs);
    if (buf.includes(0)) return { binary: true };
    let newlines = 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) newlines++;
    return { added: buf[buf.length - 1] === 10 ? newlines : newlines + 1, removed: 0 };
  } catch {
    return {};
  }
}

/** 将 git status --porcelain=v1 的两字符状态码映射为语义状态与暂存分布。 */
export function classifyPorcelain(x: string, y: string): {
  /** 文件变更状态。 */ status: GitFileStatus;
  /** 暂存区/工作区分布。 */ staging: GitStagingState;
} {
  if (x === '?' && y === '?') return { status: 'untracked', staging: 'untracked' };
  const conflicted = x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D');
  const staged = x !== ' ' && x !== '?';
  const unstaged = y !== ' ' && y !== '?';
  const staging: GitStagingState = staged && unstaged ? 'partial' : staged ? 'staged' : 'unstaged';
  if (conflicted) return { status: 'conflicted', staging };
  if (x === 'R' || y === 'R') return { status: 'renamed', staging };
  if (x === 'D' || y === 'D') return { status: 'deleted', staging };
  if (x === 'A' || y === 'A') return { status: 'added', staging };
  return { status: 'modified', staging };
}

/** 将 git diff --name-status 的状态字母映射为统一变更状态。 */
export function mapNameStatusCode(code: string): GitFileStatus {
  const lead = code[0];
  if (lead === 'A') return 'added';
  if (lead === 'D') return 'deleted';
  if (lead === 'R' || lead === 'C') return 'renamed';
  if (lead === 'U') return 'conflicted';
  return 'modified';
}
