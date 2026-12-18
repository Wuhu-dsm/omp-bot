/** 核对原生排队引导、隐藏角色、实际媒体位置与跨重开引用。 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopEnvironment } from '../../../../../apps/desktop/e2e/desktop.mjs';

const [root] = process.argv.slice(2);
if (!root) {
  const scratch = await mkdtemp(join(tmpdir(), 'omp-guided-media-source-'));
  try {
    const env = await desktopEnvironment(scratch);
    env.OMP_DAEMON_DIR = join(scratch, 'daemon');
    const child = Bun.spawn([process.execPath, '--no-env-file', import.meta.path, scratch], { cwd: scratch, env, stdout: 'inherit', stderr: 'inherit' });
    process.exitCode = await child.exited;
  } finally { await rm(scratch, { recursive: true, force: true }); }
} else await exercise();

async function exercise() {
  const { isolateDaemonForSmokeTest } = await import('@oh-my-pi/pi-coding-agent/daemon/client');
  const closeDaemon = await isolateDaemonForSmokeTest();
  const { openDesktopSession } = await import('../session-bootstrap.ts');
  const { renderGuidedGoalInterview } = await import('@oh-my-pi/pi-coding-agent/goals/guided-interview');
  const { tagImageAttachmentSource } = await import('@oh-my-pi/pi-coding-agent/utils/image-source');
  const { buildWireReferenceResolver } = await import('@oh-my-pi/pi-coding-agent/atoms/session-refs');
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  const cwd = join(root, 'workspace');
  await mkdir(cwd);
  const requests = [];
  const captured = Promise.withResolvers();
  const released = Promise.withResolvers();
  let held = false;
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    const body = await request.json();
    if (!body.tools?.length || JSON.stringify(body.messages.at(-1).content).includes('<title-request>')) return sse(body.model, '<title/>');
    requests.push(body);
    if (!held && JSON.stringify(body.messages.at(-1).content).includes('等待排队')) {
      held = true;
      captured.resolve();
      await released.promise;
    }
    return sse(body.model, '图文已记录。');
  } });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64');
  async function image(name, w, h) {
    const pixels = Buffer.from(await new Bun.Image(png).resize(w, h, { fit: 'fill' }).png().bytes());
    const path = join(cwd, `${name}.png`);
    await Bun.write(path, pixels);
    return { path, w, h, image: tagImageAttachmentSource({ type: 'image', data: pixels.toString('base64'), mimeType: 'image/png' }, path, 'image') };
  }
  const first = await image('first', 32, 24), second = await image('second', 48, 28);
  const atom = ({ path, w, h }, n) => ({ type: 'image', n, link: path, dims: { w, h } });
  const guide = (name, assets) => {
    const [pre, post] = renderGuidedGoalInterview('\uFFFC').split('\uFFFC');
    return { text: `${pre}${name}甲乙丙${post}`,
      richText: [pre, `${name}甲`, atom(assets[0], 1), `${name}乙`, atom(assets[1], 2), `${name}丙`, post], images: assets.map(a => a.image) };
  };
  const idle = guide('引导空闲', [first, second]);
  const queued = guide('引导排队', [second, first]);
  const modelId = 'fixture-vision';
  await Bun.write(join(agentDir, 'config.yml'), JSON.stringify({ retry: { enabled: false }, advisor: { enabled: false } }));
  await Bun.write(join(agentDir, 'models.yml'), JSON.stringify({ providers: { fixture: { api: 'openai-completions',
    baseUrl: `${server.url.origin}/v1`, apiKey: 'guided-fixture-only', models: [{ id: modelId, reasoning: true,
      maxTokens: 4096, contextWindow: 32000, input: ['text', 'image'], compat: { supportsDeveloperRole: true } }] } } }));
  const open = sessionPath => openDesktopSession({ cwd, agentDir, requireS2: true, onUiRequest: async () => ({ cancelled: true }), onEvent() {} },
    { provider: 'fixture', modelId, localOnly: true, ephemeral: false, sessionPath });
  let session;
  let running;
  try {
    ({ session } = await open());
    await session.prompt(idle.text, { synthetic: true, images: idle.images, richText: idle.richText });
    assert.equal(requests.length, 1);
    await verifyWire(requests[0], '引导空闲', [1, 2], [[32, 24], [48, 28]]);
    running = session.prompt('等待排队');
    await captured.promise;
    assert.equal(session.isStreaming, true);
    await session.followUp(queued.text, queued.images, { synthetic: true, richText: queued.richText });
    released.resolve();
    await running;
    await session.waitForIdle();
    assert.equal(requests.length, 3);
    await verifyWire(requests[2], '引导排队', [3, 4], [[48, 28], [32, 24]]);
    const branch = session.sessionManager.getBranchView();
    const notices = branch.filter(entry => entry.type === 'custom_message' && entry.customType === 'image-attachment');
    assert.deepEqual(notices.map(entry => [entry.details.index, entry.details.ref]), [[1, 1], [2, 2], [1, 3], [2, 4]]);
    assert.ok(notices.every(entry => entry.display === false));
    assert.deepEqual(branch.filter(entry => entry.type === 'message' && JSON.stringify(entry.message.content).includes('引导')).map(entry => entry.message.role), ['developer', 'developer']);
    const saved = session.sessionFile;
    await session.sessionManager.flush();
    await session.dispose();
    ({ session } = await open(saved));
    const resolver = buildWireReferenceResolver(session.messages);
    assert.equal(resolver.resolve('IMG', 3)?.sourcePath, second.path);
    assert.equal(resolver.resolve('IMG', 4)?.sourcePath, first.path);
    await session.prompt('重开甲乙', { images: [first.image], richText: ['重开甲', atom(first, 1), '乙'] });
    const replay = requests.at(-1);
    await verifyWire(replay, '引导空闲', [1, 2], [[32, 24], [48, 28]]);
    await verifyWire(replay, '引导排队', [3, 4], [[48, 28], [32, 24]]);
    const later = replay.messages.findLast(message => JSON.stringify(message.content).includes('重开甲'));
    assert.match(later.content[0].text, /重开甲<IMG id="5"[^>]*\/>乙/);
    console.log(JSON.stringify({ requests: requests.length, idleRefs: [1, 2], queuedRefs: [3, 4], nextAfterReopen: 5, developerPreserved: true, inlinePixelsVerified: true }));
  } finally {
    released.resolve();
    await running?.catch(() => {});
    await session?.dispose();
    await server.stop(true);
    await closeDaemon();
  }
}

async function verifyWire(body, name, ids, dimensions) {
  const message = body.messages.findLast(message => JSON.stringify(message.content).includes(`${name}甲`));
  // Chat Completions already routes all image-bearing arrays through its wire user slot.
  // The SDK's stored roles are separately asserted as hidden developer directives.
  assert.equal(message?.role, 'user');
  const blocks = message.content;
  assert.equal(blocks[0].type, 'text');
  const [a, b] = dimensions;
  assert.match(blocks[0].text, new RegExp(`${name}甲<IMG id="${ids[0]}"[^>]*size="${a[0]}x${a[1]}"[^>]*\\/>${name}乙<IMG id="${ids[1]}"[^>]*size="${b[0]}x${b[1]}"[^>]*\\/>${name}丙`));
  const size = await Promise.all(blocks.filter(block => block.type === 'image_url').map(async block => {
    const data = Buffer.from(block.image_url.url.split(',')[1], 'base64');
    const { width, height } = await new Bun.Image(data).metadata();
    return [width, height];
  }));
  assert.equal(size.length, dimensions.length);
  for (const [index, [w, h]] of size.entries()) {
    assert.ok(Math.abs(w / h - dimensions[index][0] / dimensions[index][1]) < 0.01);
  }
}

function sse(model, content) {
  const frame = (delta, finish_reason) => `data: ${JSON.stringify({ id: 'fixture-guided', model, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  return new Response(frame({ role: 'assistant' }, null) + frame({ content }, null) + frame({}, 'stop') + 'data: [DONE]\n\n',
    { headers: { 'Content-Type': 'text/event-stream' } });
}
