import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InputAssets } from './input-assets';

test('工作树交接仅移交本次草稿的附件，不把同批选择或已确认会话的权限外借', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'input-worktree-')));
  const target = join(cwd, '新目录');
  const assets = new InputAssets(async scope => scope.cwd, { temporaryRoot: cwd });
  try {
    await mkdir(target);
    const a = join(cwd, '首发.txt');
    const b = join(cwd, '另一项.txt');
    await Promise.all([writeFile(a, '首发附件'), writeFile(b, '不移交')]);
    const [send, skip] = await assets.adopt({ cwd }, [a, b]);
    expect(() => assets.moveDraft(cwd, target, [send.id, '无权的项'])).toThrow('无权');
    assets.moveDraft(cwd, target, [send.id]);
    const destination = { cwd: target, tabId: '首发' };
    await expect(assets.resolve({ cwd }, [send])).rejects.toThrow('无权');
    await expect(assets.resolve(destination, [skip])).rejects.toThrow('无权');
    expect(await assets.resolve(destination, [send])).toEqual([{ kind: 'file', name: send.name, path: a }]);
    expect(() => assets.moveDraft(target, cwd, [send.id])).toThrow('无权');
    expect(await assets.resolve({ cwd }, [skip])).toEqual([{ kind: 'file', name: skip.name, path: b }]);
  } finally {
    await assets.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
});

test('跨次粘贴的媒体累计超过 256 MiB 不发送，也不把未投递的草稿锁到该会话', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'input-total-')));
  const assets = new InputAssets(async scope => scope.cwd, { temporaryRoot: cwd });
  try {
    const [audio] = await assets.stage({ cwd }, [{ name: '语音.wav', mime: 'audio/wav', bytes: Buffer.alloc(1024 * 1024) }]);
    await expect(assets.resolve({ cwd, tabId: '未投递' }, Array(257).fill(audio))).rejects.toThrow('媒体总大小');
    expect((await assets.resolve({ cwd, tabId: '调整后' }, [audio]))[0]).toMatchObject({ kind: 'audio' });
  } finally {
    await assets.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
});
