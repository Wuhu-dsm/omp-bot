/** 只启动浏览器，不将用户文件交由系统按扩展名执行。 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { app } from 'electron';

/** 使用系统登记的网页处理程序。文件始终作为单独的 file URL 参数，不拼接命令。 */
export async function openInBrowser(path: string) {
  const url = pathToFileURL(path).href;
  const browser = process.platform === 'linux' ? 'x-www-browser'
    : (await app.getApplicationInfoForProtocol('https://example.org')).path;
  if (!browser) throw new Error('未找到默认浏览器');
  const mac = process.platform === 'darwin';
  const child = spawn(mac ? '/usr/bin/open' : browser, mac ? ['-a', browser, url] : [url], {
    detached: true, stdio: 'ignore', windowsHide: true,
  });
  await once(child, 'spawn');
  child.unref();
}
