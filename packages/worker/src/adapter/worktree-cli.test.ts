/** 从一次性 Worker 管道验证锁定 SDK 与真实 Git 工作树的行为。 */
import { expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

async function fixture(run: (source: string, agent: string, trees: string, env: Record<string, string | undefined>) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'omp-worktree-')));
  try {
    const source = join(root, 'source');
    const agent = join(root, 'agent');
    const trees = join(root, 'trees');
    await Promise.all([mkdir(source), mkdir(agent)]);
    const env = { PATH: process.env.PATH ?? process.env.Path, SystemRoot: process.env.SystemRoot, HOME: root, USERPROFILE: root,
      APPDATA: root, LOCALAPPDATA: root, TMPDIR: root, TEMP: root, TMP: root, OMP_CODING_AGENT_DIR: agent,
      OMP_WORKTREE_DIR: trees, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_TERMINAL_PROMPT: '0' };
    git(source, env, 'init', '-b', 'main');
    git(source, env, 'config', 'user.name', 'Worktree Test');
    git(source, env, 'config', 'user.email', 'worktree@example.test');
    git(source, env, 'config', 'core.autocrlf', 'false');
    await run(source, agent, trees, env);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function git(cwd: string, env: Record<string, string | undefined>, ...args: string[]) {
  const output = Bun.spawnSync(['git', ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
  if (output.exitCode !== 0) throw new Error(output.stderr.toString());
  return output.stdout.toString().trim();
}

async function worktree(
  cwd: string, agent: string, env: Record<string, string | undefined>, request: object,
  confirm?: () => Promise<boolean>, clock?: string,
) {
  const cli = pathToFileURL(join(import.meta.dir, 'worktree-cli.ts')).href;
  const child = Bun.spawn([process.execPath, '--no-env-file', '-e',
    `import { runWorktreeCli } from ${JSON.stringify(cli)}; ${
      clock ? `const RealDate = Date; globalThis.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [${JSON.stringify(clock)}])); }
      };` : ''
    } await runWorktreeCli(${JSON.stringify(agent)})`],
  { cwd, env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', timeout: 15_000 });
  const stderr = new Response(child.stderr).text();
  const messages = [];
  try {
    child.stdin.write(`${JSON.stringify(request)}\n`);
    child.stdin.flush();
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (pending + decoder.decode(value, { stream: true })).split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        const message = JSON.parse(line);
        messages.push(message);
        if (message.confirm === true && confirm) {
          child.stdin.write(`${JSON.stringify(await confirm())}\n`);
          child.stdin.end();
        }
      }
    }
    expect(pending).toBe('');
    if (await child.exited !== 0) throw new Error(`${JSON.stringify(messages)}\n${await stderr}`);
    return messages;
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
  }
}

async function checkoutHook(source: string, script: string) {
  const path = join(source, '.git', 'hooks', 'post-checkout');
  await writeFile(path, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  if (process.platform !== 'win32') await chmod(path, 0o755);
}

async function commitFile(source: string, env: Record<string, string | undefined>, value = '提交\n') {
  await writeFile(join(source, 'tracked.txt'), value);
  git(source, env, 'add', 'tracked.txt');
  git(source, env, 'commit', '-m', 'test');
}

test('从当前分支以 OMP 默认名称创建真实工作树，并保留源目录与未提交文件', async () => {
  await fixture(async (source, agent, trees, env) => {
    await commitFile(source, env);
    await writeFile(join(source, 'tracked.txt'), '暂存\n');
    git(source, env, 'add', 'tracked.txt');
    await writeFile(join(source, 'tracked.txt'), '未暂存\n');
    await writeFile(join(source, 'untracked.txt'), '未跟踪\n');

    const messages = await worktree(source, agent, env, { base: 'main', head: 'main' });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toEqual({ result: { branch: expect.stringMatching(/^wt\/\d{8}-\d{6}$/), cwd: expect.any(String) } });
    const { cwd, branch } = messages[0].result;
    expect(git(cwd, env, 'branch', '--show-current')).toBe(branch);
    expect(git(cwd, env, 'rev-parse', 'HEAD')).toBe(git(source, env, 'rev-parse', 'HEAD'));
    expect(git(source, env, 'worktree', 'list', '--porcelain')).toContain(`branch refs/heads/${branch}`);
    expect(cwd.replaceAll('\\', '/')).toStartWith(`${trees.replaceAll('\\', '/')}/`);
    expect(git(source, env, 'branch', '--show-current')).toBe('main');
    for (const checkout of [cwd, source]) {
      expect(await readFile(join(checkout, 'tracked.txt'), 'utf8')).toBe('未暂存\n');
      expect(await readFile(join(checkout, 'untracked.txt'), 'utf8')).toBe('未跟踪\n');
      expect(git(checkout, env, 'show', ':tracked.txt')).toBe('暂存');
    }
  });
}, 20_000);

test('只解析精确本地分支，另一分支不复制源目录任何脏文件', async () => {
  await fixture(async (source, agent, _trees, env) => {
    await commitFile(source, env, '初始\n');
    git(source, env, 'switch', '-c', 'feature');
    await commitFile(source, env, '功能分支\n');
    const feature = git(source, env, 'rev-parse', 'HEAD');
    git(source, env, 'switch', 'main');
    git(source, env, 'tag', 'feature');
    git(source, env, 'pack-refs', '--all');
    await writeFile(join(source, '.git', 'refs', 'tags', 'broken'), '无效标签\n');
    await writeFile(join(agent, 'config.yml'), 'worktree:\n  cleanSource: true\n');
    await writeFile(join(source, 'tracked.txt'), '主分支改动\n');
    await writeFile(join(source, 'new.txt'), '未跟踪\n');
    await writeFile(join(source, '.git', 'info', 'exclude'), 'ignored.txt\n');
    await writeFile(join(source, 'ignored.txt'), '忽略内容\n');

    const messages = await worktree(source, agent, env, { head: 'main', base: 'feature' });
    expect(messages).toEqual([{ result: { cwd: expect.any(String), branch: expect.any(String) } }]);
    const { cwd } = messages[0].result;
    expect(git(cwd, env, 'rev-parse', 'HEAD')).toBe(feature);
    expect(await readFile(join(cwd, 'tracked.txt'), 'utf8')).toBe('功能分支\n');
    expect(await Bun.file(join(cwd, 'new.txt')).exists()).toBe(false);
    expect(await Bun.file(join(cwd, 'ignored.txt')).exists()).toBe(false);
    expect(await readFile(join(source, 'tracked.txt'), 'utf8')).toBe('主分支改动\n');
  });
}, 20_000);

test('拒绝把 cwd 的 Git 元数据重定向到另外一个工作目录', async () => {
  await fixture(async (source, agent, trees, env) => {
    await commitFile(source, env);
    const outside = join(agent, 'other-checkout');
    await mkdir(outside);
    await writeFile(join(outside, 'tracked.txt'), '不属于源目录\n');
    git(source, env, 'config', 'core.worktree', outside);
    const messages = await worktree(source, agent, env, { head: 'main', base: 'main' });
    expect(messages).toEqual([{ error: expect.stringContaining('工作目录不一致') }]);
    expect(await readFile(join(outside, 'tracked.txt'), 'utf8')).toBe('不属于源目录\n');
    await expect(stat(trees)).rejects.toMatchObject({ code: 'ENOENT' });
  });
}, 20_000);

test('拒绝在只授权了仓库子目录时复制整个 Git 工作区', async () => {
  await fixture(async (source, agent, trees, env) => {
    await commitFile(source, env);
    const nested = join(source, 'subdirectory');
    await mkdir(nested);
    const messages = await worktree(nested, agent, env, { head: 'main', base: 'main' });
    expect(messages).toEqual([{ error: expect.stringContaining('Git 工作树根目录') }]);
    await expect(stat(trees)).rejects.toMatchObject({ code: 'ENOENT' });
  });
}, 20_000);

test('工作树位置不能嵌入原仓库或绕过真实路径检查', async () => {
  await fixture(async (source, agent, trees, env) => {
    await commitFile(source, env);
    const nested = join(source, 'unsafe-worktrees');
    const dangling = join(agent, 'dangling');
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(source, trees, linkType);
    await symlink(join(agent, 'missing'), dangling, linkType);
    for (const root of [nested, join(trees, 'unsafe-worktrees'), dangling]) {
      const messages = await worktree(source, agent, { ...env, OMP_WORKTREE_DIR: root }, { head: 'main', base: 'main' });
      expect(messages).toEqual([{ error: expect.stringContaining('工作树存放目录不可用') }]);
    }
    expect(git(source, env, 'branch', '--list', '--format=%(refname:short)')).toBe('main');
    expect(git(source, env, 'status', '--porcelain')).toBe('');
    await expect(stat(nested)).rejects.toHaveProperty('code', 'ENOENT');
  });
}, 20_000);

test('已登记工作树拦截自身和 ..name 子目录，但不拦截同前缀兄弟目录', async () => {
  await fixture(async (source, agent, trees, env) => {
    await commitFile(source, env);
    git(source, env, 'worktree', 'add', '-b', 'registered', trees);
    // 失去 .git 指针的工作树已不能被本地发现，但原仓库仍持有该检出的登记。
    await rm(join(trees, '.git'));
    const request = { head: 'main', base: 'main', branch: 'candidate' };
    for (const root of [trees, join(trees, '..name')]) {
      const messages = await worktree(source, agent, { ...env, OMP_WORKTREE_DIR: root }, request);
      expect(messages).toEqual([{ error: '工作树存放目录不能位于现有工作树内' }]);
    }
    const sibling = `${trees}-sibling`;
    const messages = await worktree(source, agent, { ...env, OMP_WORKTREE_DIR: sibling }, request);
    expect(messages).toEqual([{ result: { branch: 'candidate', cwd: expect.any(String) } }]);
    expect(messages[0].result.cwd.replaceAll('\\', '/')).toStartWith(`${sibling.replaceAll('\\', '/')}/`);
    expect(git(messages[0].result.cwd, env, 'branch', '--show-current')).toBe('candidate');
  });
}, 20_000);

test('同秒默认分支已占用时避开名称，SDK 不覆盖已有目标目录', async () => {
  await fixture(async (source, agent, trees, env) => {
    await commitFile(source, env);
    const reserved = 'wt/20300102-030405';
    git(source, env, 'branch', reserved);
    const hash = Bun.hash(await realpath(source)).toString(16).padStart(16, '0').slice(-7);
    const collision = join(trees, `wt-20300102-030405-2-${hash}`);
    await mkdir(collision, { recursive: true });
    await writeFile(join(collision, 'occupied.txt'), '已有数据\n');

    const messages = await worktree(source, agent, env, { head: 'main', base: 'main' }, undefined, '2030-01-02T03:04:05');
    expect(messages).toEqual([{ result: { cwd: expect.any(String), branch: `${reserved}-2` } }]);
    const { cwd } = messages[0].result;
    expect(cwd).not.toBe(collision);
    expect(await readFile(join(collision, 'occupied.txt'), 'utf8')).toBe('已有数据\n');
    expect(git(cwd, env, 'branch', '--show-current')).toBe(`${reserved}-2`);
  });
}, 20_000);

test.each([
  [{ head: 'other-checkout', base: 'main' }, '检出已变化'],
  [{ head: 'main', base: 'main~1' }, '有效的本地分支名'],
  [{ head: 'main', base: 'main', branch: '坏引用\0new' }, '有效的本地分支名'],
  [{ head: 'main', base: 'missing' }, '所选本地分支不存在'],
  [{ head: 'main', base: 'main', branch: 'main' }, '分支已存在'],
])('拒绝过期、伪造或重名选择，且不写入工作树：%j', async (request, diagnostic) => {
  await fixture(async (source, agent, _trees, env) => {
    await commitFile(source, env);
    const originalWorktrees = git(source, env, 'worktree', 'list', '--porcelain');
    const messages = await worktree(source, agent, env, request);
    expect(messages).toEqual([{ error: expect.stringContaining(diagnostic) }]);
    expect(git(source, env, 'worktree', 'list', '--porcelain')).toBe(originalWorktrees);
    expect(git(source, env, 'branch', '--list', '--format=%(refname:short)')).toBe('main');
  });
}, 20_000);

test('仅有标签或远程引用、以及缺失对象的本地引用均不能作为创建来源', async () => {
  await fixture(async (source, agent, trees, env) => {
    await commitFile(source, env);
    git(source, env, 'tag', 'tag-only');
    git(source, env, 'tag', 'refs/heads/tag-only');
    git(source, env, 'update-ref', 'refs/remotes/origin/remote-only', 'HEAD');
    await writeFile(join(source, '.git', 'refs', 'heads', 'stale'), `${'1'.repeat(40)}\n`);
    const original = git(source, env, 'worktree', 'list', '--porcelain');
    for (const base of ['tag-only', 'remote-only', 'stale']) {
      const messages = await worktree(source, agent, env, { head: 'main', base, branch: 'candidate' });
      expect(messages).toEqual([{ error: '所选本地分支不存在或已变化，请重新选择' }]);
    }
    expect(git(source, env, 'worktree', 'list', '--porcelain')).toBe(original);
    expect(git(source, env, 'for-each-ref', '--format=%(refname)', 'refs/heads/candidate')).toBe('');
    await expect(stat(trees)).rejects.toHaveProperty('code', 'ENOENT');
  });
}, 20_000);

test('按本地分支名拒绝两向层级冲突，Windows 也拒绝异大小写占名', async () => {
  await fixture(async (source, agent, trees, env) => {
    await commitFile(source, env);
    git(source, env, 'branch', 'occupied');
    git(source, env, 'branch', 'topic/child');
    git(source, env, 'pack-refs', '--all');
    const conflicts = ['occupied/new', 'topic'];
    if (process.platform === 'win32') conflicts.push('OCCUPIED/new', 'TOPIC');
    for (const branch of conflicts) {
      const messages = await worktree(source, agent, env, { head: 'main', base: 'main', branch });
      expect(messages).toEqual([{ error: expect.stringContaining('命名层级冲突') }]);
    }
    if (process.platform === 'win32') {
      const messages = await worktree(source, agent, env, { head: 'main', base: 'main', branch: 'OCCUPIED' });
      expect(messages).toEqual([{ error: expect.stringContaining('分支已存在') }]);
    }
    await expect(stat(trees)).rejects.toHaveProperty('code', 'ENOENT');
  });
}, 20_000);

test('并发创建同一分支只登记一个检出，且不覆盖胜出的提交', async () => {
  await fixture(async (source, agent, _trees, env) => {
    await commitFile(source, env, '下一条分支的内容\n');
    git(source, env, 'branch', 'other');
    await commitFile(source, env, '主分支最新内容\n');
    const branch = 'candidate';
    const bases = ['main', 'other'];
    const outcomes = await Promise.all(bases.map(base => worktree(source, agent, env, { head: 'main', base, branch })));
    const winner = outcomes.findIndex(messages => messages[0]?.result);
    expect(winner).not.toBe(-1);
    const [success] = outcomes[winner];
    expect(outcomes[1 - winner]).toEqual([{ error: expect.stringMatching(/分支已存在|Git 无法创建工作树/) }]);
    const expected = git(source, env, 'show-ref', '--verify', '--hash', `refs/heads/${bases[winner]}`);
    expect(git(source, env, 'show-ref', '--verify', '--hash', `refs/heads/${branch}`)).toBe(expected);
    expect(git(success.result.cwd, env, 'rev-parse', 'HEAD')).toBe(expected);
    expect(git(source, env, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(2);
  });
}, 20_000);

test('拒绝没有提交的仓库，不改动 Git 或创建目录', async () => {
  await fixture(async (source, agent, trees, env) => {
    const messages = await worktree(source, agent, env, { head: 'main', base: 'main' });
    expect(messages).toEqual([{ error: expect.stringContaining('没有提交') }]);
    expect(git(source, env, 'branch', '--list')).toBe('');
    await expect(stat(trees)).rejects.toMatchObject({ code: 'ENOENT' });
  });
}, 20_000);

test('使用真实当前游离 HEAD，保留源状态与未提交文件', async () => {
  await fixture(async (source, agent, _trees, env) => {
    await commitFile(source, env);
    git(source, env, 'switch', '--detach');
    const base = git(source, env, 'rev-parse', '--short', 'HEAD');
    await writeFile(join(source, 'tracked.txt'), '游离提交上的改动\n');
    const messages = await worktree(source, agent, env, { head: base, base });
    expect(messages).toEqual([{ result: { cwd: expect.any(String), branch: expect.any(String) } }]);
    expect(git(source, env, 'branch', '--show-current')).toBe('');
    expect(git(messages[0].result.cwd, env, 'rev-parse', '--short', 'HEAD')).toBe(base);
    expect(await readFile(join(messages[0].result.cwd, 'tracked.txt'), 'utf8')).toBe('游离提交上的改动\n');
  });
}, 20_000);

test('真实 post-checkout 钩子只运行一次，失败并修改目标时保留源改动', async () => {
  await fixture(async (source, agent, _trees, env) => {
    await commitFile(source, env);
    await writeFile(join(agent, 'config.yml'), 'worktree:\n  clone: false\n  cleanSource: true\n');
    await writeFile(join(source, 'tracked.txt'), '须保留的改动\n');
    await checkoutHook(source, `printf '%s\\n' "$*" >> hook-args.txt
printf 'hook changed destination\\n' > tracked.txt
printf 'not a protocol frame\\n'
exit 23`);
    const messages = await worktree(source, agent, env, { head: 'main', base: 'main' }, async () => true);
    expect(messages[0]).toEqual({ confirm: true });
    const { cwd, warning } = messages[1].result;
    expect(warning).toContain('post-checkout 钩子退出码为 23');
    expect(warning).toContain('已保留源目录');
    const head = git(source, env, 'rev-parse', 'HEAD');
    expect(await readFile(join(cwd, 'hook-args.txt'), 'utf8')).toBe(`${'0'.repeat(head.length)} ${head} 1\n`);
    expect(await readFile(join(cwd, 'tracked.txt'), 'utf8')).toBe('hook changed destination\n');
    expect(await readFile(join(source, 'tracked.txt'), 'utf8')).toBe('须保留的改动\n');
  });
}, 20_000);

test('清源确认前工作树已经完整可用，拒绝后源改动不丢失', async () => {
  await fixture(async (source, agent, trees, env) => {
    await commitFile(source, env);
    await writeFile(join(agent, 'config.yml'), 'worktree:\n  cleanSource: true\n');
    await writeFile(join(source, 'tracked.txt'), '未提交\n');
    await writeFile(join(source, 'new.txt'), '仍保留\n');
    const messages = await worktree(source, agent, env, { base: 'main', head: 'main' }, async () => {
      expect(git(source, env, 'worktree', 'list', '--porcelain')).toContain(trees.replaceAll('\\', '/'));
      expect(await readFile(join(source, 'new.txt'), 'utf8')).toBe('仍保留\n');
      return false;
    });
    expect(messages).toEqual([{ confirm: true }, { result: { cwd: expect.any(String), branch: expect.any(String) } }]);
    expect(await readFile(join(source, 'tracked.txt'), 'utf8')).toBe('未提交\n');
    expect(await readFile(join(source, 'new.txt'), 'utf8')).toBe('仍保留\n');
  });
}, 20_000);

test('清源确认后不删除等待确认期间修改过的同大小文件', async () => {
  await fixture(async (source, agent, _trees, env) => {
    await commitFile(source, env);
    await writeFile(join(agent, 'config.yml'), 'worktree:\n  cleanSource: true\n');
    await writeFile(join(source, 'new.txt'), 'before');
    const messages = await worktree(source, agent, env, { base: 'main', head: 'main' }, async () => {
      await writeFile(join(source, 'new.txt'), 'after!');
      return true;
    });
    expect(messages[0]).toEqual({ confirm: true });
    expect(messages[1].result.warning).toContain('已保留源目录');
    expect(await readFile(join(source, 'new.txt'), 'utf8')).toBe('after!');
    expect(await readFile(join(messages[1].result.cwd, 'new.txt'), 'utf8')).toBe('before');
  });
}, 20_000);

test('只有明确同意后才清除已完整复制的改动，并保留忽略文件', async () => {
  await fixture(async (source, agent, _trees, env) => {
    await commitFile(source, env);
    await writeFile(join(agent, 'config.yml'), 'worktree:\n  cleanSource: true\n');
    await writeFile(join(source, '.git', 'info', 'exclude'), 'ignored.txt\n');
    await writeFile(join(source, 'ignored.txt'), '不能清除\n');
    await writeFile(join(source, 'tracked.txt'), '暂存\n');
    git(source, env, 'add', 'tracked.txt');
    await writeFile(join(source, 'tracked.txt'), '未暂存\n');
    await writeFile(join(source, 'new.txt'), '完整复制\n');
    await writeFile(join(source, '[literal].txt'), '路径不是通配符\n');
    await mkdir(join(source, 'empty-local-directory'));

    const messages = await worktree(source, agent, env, { base: 'main', head: 'main' }, async () => true);
    expect(messages).toEqual([{ confirm: true }, { result: { cwd: expect.any(String), branch: expect.any(String) } }]);
    expect(git(source, env, 'status', '--porcelain')).toBe('');
    expect(await readFile(join(source, 'ignored.txt'), 'utf8')).toBe('不能清除\n');
    expect((await stat(join(source, 'empty-local-directory'))).isDirectory()).toBe(true);
    expect(await readFile(join(source, 'tracked.txt'), 'utf8')).toBe('提交\n');
    const { cwd } = messages[1].result;
    expect(await readFile(join(cwd, 'tracked.txt'), 'utf8')).toBe('未暂存\n');
    expect(git(cwd, env, 'show', ':tracked.txt')).toBe('暂存');
    expect(await readFile(join(cwd, 'new.txt'), 'utf8')).toBe('完整复制\n');
    expect(await readFile(join(cwd, '[literal].txt'), 'utf8')).toBe('路径不是通配符\n');
  });
}, 20_000);
