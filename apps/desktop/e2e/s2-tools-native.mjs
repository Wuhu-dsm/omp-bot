/** Win32 实景只在新建隔离 desktop 捕获自己创建的窗口；不切换系统桌面，也不发送任何输入。 */
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { button, cold } from './s2-drive.mjs';
import { GateError, check } from './s2-profile.mjs';
import { computerRow, enableReadOnly, evalCall } from './s2-tools-computer.mjs';
import { request, sdkHistory } from './s2-tools-view.mjs';

const isolatedName = process.env.OMP_S2_TOOLS_ISOLATED_DESKTOP;
const firstPartyName = /^OMP-S2-[0-9a-f]{24}$/;
const powershell = 'powershell.exe';
const psArgs = script => ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
const blocked = message => new GateError(message, '原生环境阻塞');

const identify = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class S2DesktopName {
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool GetUserObjectInformation(IntPtr h, int index, StringBuilder name, int size, out int length);
}
'@
$buf = New-Object System.Text.StringBuilder 256
$bytes = 0
if (-not [S2DesktopName]::GetUserObjectInformation([S2DesktopName]::GetThreadDesktop([S2DesktopName]::GetCurrentThreadId()), 2, $buf, 512, [ref]$bytes)) { exit 3 }
[Console]::WriteLine($buf.ToString())`;

const launch = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class S2PrivateDesktop {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] internal struct Start {
    public int size;
    public string reserved, desktop, title;
    public int x, y, width, height, xChars, yChars, fill, flags;
    public short show, bytes;
    public IntPtr reserved2, stdin, stdout, stderr;
  }
  [StructLayout(LayoutKind.Sequential)] internal struct ProcessInfo {
    public IntPtr process, thread;
    public int processId, threadId;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, int access, IntPtr attrs);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string binary, StringBuilder command, IntPtr procAttrs, IntPtr threadAttrs, bool inherit, uint flags, IntPtr env, string directory, ref Start start, out ProcessInfo info);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr handle, out int code);
  public static int Run(string desktop, string binary, string args) {
    IntPtr owned = CreateDesktop(desktop, IntPtr.Zero, IntPtr.Zero, 0, 0x01ff, IntPtr.Zero);
    if (owned == IntPtr.Zero) throw new Win32Exception();
    try {
      var start = new Start { size = Marshal.SizeOf(typeof(Start)), desktop = desktop, flags = 0x100,
        stdin = GetStdHandle(-10), stdout = GetStdHandle(-11), stderr = GetStdHandle(-12) };
      ProcessInfo process;
      if (!CreateProcess(binary, new StringBuilder(args), IntPtr.Zero, IntPtr.Zero, true, 0x08000000, IntPtr.Zero, null, ref start, out process)) throw new Win32Exception();
      try {
        if (WaitForSingleObject(process.process, 0xffffffff) != 0) return 3;
        int code;
        if (!GetExitCodeProcess(process.process, out code)) throw new Win32Exception();
        return code;
      } finally { CloseHandle(process.thread); CloseHandle(process.process); }
    } finally { CloseDesktop(owned); }
  }
}
'@
try { exit [S2PrivateDesktop]::Run($env:OMP_S2_TOOLS_ISOLATED_DESKTOP, $env:OMP_S2_TOOLS_ISOLATED_BINARY, $env:OMP_S2_TOOLS_ISOLATED_COMMAND) }
catch { [Console]::Error.WriteLine('无法创建独立 Win32 desktop 或启动其离屏进程'); exit 3 }`;

/** 只创建并继承新的命名 desktop，从不打开、枚举或切换用户输入桌面。 */
export async function runPrivateDesktop(file) {
  if (process.platform !== 'win32') throw blocked('独立 Win32 desktop 仅适用于 Windows');
  const desktop = `OMP-S2-${randomBytes(12).toString('hex')}`;
  const env = { ...process.env, OMP_S2_TOOLS_ISOLATED_DESKTOP: desktop, OMP_S2_TOOLS_ISOLATED_BINARY: process.execPath,
    OMP_S2_TOOLS_ISOLATED_COMMAND: `"${process.execPath}" "${file}" tools-computer-screenshot` };
  return new Promise((resolve, reject) => {
    const child = spawn(powershell, psArgs(launch), { env, stdio: 'inherit', windowsHide: true });
    child.once('error', () => reject(blocked('没有可用的 PowerShell / Win32 desktop 创建环境')));
    child.once('close', code => resolve(code ?? 3));
  });
}

async function privateDesktop() {
  if (process.platform !== 'win32' || !firstPartyName.test(isolatedName ?? '')) {
    throw blocked('未在隔离 Win32 desktop 内；使用 --private-desktop 启动。普通桌面从不读取屏幕、窗口或输入焦点。');
  }
  const result = await promisify(execFile)(powershell, psArgs(identify), { windowsHide: true, timeout: 12000 })
    .catch(() => { throw blocked('无法通过 Win32 确认进程所在的非默认 desktop；未创建截图窗口'); });
  if (result.stdout.trim() !== isolatedName) throw blocked('进程未继承本次隔离 desktop；未创建截图窗口');
}

async function windowFixture(ctx) {
  const title = `OMP-S2-fixture-${randomBytes(8).toString('hex')}`;
  // 每次改变空间排列；旧记录、空图或别的窗口不能通过位置和颜色检查。
  const colors = ['#fa256d', '#25cef1', '#3fd837', '#d5c320'];
  const shift = randomBytes(1)[0] % colors.length;
  const codes = [...colors.slice(shift), ...colors.slice(0, shift)];
  const id = await ctx.win.app.evaluate(async ({ BrowserWindow }, { title, codes }) => {
    const fixture = new BrowserWindow({ show: false, focusable: false, skipTaskbar: true, frame: false,
      autoHideMenuBar: true, width: 480, height: 320, title, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    const tiles = codes.map(color => `<span style="background:${color}"></span>`).join('');
    await fixture.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<title>${title}</title><style>body{margin:0;height:100vh;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr}</style>${tiles}`)}`);
    // Native Win32 枚举不保证返回隐藏窗口；只在专用 desktop 显示且不激活测试窗口。
    fixture.showInactive();
    if (!fixture.isVisible() || fixture.isFocused()) throw new Error('fixture did not remain inactive');
    return String(fixture.getNativeWindowHandle().readBigUInt64LE());
  }, { title, codes });
  check(/^[1-9][0-9]{1,19}$/.test(id), '隔离窗口没有可验证的 Win32 HWND');
  return { title, id, codes };
}

async function actualPixels(img, codes) {
  await img.waitFor();
  const pixels = await img.evaluate(async image => {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return [[.25, .25], [.75, .25], [.25, .75], [.75, .75]].map(([x, y]) =>
      Array.from(context.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data).slice(0, 3));
  });
  if (pixels.every(rgb => rgb.every(value => value < 15))) throw blocked('Win32 在独立非输入 desktop 仅返回了黑帧；未尝试前台或普通桌面捕获');
  return pixels.every((rgb, i) => rgb.every((value, n) => Math.abs(parseInt(codes[i].slice(1 + n * 2, 3 + n * 2), 16) - value) < 12));
}

async function capture(ctx, root, record, fixture, stage) {
  const { panel } = await computerRow(ctx, root, record.id, 'complete', 'screenshot');
  const thumbnail = panel.getByRole('button', { name: '预览电脑截图 1' });
  check(await actualPixels(thumbnail.getByRole('img'), fixture.codes), '原生截图像素不是本次自有窗口的色块');
  await thumbnail.scrollIntoViewIfNeeded();
  await ctx.shot(`${stage}-native-thumbnail`);
  await thumbnail.click();
  const preview = ctx.page.getByRole('complementary', { name: '文件预览' });
  check(await actualPixels(preview.getByRole('img', { name: '电脑截图 1' }), fixture.codes), '放大预览没有真实捕获的同一张原图');
  await ctx.shot(`${stage}-native-preview`);
  await button(preview, '关闭预览').click();
}

export const scenarios = { 'tools-computer-screenshot': {
  budget: 3, offline: !firstPartyName.test(isolatedName ?? ''), prepare: privateDesktop,
  settings: { tools: { approval: { eval: 'allow' } } },
  async run(ctx) {
    ctx.phase('专用 Win32 desktop 自有窗口后台截图');
    await enableReadOnly(ctx);
    const fixture = await windowFixture(ctx);
    const run = await request(ctx, '隔离窗口截图', [evalCall(`const win = await computer.window(${JSON.stringify(fixture.id)}); if (win.title !== ${JSON.stringify(fixture.title)} || win.focused) throw new Error("S2_FIXTURE_SCOPE"); const shot = await win.screenshot(); print(JSON.stringify({ width: shot.width, height: shot.height, covered: !!shot.covered, locked: !!shot.screenLocked }));`)]);
    const [record] = await run.complete();
    const history = await run.file();
    const result = (await sdkHistory(history, [record])).get(record.id);
    const text = result.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
    const image = record.end?.payload?.computer?.find(activity => activity.action === 'screenshot');
    if (image?.capture) {
      const { panel } = await computerRow(ctx, run.current, record.id, 'complete', 'screenshot');
      await panel.locator(`[data-computer-shot-unavailable=${image.capture}]`).waitFor();
      check(!await panel.locator('[data-computer-shot] img').count(), '原生报告受保护或无图却仍渲染了图片');
      await ctx.shot('native-screenshot-unavailable');
    }
    if (/no window matches|unsupported|unavailable|access is denied|screenLocked|"covered":true|"locked":true/i.test(text) || image?.capture) {
      throw blocked('原生后端无法在独立非输入 desktop 捕获目标窗口或只返回受保护/遮挡画面；未重试、未切换桌面、未接管');
    }
    check(!result.isError && result.content.some(part => part.type === 'image') && image?.images?.length === 1 &&
      record.end.payload?.evalImages?.some(ref => ref.ref === image.images[0].ref), '原生图片与同一次 Eval 的真实结果引用不一致');
    await capture(ctx, run.current, record, fixture, 'live');
    const reopened = await cold(ctx, run.tag, history);
    await capture(ctx, reopened.turn, record, fixture, 'cold');
    const ref = image.images[0].ref;
    const crossScope = await ctx.page.evaluate(({ ref, history, id }) => Promise.all([
      window.ompDesktop.cold.readImage(ref, { session: history, callId: `${id}-other` }),
      window.ompDesktop.cold.readImage(ref),
    ]), { ref, history, id: record.id });
    check(crossScope.every(value => value === null), '真实电脑图片跨调用或在无授权下可读');
    await reopened.unchanged();
    ctx.passed('缩略图、只读放大和冷重开显示同一自有窗口的真实原生像素', { nativeImages: 1, input: false });
    // 当前是已核验没有 Worker 的冷读窗口。保留窗口供 cold() 取关闭前证据；
    // 只使这次隔离运行生成的确切内容地址过期，不改真实 SDK 会话或页面状态。
    const hash = /^blob:sha256:([a-f0-9]{64})$/.exec(ref)?.[1];
    check(hash, '无法将过期场景限制到本次生成的图像');
    const blob = join(ctx.agent, 'blobs', hash);
    check(createHash('sha256').update(await readFile(blob)).digest('hex') === hash, '过期夹具不是本次截图的原始存档');
    await unlink(blob);
    const expired = await cold(ctx, run.tag, history);
    const { panel } = await computerRow(ctx, expired.turn, record.id, 'complete', 'screenshot');
    await panel.locator('[data-computer-shot-unavailable=expired]').waitFor();
    check(!await panel.locator('[data-computer-shot] img').count(), '已过期截图被其他图片或实时截屏补齐');
    await ctx.shot('cold-native-expired');
    await expired.unchanged();
    ctx.passed('截图授权限于同会话同调用，过期后无像素且不重新截图');
  },
} };
