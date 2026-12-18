/** 主进程只读 Git 差异服务：不执行任何写操作，不唤醒 Worker，严格校验路径与引用。 */
import { lstat, readFile, realpath } from 'node:fs/promises';
import type { GitDiffFileItem, GitDiffScope, GitFileDiffDetail, GitFileStatus, GitReviewSummary } from '../shared/git-review';
import { git } from './worktrees/git';
import {
  classifyPorcelain, gitBytes, insideRoot, isValidRefName, mapNameStatusCode, MAX_DIFF_FILE_BYTES,
  MAX_UNTRACKED_SCAN_COUNT, parseNumstatZ, probeRepo, resolveMergeBase, scanLocalFileStats, validateRelPath,
  type RepoProbe,
} from './git-review-parse';

const utf8Fatal = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

async function readUncommitted(probe: RepoProbe): Promise<GitDiffFileItem[]> {
  const statusRaw = await git(probe.root, '-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-z', '-uall');
  const numstatRaw = probe.unborn
    ? await git(probe.root, '-c', 'core.quotepath=false', 'diff', '--cached', '--numstat', '-z').catch(() => '')
    : await git(probe.root, '-c', 'core.quotepath=false', 'diff', 'HEAD', '--numstat', '-M', '-z').catch(() => '');
  const stats = parseNumstatZ(numstatRaw);

  const items: GitDiffFileItem[] = [];
  const tokens = statusRaw.split('\0');
  let scannedUntracked = 0;
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);
    let oldPath: string | undefined;
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') oldPath = tokens[++i];
    if (!filePath || filePath.endsWith('/')) continue;
    const { status, staging } = classifyPorcelain(x, y);
    let stat = stats.get(filePath);
    if ((probe.unborn && status !== 'deleted') || (!stat && status === 'untracked')) {
      if (scannedUntracked < MAX_UNTRACKED_SCAN_COUNT) {
        scannedUntracked++;
        stat = await scanLocalFileStats(probe.root, probe.realRoot, filePath);
      }
    }
    items.push({
      path: filePath,
      ...(oldPath && { oldPath }),
      status,
      staging,
      ...(stat?.binary ? { binary: true } : stat?.added !== undefined && stat?.removed !== undefined
        ? { added: stat.added, removed: stat.removed } : {}),
    });
  }
  return items;
}

async function readBranch(probe: RepoProbe, requestedBase?: string): Promise<{
  baseRef?: string;
  mergeBase?: string;
  files: GitDiffFileItem[];
}> {
  if (probe.unborn) return { files: [] };
  const candidate = requestedBase && isValidRefName(requestedBase) ? requestedBase : probe.baseCandidates[0];
  if (!candidate) return { files: [] };
  const resolved = await resolveMergeBase(probe.root, candidate);
  if (!resolved) return { baseRef: candidate, files: [] };

  const [numstatRaw, nameStatusRaw, untrackedRaw] = await Promise.all([
    git(probe.root, '-c', 'core.quotepath=false', 'diff', '--numstat', '-M', '-z', resolved.mergeBase).catch(() => ''),
    git(probe.root, '-c', 'core.quotepath=false', 'diff', '--name-status', '-M', '-z', resolved.mergeBase).catch(() => ''),
    git(probe.root, '-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z').catch(() => ''),
  ]);
  const stats = parseNumstatZ(numstatRaw);
  const files: GitDiffFileItem[] = [];
  const seen = new Set<string>();

  const tokens = nameStatusRaw.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const code = tokens[i];
    if (!code) continue;
    const isRename = code[0] === 'R' || code[0] === 'C';
    const firstPath = tokens[++i];
    const targetPath = isRename ? tokens[++i] : firstPath;
    if (!targetPath) continue;
    seen.add(targetPath);
    const stat = stats.get(targetPath);
    files.push({
      path: targetPath,
      ...(isRename && firstPath ? { oldPath: firstPath } : {}),
      status: mapNameStatusCode(code),
      ...(stat?.binary ? { binary: true } : stat?.added !== undefined && stat?.removed !== undefined
        ? { added: stat.added, removed: stat.removed } : {}),
    });
  }

  let scannedUntracked = 0;
  for (const rel of untrackedRaw.split('\0')) {
    if (!rel || seen.has(rel)) continue;
    seen.add(rel);
    const stat = scannedUntracked < MAX_UNTRACKED_SCAN_COUNT
      ? (scannedUntracked++, await scanLocalFileStats(probe.root, probe.realRoot, rel))
      : undefined;
    files.push({
      path: rel,
      status: 'untracked',
      ...(stat?.binary ? { binary: true } : stat?.added !== undefined && stat?.removed !== undefined
        ? { added: stat.added, removed: stat.removed } : {}),
    });
  }
  return { baseRef: resolved.ref, mergeBase: resolved.mergeBase.slice(0, 10), files };
}

/** 读取指定工作区的实时只读 Git 改动摘要（非 Git 目录返回 isRepo: false）。 */
export async function readGitReviewSummary(
  cwd: string,
  scope: GitDiffScope = 'uncommitted',
  baseRef?: string,
): Promise<GitReviewSummary> {
  const sampledAt = Date.now();
  const mode: GitDiffScope = scope === 'branch' ? 'branch' : 'uncommitted';
  const probe = await probeRepo(cwd);
  if (!probe) {
    return { isRepo: false, scope: mode, baseCandidates: [], files: [], totals: { added: 0, removed: 0 }, sampledAt };
  }

  let files: GitDiffFileItem[];
  let activeBaseRef: string | undefined;
  let mergeBase: string | undefined;
  if (mode === 'branch') {
    const result = await readBranch(probe, baseRef);
    files = result.files;
    activeBaseRef = result.baseRef;
    mergeBase = result.mergeBase;
  } else {
    files = await readUncommitted(probe);
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  let added = 0;
  let removed = 0;
  for (const file of files) {
    if (!file.binary && file.added !== undefined && file.removed !== undefined) {
      added += file.added;
      removed += file.removed;
    }
  }
  return {
    isRepo: true,
    repoRoot: probe.root,
    worktreeName: probe.worktreeName,
    isLinkedWorktree: probe.isLinkedWorktree,
    head: probe.head,
    ...(probe.detached && { detached: true }),
    ...(probe.unborn && { unborn: true }),
    scope: mode,
    ...(activeBaseRef && { baseRef: activeBaseRef }),
    ...(mergeBase && { mergeBase }),
    baseCandidates: probe.baseCandidates,
    files,
    totals: { added, removed },
    sampledAt,
  };
}

/** 按需读取单个 Git 改动文件的前后纯文本快照，严格拦截越界路径、符号链接逃逸与大文件/二进制。 */
export async function readGitFileDiff(
  cwd: string,
  relPath: string,
  scope: GitDiffScope = 'uncommitted',
  baseRef?: string,
  oldRelPath?: string,
): Promise<GitFileDiffDetail> {
  const probe = await probeRepo(cwd);
  if (!probe) throw new Error('当前工作区不是有效的 Git 仓库');
  const target = validateRelPath(probe.root, relPath);
  const previous = oldRelPath ? validateRelPath(probe.root, oldRelPath) : target;

  let ref: string | null = null;
  if (scope === 'branch') {
    if (!probe.unborn) {
      const candidate = baseRef && isValidRefName(baseRef) ? baseRef : probe.baseCandidates[0];
      const resolved = candidate ? await resolveMergeBase(probe.root, candidate) : undefined;
      ref = resolved?.mergeBase ?? null;
    }
  } else if (!probe.unborn) {
    ref = 'HEAD';
  }

  const renamed = previous.rel !== target.rel;
  const fallbackStatus: GitFileStatus = renamed ? 'renamed' : 'modified';
  let beforeBuf: Buffer | null = null;
  if (ref) {
    const spec = `${ref}:${previous.rel}`;
    const sizeText = await git(probe.root, 'cat-file', '-s', spec).catch(() => '');
    if (sizeText.trim()) {
      const size = Number(sizeText.trim());
      if (!Number.isSafeInteger(size) || size > MAX_DIFF_FILE_BYTES) {
        return { path: target.rel, ...(renamed && { oldPath: previous.rel }), status: fallbackStatus, reason: 'too_large' };
      }
      beforeBuf = await gitBytes(probe.root, 'show', spec);
      if (beforeBuf.includes(0)) {
        return { path: target.rel, ...(renamed && { oldPath: previous.rel }), status: fallbackStatus, reason: 'binary' };
      }
    }
  }

  let afterBuf: Buffer | null = null;
  try {
    const info = await lstat(target.abs);
    if (info.isSymbolicLink()) {
      const real = await realpath(target.abs);
      if (!insideRoot(probe.realRoot, real)) throw new Error('符号链接越出仓库范围');
      const targetInfo = await lstat(real);
      if (!targetInfo.isFile()) return { path: target.rel, status: fallbackStatus, reason: 'missing' };
      if (targetInfo.size > MAX_DIFF_FILE_BYTES) return { path: target.rel, status: fallbackStatus, reason: 'too_large' };
      afterBuf = await readFile(real);
    } else if (!info.isFile()) {
      return { path: target.rel, status: fallbackStatus, reason: 'missing' };
    } else if (info.size > MAX_DIFF_FILE_BYTES) {
      return { path: target.rel, status: beforeBuf ? 'modified' : 'added', reason: 'too_large' };
    } else {
      afterBuf = await readFile(target.abs);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    afterBuf = null;
  }

  if (afterBuf?.includes(0)) {
    return { path: target.rel, ...(renamed && { oldPath: previous.rel }), status: beforeBuf ? 'modified' : 'added', reason: 'binary' };
  }
  if (beforeBuf === null && afterBuf === null) {
    return { path: target.rel, status: 'deleted', reason: 'missing' };
  }

  const status: GitFileStatus = renamed ? 'renamed' : beforeBuf === null ? 'added' : afterBuf === null ? 'deleted' : 'modified';
  try {
    return {
      path: target.rel,
      ...(renamed && { oldPath: previous.rel }),
      status,
      before: beforeBuf ? utf8Fatal.decode(beforeBuf) : '',
      text: afterBuf ? utf8Fatal.decode(afterBuf) : '',
    };
  } catch {
    return { path: target.rel, ...(renamed && { oldPath: previous.rel }), status, reason: 'binary' };
  }
}
