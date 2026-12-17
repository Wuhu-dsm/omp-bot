import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('隔离进程连续处理两次粘贴，仅返回脱敏正文并尊重原生设置', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'omp-input-clipboard-'));
  try {
    await writeFile(join(cwd, 'config.yml'), 'paste:\n  largeMenuThreshold: 250\n');
    const cli = pathToFileURL(join(import.meta.dir, 'input-clipboard-cli.ts')).href;
    const argv = [process.execPath, '--no-env-file', '-e',
      `import { runInputClipboardCli } from ${JSON.stringify(cli)}; process.argv[3] = ${JSON.stringify(cwd)}; await runInputClipboardCli()`];
    const secret = `ghp_${'AaB1cD2eF3gH4iJ5kL6mN7oP8qR9sTuV0wXy'}`;
    const stdin = [JSON.stringify({ type: 'decode', text: '普通文字' }),
      JSON.stringify({ type: 'decode', text: `一\n${secret}` })].join('\n') + '\n';
    // 配置目录、用户路径、工作目录与输入均为隔离测试内容。
    const child = Bun.spawn(argv, { cwd, stdin: new Blob([stdin]), stdout: 'pipe', stderr: 'ignore',
      env: { SystemRoot: process.env.SystemRoot, HOME: cwd, USERPROFILE: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd,
        APPDATA: cwd, LOCALAPPDATA: cwd, OMP_CODING_AGENT_DIR: cwd } });
    const raw = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(raw.includes(secret)).toBe(false);
    const [first, second] = raw.trim().split('\n').map(line => JSON.parse(line));
    expect(first).toMatchObject({ ok: true, result: { text: '普通文字', sensitive: false } });
    expect(second).toMatchObject({ ok: true, result: { text: '一\n[REDACTED]', sensitive: true, threshold: 250 } });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 15_000);
