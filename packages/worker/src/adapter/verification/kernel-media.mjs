/** 以两份不同的合法 PNG 检查模型、实时事件、授权快照和停 Worker 后的记录。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { PreviewImages } from '../../../../../apps/desktop/src/main/preview-images.ts';

function chunk(name, data = Buffer.alloc(0)) {
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length);
  result.write(name, 4);
  data.copy(result, 8);
  result.writeUInt32BE(Bun.hash.crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}

function png(seed) {
  const n = 32;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(n);
  header.writeUInt32BE(n, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.alloc(n * (3 * n + 1));
  let x = seed;
  for (let row = 0; row < n; row++) for (let col = 1; col <= 3 * n; col++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    rows[row * (3 * n + 1) + col] = x >>> 24;
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND')]);
}

function imageBlocks(value) {
  const blocks = [];
  if (Array.isArray(value)) {
    for (const part of value) blocks.push(...imageBlocks(part));
  } else if (value?.type === 'image_url' && typeof value.image_url?.url === 'string') {
    blocks.push(value.image_url.url);
  }
  return blocks;
}

/** Provider requests carry actual image data, not just strings printed by the fixture. */
export async function kernelMedia({ a, agent, host, events, check, invoke, state, report }) {
  const fixtures = [png(13), png(19)];
  const names = ['kernel-first.png', 'kernel-second.png'];
  await Promise.all(names.map((name, i) => writeFile(join(a, name), fixtures[i])));
  const expected = fixtures.map(bytes => ({ ref: `blob:sha256:${createHash('sha256').update(bytes).digest('hex')}`, mimeType: 'image/png' }));
  const urls = fixtures.map(bytes => `data:image/png;base64,${bytes.toString('base64')}`);
  const order = [0, 1, 0];
  const images = order.map(i => expected[i]);
  const compared = [];
  report.media = {};
  for (const lang of ['js', 'py']) {
    await check(`${lang}-media`, async () => {
      const first = events.length;
      const files = JSON.stringify(order.map(i => names[i]));
      const code = lang === 'js' ? `for(const name of ${files}) print({type:'image',mimeType:'image/png',detail:'original',data:await Bun.file(name).bytes()}); print('MEDIA_DONE')` :
        `from pathlib import Path\nfor name in ${files}: print({'type':'image','mimeType':'image/png','detail':'original','data':Path(name).read_bytes()})\nprint('MEDIA_DONE')`;
      const run = await invoke('kernels', `${lang} 内核多图片输出`, lang, code);
      const seen = run.requests[1].messages.slice(run.requests[0].messages.length).flatMap(m => imageBlocks(m.content));
      const window = new PreviewImages(agent);
      const evidence = report.media[lang] = { modelImages: seen.length, exactModelImages: seen.length === 3 && seen.every((url, i) => url === urls[order[i]]),
        modelMimes: seen.map(x => x.match(/^data:([^;,]+);base64,/)?.[1]),
        modelDistinct: seen.length === 3 && seen[0] !== seen[1] && seen[0] === seen[2],
        terminalError: run.result.isError, terminalText: run.result.payload?.text?.includes('MEDIA_DONE'),
        liveImages: run.result.payload?.evalImages?.length ?? 0 };
      compared.push({ result: run.result, evidence });
      assert.equal(run.result.isError, false);
      assert.equal(evidence.modelDistinct, true);
      const own = events.slice(first).filter(e => e.tabId === 'kernels' && e.event?.toolCallId === run.result.toolCallId);
      assert.equal(own.filter(e => e.event.type === 'tool_end').length, 1);
      assert.ok(own.filter(e => e.event.type === 'tool_update').every(e => !e.event.payload.evalImages));
      assert.ok(own.every(e => urls.every(url => !JSON.stringify(e).includes(url.slice(22)))));
      assert.equal(run.result.payload.image, undefined);
      assert.equal(run.result.payload.generatedImages, undefined);
      evidence.blobs = await Promise.all(expected.map(async (item, i) => {
        const name = item.ref.split(':').at(-1);
        try { return (await readFile(join(agent, 'blobs', name))).equals(fixtures[i]); }
        catch (e) { if (e.code !== 'ENOENT') throw e; return false; }
      }));
      assert.equal(evidence.exactModelImages, true);
      assert.deepEqual(run.result.payload.evalImages, images);
      assert.ok(evidence.blobs.every(Boolean));
      const scope = { session: state.sessionFile, callId: run.result.toolCallId };
      window.record(run.result, scope.session);
      const foreign = new PreviewImages(agent);
      await Promise.all(expected.map(async (item, i) => {
        assert.equal(await window.load(item.ref, scope), urls[i]);
        assert.equal(await foreign.load(item.ref, scope), null);
        await assert.rejects(window.save(item.ref, () => { throw new Error('不应打开保存对话框'); }), /无权保存/);
      }));
    });
  }
  await check('media-cold', async () => {
    await host.sleepTab('kernels');
    await Promise.all(names.map(name => Bun.file(join(a, name)).delete()));
    assert.equal(host.getActiveWorkerCount(), 0);
    const cold = await host.readColdTranscript(state.sessionFile);
    assert.equal(host.getActiveWorkerCount(), 0);
    const raw = (await Bun.file(state.sessionFile).text()).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    for (const { result, evidence } of compared) {
      const terminal = cold.flatMap(entry => entry.recording?.activities ?? []).map(a => a.event)
        .find(e => e?.type === 'tool_end' && e.toolCallId === result.toolCallId);
      const sdk = raw.find(x => x.message?.role === 'toolResult' && x.message.toolCallId === result.toolCallId);
      evidence.persistedSdkImages = sdk?.message?.content?.filter(b => b.type === 'image').length ?? 0;
      evidence.coldImages = terminal?.payload?.evalImages?.length ?? 0;
      evidence.coldWorkers = host.getActiveWorkerCount();
      assert.ok(urls.every(url => !JSON.stringify(terminal).includes(url.slice(22))));
    }
    assert.equal(compared.length, 2);
    for (const { result } of compared) {
      const terminal = cold.flatMap(entry => entry.recording?.activities ?? []).map(a => a.event)
        .find(e => e?.type === 'tool_end' && e.toolCallId === result.toolCallId);
      assert.deepEqual(terminal?.payload?.evalImages, images);
      const window = new PreviewImages(agent);
      const scope = { session: state.sessionFile, callId: terminal.toolCallId };
      window.record(terminal, scope.session);
      assert.deepEqual(await Promise.all(expected.map(x => window.load(x.ref, scope))), urls);
    }
  });
}
