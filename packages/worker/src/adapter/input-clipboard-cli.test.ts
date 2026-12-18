import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('隔离进程连续编解码，保留图片位置、脱敏正文和原生设置', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'omp-input-clipboard-'));
  try {
    await writeFile(join(cwd, 'config.yml'), 'paste:\n  largeMenuThreshold: 250\n');
    const cli = pathToFileURL(join(import.meta.dir, 'input-clipboard-cli.ts')).href;
    const argv = [process.execPath, '--no-env-file', '-e',
      `import { runInputClipboardCli } from ${JSON.stringify(cli)}; process.argv[3] = ${JSON.stringify(cwd)}; await runInputClipboardCli()`];
    const secret = `ghp_${'AaB1cD2eF3gH4iJ5kL6mN7oP8qR9sTuV0wXy'}`;
    const image = { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' };
    const stdin = [JSON.stringify({ type: 'decode', text: '普通文字' }),
      JSON.stringify({ type: 'decode', text: `一\n${secret}` }),
      JSON.stringify({ type: 'encode', text: '甲😀乙', attachments: [
        { kind: 'image', image, offset: 3 }, { kind: 'image', image, offset: 3 },
      ] }),
      JSON.stringify({ type: 'decode', html: `甲😀<img src="data:image/png;base64,${image.data}">乙` }),
    ].join('\n') + '\n';
    // 配置目录、用户路径、工作目录与输入均为隔离测试内容。
    const child = Bun.spawn(argv, { cwd, stdin: new Blob([stdin]), stdout: 'pipe', stderr: 'ignore',
      env: { SystemRoot: process.env.SystemRoot, HOME: cwd, USERPROFILE: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd,
        APPDATA: cwd, LOCALAPPDATA: cwd, OMP_CODING_AGENT_DIR: cwd } });
    const raw = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(raw.includes(secret)).toBe(false);
    const [first, second, copy, paste] = raw.trim().split('\n').map(line => JSON.parse(line));
    expect(first).toMatchObject({ ok: true, result: { text: '普通文字', sensitive: false } });
    expect(second).toMatchObject({ ok: true, result: { text: '一\n[REDACTED]', sensitive: true, threshold: 250 } });
    expect(JSON.parse(copy.result.richtextJson).parts).toEqual(['甲😀', { type: 'image', n: 1 }, { type: 'image', n: 2 }, '乙']);
    expect(paste).toEqual({ ok: true, result: { text: '甲😀乙', images: [image], imageOffsets: [3], sensitive: false } });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 15_000);
