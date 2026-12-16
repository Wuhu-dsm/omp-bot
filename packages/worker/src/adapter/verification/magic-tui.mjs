/** 真实锁定版 omp.exe 的 TUI，不使用 print/RPC 模式或模拟 TUI。 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { ignored, notices } from './magic-catalog.mjs';
import { adjust, allTools, input, plain, provider, requestFacts, runIsolated, runtime, sdkVersion, setupFiles,
  startServer, staticModel, until, verifyRequest } from './magic-runtime.mjs';

await runIsolated(fileURLToPath(import.meta.url), 'magic-tui', async ({ root, agent, check, report }) => {
  const wire = startServer(notices);
  const cwd = join(root, 'workspace');
  await mkdir(cwd);
  const { PtySession } = await import('@oh-my-pi/pi-natives');
  const { Terminal } = createRequire(fileURLToPath(new URL('../../../../../apps/desktop/package.json', import.meta.url)))
    ('@xterm/headless');
  const versionOf = argv => {
    const result = Bun.spawnSync([...argv, '--version'], { cwd, env: process.env, stdin: 'ignore', stderr: 'pipe' });
    return { exit: result.exitCode, version: result.stdout.toString().match(/\b\d+\.\d+\.\d+\b/)?.[0] ?? null };
  };
  const installed = versionOf([runtime.tui]);
  const pkgFile = createRequire(import.meta.url).resolve('@oh-my-pi/pi-coding-agent/package.json');
  const cli = join(dirname(pkgFile), (await Bun.file(pkgFile).json()).bin.omp);
  // 系统已安装版本不一致时，运行 npm 包的官方 CLI 入口，仍是真实 TUI；不用 SDK 模式代替。
  const command = installed.version === sdkVersion ? [runtime.tui] : [process.execPath, '--no-env-file', cli];
  const result = versionOf(command);
  const version = result.version;
  report.tuiVersion = version;
  report.installedExecutable = installed;
  report.surface = '实际 omp 终端界面，Windows ConPTY';
  report.entrypoint = command.length === 1 ? '官方已安装二进制' : '锁定 npm 包的官方 CLI';
  report.versionCommand = { exit: result.exit, matched: version === sdkVersion };
  report.isolation = { setupWizard: false, splash: false, updateCheck: false, composerPredictions: false };
  await check('同版二进制', () => assert.equal(version, sdkVersion, '没有与 Worker 锁定版一致的官方 TUI'));
  if (version !== sdkVersion) { wire.close(); return; }
  const run = (name, fun, opts = {}) => (process.argv[4] && !name.includes(process.argv[4])) ? undefined : check(name, async record => {
    const from = wire.requests.length;
    await setupFiles(agent, wire.baseUrl, { startup: { setupWizard: false, showSplash: false, checkUpdate: false },
      composer: { predictions: false }, ...opts.settings });
    const args = ['--provider', provider, '--model', opts.model ?? adjust, '--thinking', opts.level ?? 'high',
      '--no-tools', '--tools', (opts.tools ?? allTools).join(','), '--no-session'];
    let terminal = '';
    const screen = new Terminal({ cols: 180, rows: 40, allowProposedApi: true, scrollback: 200 });
    let child;
    let terminalExit;
    const tty = new PtySession();
    const main = () => wire.requests.slice(from).filter(row => row.kind === 'main');
    const awaitRequest = async (index, message) => {
      const observed = await until(() => main()[index] ?? terminalExit, `TUI 请求 ${index + 1} 尚未到达：${message.split(' ')[0]}`);
      if (!main()[index]) {
        const lines = stripVTControlCharacters(terminal).split(/[\r\n]+/).filter(line => line.trim());
        console.error(lines.slice(-3).join(' ').replaceAll(root, '<隔离根>').replaceAll(dirname(cli), '<锁定包>').slice(0, 260));
        throw new Error(`TUI 退出后未观察到主请求，退出码 ${observed.exitCode ?? '未知'}`);
      }
      return observed;
    };
    const sendKeys = (text, key = '\r') => {
      if (text) tty.write(text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text);
      tty.write(key);
    };
    const screenText = () => Array.from({ length: screen.buffer.active.length },
      (_, i) => screen.buffer.active.getLine(i)?.translateToString(true) ?? '').join('\n');
    const awaitScreen = needle => until(() => terminal.includes(needle) || screenText().includes(needle),
      '未在真实 TUI 渲染流看到预期的合成标记');
    const first = (message, step = {}) => {
      wire.queue.push({ content: 'MAGIC-tui-finished-1', ...step });
      child = tty.startArgv({ application: command[0], args: [...command.slice(1), ...args, message], cwd,
        timeoutMs: 35_000, cols: 180, rows: 40, env: process.env }, (_error, chunk) => {
        if (chunk) {
          terminal = (terminal + chunk).slice(-48_000);
          screen.write(chunk);
        }
      });
      child.then(exit => { terminalExit = exit; }, () => { terminalExit = { exitCode: null }; });
      return awaitRequest(0, message);
    };
    const send = async (message, wanted, effort, index) => {
      const previous = main()[index - 1];
      const end = `MAGIC-tui-finished-${index + 1}`;
      wire.queue.push({ content: end });
      sendKeys(message);
      const row = await awaitRequest(index, message);
      verifyRequest(row, previous, message, wanted, effort);
      await awaitScreen(end);
      return row;
    };
    try {
      await fun({ first, send, sendKeys, awaitScreen, awaitRequest, main, record, screenText });
    } finally {
      record({ requests: wire.requests.slice(from).map(requestFacts), nativeTerminalOutput: terminal.length > 0 });
      if (child) {
        if (!terminalExit) tty.write('/quit\r');
        const close = await Promise.race([child.then(result => ({ result })), Bun.sleep(2_000).then(() => null)]).catch(() => null);
        if (!close) tty.kill();
        const final = await child.catch(() => null);
        record({ tuiClosed: final !== null, graceful: !!close && !final?.cancelled && final?.exitCode === 0,
          tuiExitCode: final?.exitCode ?? null, exitedBeforeModelRequest: final !== null && main().length === 0 });
        if (main().length === 0) {
          const lines = Array.from({ length: screen.buffer.active.length },
            (_, i) => screen.buffer.active.getLine(i)?.translateToString(true) ?? '');
          console.error(lines.filter(line => /model|provider|error|auth|type to search|magic-loopback/i.test(line))
            .slice(-15).join('\n').replaceAll(root, '<隔离根>').replaceAll(dirname(cli), '<锁定包>').slice(0, 1000));
        }
      }
      screen.dispose();
      wire.queue.length = 0;
    }
  });
  try {
    await run('首发、续发、双思考词与正文边界', async ({ first, send, awaitScreen, record, screenText }) => {
      const message = input('tui-first', '😀请 ultrathink！再说 ultrathink。 jevify jevify。');
      verifyRequest(await first(message, { content: 'MAGIC-tui-finished-1 助手正文 chillax jevify' }), undefined,
        message, ['ultrathink', 'jevify'], 'high');
      await awaitScreen('MAGIC-tui-finished-1');
      await awaitScreen(message);
      assert.ok(!notices.some(({ signature }) => screenText().includes(signature)), '隐藏提示出现在终端可见内容');
      record({ originalVisibleInTerminal: true, hiddenNoticesVisible: false });
      await send(input('tui-boundaries', ignored.filter(text => !text.includes('\n')).join(' ; ')), [], 'high', 1);
      await send(input('tui-chill', 'ultrathink chillax jevify orchestrate workflowz'), ['ultrathink', 'chillax', 'jevify'], 'low', 2);
      await send(input('tui-after', '固定档下次无词。'), [], 'low', 3);
    });
    await run('代码围栏边界', async ({ first, awaitScreen }) => {
      const message = input('tui-fenced', '\n' + ignored.filter(text => text.includes('\n')).join('\n\n'));
      verifyRequest(await first(message), undefined, message, [], 'high');
      await awaitScreen('MAGIC-tui-finished-1');
    });
    await run('开关关闭与无 eval / task', async ({ first, main, awaitScreen }) => {
      const message = input('tui-deps', 'ultrathink chillax jevify orchestrate workflowz');
      verifyRequest(await first(message), undefined, message, [], 'high');
      assert.ok(!main()[0].tools.includes('eval') && !main()[0].tools.includes('task'));
      await awaitScreen('MAGIC-tui-finished-1');
    }, { tools: ['read', 'bash', 'wait'], settings: { magicKeywords: { ultrathink: false, chillax: false } } });
    await run('总开关关闭', async ({ first, awaitScreen }) => {
      const message = input('tui-global-off', 'ultrathink chillax jevify orchestrate workflowz');
      verifyRequest(await first(message), undefined, message, [], 'high');
      await awaitScreen('MAGIC-tui-finished-1');
    }, { settings: { magicKeywords: { enabled: false } } });
    await run('原生自动档高低并在下轮重新判定', async ({ first, send, awaitScreen, record }) => {
      const classifiers = () => wire.requests.filter(row => row.kind === 'classifier').length;
      const initial = classifiers();
      const message = input('tui-auto-ultra', 'ultrathink');
      verifyRequest(await first(message), undefined, message, ['ultrathink'], 'xhigh');
      await awaitScreen('MAGIC-tui-finished-1');
      await send(input('tui-auto-both', 'ultrathink chillax'), ['ultrathink', 'chillax'], 'low', 1);
      assert.equal(classifiers(), initial);
      await send(input('tui-auto-after', '普通后续。'), [], 'medium', 2);
      record({ classifierAfterBoth: classifiers() - initial });
      assert.equal(classifiers() - initial, 1);
    }, { level: 'auto' });
    for (const [model, effort] of [[staticModel, 'high'], [plain, null]]) {
      await run(`模型 ${model} 不支持逐消息降档`, async ({ first, awaitScreen }) => {
        const message = input('tui-model', 'ultrathink chillax');
        verifyRequest(await first(message), undefined, message, ['ultrathink', 'chillax'], effort);
        await awaitScreen('MAGIC-tui-finished-1');
      }, { model });
    }
    await run('显式关闭思考：提示不提升档位', async ({ first, send, awaitScreen }) => {
      const message = input('tui-off-base', '常规正文。');
      const prior = await first(message);
      verifyRequest(prior, undefined, message, []);
      await awaitScreen('MAGIC-tui-finished-1');
      await send(input('tui-thinking-off', 'chillax'), ['chillax'], prior.effort, 1);
    }, { level: 'off' });
    for (const [behavior, key] of [['steer', '\r'], ['followUp', '\x11'], ['withdraw', '\x11']]) {
      await run(`TUI ${behavior}`, async ({ first, sendKeys, awaitScreen, awaitRequest, main, send, record }) => {
        const gate = wire.gate();
        const pending = input(`tui-${behavior.toLowerCase()}`, 'chillax chillax jevify');
        try {
          const one = await first(input(`tui-hold-${behavior.toLowerCase()}`), { gate });
          sendKeys(pending, key);
          await awaitScreen(behavior === 'steer' ? 'Steering ·' : 'After yield ·');
          await awaitScreen(`MAGIC-tui-${behavior.toLowerCase()}`);
          if (behavior === 'withdraw') {
            // Windows ConPTY 传递修饰箭头；原生 shift+up 取回待发项。
            sendKeys('', '\x1b[1;2A');
            await awaitScreen('Restored last queued message to editor');
            sendKeys('', '\x15');
            gate.resolve();
            await awaitScreen('MAGIC-tui-finished-1');
            await send(input('tui-withdraw-next'), [], 'high', 1);
            assert.ok(!main().some(row => row.exactInputs.some(text => text.includes(pending))));
            record({ restoredFromNativeQueue: true });
          } else {
            wire.queue.push({ content: 'MAGIC-tui-queued-finished' });
            gate.resolve();
            verifyRequest(await awaitRequest(1, pending), one, pending, ['chillax', 'jevify'], 'low');
            await awaitScreen('MAGIC-tui-queued-finished');
          }
          assert.equal(main().length, 2);
        } finally { gate.resolve(); }
      });
    }
  } finally {
    report.unexpectedRequests = wire.unexpected();
    wire.close();
  }
});
