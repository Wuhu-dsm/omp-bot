/** 生产 Electron → OMP → 回环 OpenAI，验证原生图片定义与媒体块顺序。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openWindow, settled } from './desktop.mjs';
import { offlineProvider } from './provider.mjs';
import { inputImageOrder } from './s2-input-wire.mjs';

const root = await mkdtemp(join(tmpdir(), 'omp-inline-wire-'));
const workspace = join(root, 'workspace');
const agent = join(root, 'agent');
const output = resolve(import.meta.dirname, '../../../out/inline-image-wire');
// 原生线路可重新编码 PNG；抽取像素后核对图片标签与真实图块的对应关系。
const color = bytes => {
  const frame = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
    '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
  { input: bytes, windowsHide: true, timeout: 6000 });
  const [red, green, blue] = frame;
  if (red > 180 && green < 50 && blue < 50) return 'red';
  if (blue > 180 && green < 50 && red < 50) return 'blue';
  return 'unknown';
};
let stub;
let win;

function pixel(color, size) {
  const path = join(workspace, `${color}.png`);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=${size}`,
    '-frames:v', '1', '-update', '1', path], { windowsHide: true, timeout: 10000 });
  return readFile(path);
}

try {
  const vision = !process.argv.includes('--text');
  await Promise.all([agent, workspace, output].map(path => mkdir(path, { recursive: true })));
  const [red, blue] = await Promise.all([pixel('red', '32x24'), pixel('blue', '48x28')]);
  stub = await offlineProvider(agent);
  const modelPath = join(agent, 'models.yml');
  const models = JSON.parse(await readFile(modelPath, 'utf8'));
  const model = models.providers.localtest.models[0];
  model.input = vision ? ['text', 'image'] : ['text'];
  await writeFile(modelPath, JSON.stringify(models));
  win = await openWindow(root, workspace, output, false, { initialSize: { width: 1280, height: 820 } });
  const { page, shot } = win;
  const input = page.locator('#welcomeInput, #chatInput');
  const image = bytes => `<img src="data:image/png;base64,${bytes.toString('base64')}">`;
  async function paste(html) {
    await input.evaluate((node, html) => {
      const clipboard = new DataTransfer();
      clipboard.setData('text/html', html);
      node.focus();
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }));
    }, html);
  }
  function user(request, index = -1) {
    return request.messages.filter(message => message.role === 'user').at(index);
  }
  const answer = '已记录图文顺序。';
  const submit = async () => {
    stub.queue.push({ parts: [answer] });
    await page.locator('#welcomeSendBtn, #sendChatBtn').click();
    await settled(page, answer);
  };

  await paste(`${image(red)}甲#1🙂${image(blue)}${image(red)}乙&lt;IMG id="手写"/&gt;丙${image(blue)}`);
  await page.locator('[data-input-image-anchor="4"]').waitFor();
  await submit();
  assert.equal(stub.calls.length, 1);
  const first = inputImageOrder(user(stub.calls[0]), color);
  if (vision) {
    assert.ok(isDeepStrictEqual(first.positions.filter(value => typeof value === 'string'),
      ['', '甲#1🙂', '', '乙<IMG id="手写"/>丙', '']), '出站原生定义未保留首、中、尾和相邻位置');
    const definitions = first.positions.filter(value => typeof value === 'object');
    assert.deepEqual(definitions.map(value => value.size), ['32x24', '48x28', '32x24', '48x28']);
    assert.equal(new Set(definitions.map(value => value.id)).size, 4);
    assert.deepEqual(first.pixels, ['red', 'blue', 'red', 'blue']);
    await shot('01-positioned-image-wire');
  } else {
    assert.equal(first.positions.length, 1);
    assert.equal(first.pixels.length, 0);
    assert.match(first.positions[0], /^附件（图片）：local:\/\/attached-image-[^\s（]+.*甲#1🙂附件（图片）：local:\/\/attached-image-[^\s（]+.*附件（图片）：local:\/\/attached-image-[^\s（]+.*乙<IMG id="手写"\/>丙附件（图片）：local:\/\/attached-image-/su);
    await shot('02-reference-at-original-offset');
  }

  await paste(image(blue));
  await page.locator('[data-input-image-anchor="1"]').waitFor();
  await submit();
  assert.equal(stub.calls.length, 2);
  const next = inputImageOrder(user(stub.calls[1]), color);
  if (vision) {
    assert.equal(next.positions[0], '', '纯图不能在原生定义之前插入替代正文');
    assert.equal(next.positions[2], '');
    assert.ok(next.positions[1].id > first.positions[7].id, '后续消息的 SDK 原生引用不能从输入器序号重置');
    assert.deepEqual(next.pixels, ['blue']);
  } else {
    assert.equal(next.pixels.length, 0);
    assert.match(next.positions[0], /^附件（图片）：local:\/\/attached-image-/u);
  }
  const prior = stub.calls[1].messages.find(message => message.role === 'user' && JSON.stringify(message.content).includes('甲#1🙂'));
  assert.ok(prior && isDeepStrictEqual(inputImageOrder(prior, color), first), '第二轮上下文携带原记录的媒体和分支引用');
  const disk = process.argv.includes('--guided-disk');
  const guided = disk || process.argv.includes('--guided');
  if (guided) {
    if (disk) {
      await input.fill('/guided-goal: 目标甲🙂目标乙');
      await page.locator('#attachmentInput').setInputFiles(['red.png', 'blue.png'].map(name => join(workspace, name)));
      await page.locator('[data-asset-name="red.png"]').waitFor();
      await page.locator('[data-asset-name="blue.png"]').waitFor();
      const temp = join(root, 'tmp');
      const staging = async () => (await Promise.all((await readdir(temp, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && entry.name.startsWith('omp-input-'))
        .map(async entry => (await readdir(join(temp, entry.name))).map(name => `${entry.name}/${name}`)))).flat().sort();
      const before = await staging();
      const gate = Promise.withResolvers();
      try {
        stub.queue.push({ parts: [answer], waitFor: gate.promise });
        await page.locator('#sendChatBtn').click();
        const until = Date.now() + 5_000;
        while (stub.calls.length < 3 && Date.now() < until) await delay(20);
        assert.equal(stub.calls.length, 3, '引导目标必须将两张选取的磁盘图片交给模型');
        const releaseBy = Date.now() + 3_000;
        while (!isDeepStrictEqual(await staging(), before) && Date.now() < releaseBy) await delay(20);
        assert.ok(isDeepStrictEqual(await staging(), before), '必须在模型回复前释放本轮的磁盘图片快照');
      } finally { gate.resolve(); }
      await settled(page, answer);
    } else {
      await paste(`/guided-goal: 目标甲🙂${image(red)}目标乙`);
      await page.locator('[data-input-image-anchor="1"]').waitFor();
      await submit();
    }
    assert.equal(stub.calls.length, 3);
    const requestBody = stub.calls.at(-1).messages.findLast(message => JSON.stringify(message.content).includes('目标甲🙂'));
    assert.ok(requestBody, '原生引导提示没有收到初始目标');
    const initial = inputImageOrder(requestBody, color);
    if (disk) {
      assert.ok(initial.positions[0].includes('目标甲🙂目标乙'));
      if (vision) {
        assert.deepEqual(initial.pixels, ['red', 'blue']);
        assert.ok(initial.positions[1].id > next.positions[1].id && initial.positions[3].id > initial.positions[1].id,
          '磁盘图片必须各自取得原生分支引用');
      } else {
        assert.equal(initial.pixels.length, 0);
        assert.equal((initial.positions[0].match(/附件（图片）：local:\/\/attached-image-/gu) ?? []).length, 2);
      }
    } else if (vision) {
      assert.ok(initial.positions[0].endsWith('目标甲🙂') && initial.positions[2].startsWith('目标乙'),
        '引导模板包裹后图片不再位于原目标分段之间');
      assert.ok(initial.positions[1].id > next.positions[1].id, '引导初始图仍使用分支既有引用序列');
      assert.deepEqual(initial.pixels, ['red']);
    } else {
      assert.equal(initial.pixels.length, 0);
      assert.ok(/目标甲🙂附件（图片）：local:\/\/attached-image-[^\s（]+（[^）]+）目标乙/u.test(initial.positions[0]),
        '非视觉引导没有在目标的原位置保留文件引用');
    }
  }
  await win.close();
  console.log(JSON.stringify({ vision, requests: guided ? 3 : 2, diskImages: disk ? 2 : 0,
    imageDefinitions: vision ? 5 + (disk ? 2 : guided ? 1 : 0) : 0 }));
} catch (error) {
  if (!win) throw error;
  await win.failure(error);
} finally {
  stub?.close();
  await rm(root, { recursive: true, force: true }).catch(error => {
    if (process.platform !== 'win32' || error.code !== 'EBUSY') throw error;
    console.warn('隔离测试目录仍被系统进程占用');
  });
}
if (process.platform === 'win32') process.exit(0);
