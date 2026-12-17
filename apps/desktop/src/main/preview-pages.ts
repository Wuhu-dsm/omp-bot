/** 每个网页独占临时来源。沙箱允许页面脚本，但没有工作台权限、网络或通用文件协议。 */
import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { BrowserWindow } from 'electron';

const types: Readonly<Record<string, string>> = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg',
};
const scheme = 'omp-page';
// 沙箱内的按键不会冒泡到工作台。只发出关闭请求，主文档另行验证来源和焦点。
const escapeScript = `<script>addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) parent.postMessage('omp-page:escape', '*');
});</script>`;

/** 仅正文打开的磁盘网页可引用同目录静态资源，历史快照禁止回读磁盘。 */
export function installPages(win: BrowserWindow) {
  const pages = new Map<string, { html: string; root?: string }>();
  const { webContents } = win;
  const protocol = webContents.session.protocol;
  protocol.handle(scheme, async request => {
    const url = new URL(request.url);
    const page = pages.get(url.hostname);
    if (!page || request.method !== 'GET') return new Response(null, { status: 403 });
    const origin = `${scheme}://${url.hostname}`;
    const headers = {
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' ${origin}; ` +
        `style-src 'unsafe-inline' ${origin}; img-src ${origin} data: blob:; media-src ${origin} data: blob:; ` +
        `font-src ${origin} data:; base-uri 'none'; form-action 'none'; frame-src 'none'`,
    };
    if (url.pathname === '/') return new Response(page.html + escapeScript, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    if (page.root) {
      try {
        const asset = decodeURIComponent(url.pathname.slice(1));
        const type = types[extname(asset).toLowerCase()];
        if (!type || /[:\\\x00]|^\/|(?:^|\/)\.\.(?:\/|$)/.test(asset)) return new Response(null, { status: 403 });
        const path = await realpath(resolve(page.root, asset));
        const local = relative(page.root, path);
        if (local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local) || types[extname(path).toLowerCase()] !== type) {
          return new Response(null, { status: 403 });
        }
        const info = await stat(path);
        if (info.isFile() && info.size <= 20 * 1024 * 1024) {
          return new Response(await readFile(path), { headers: { ...headers, 'Content-Type': type, 'Access-Control-Allow-Origin': '*' } });
        }
      } catch (error) {
        if (!(error instanceof URIError) && !['ENOENT', 'ENOTDIR', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      }
    }
    return new Response(null, { status: 404 });
  });
  webContents.on('will-frame-navigate', event => {
    if (!event.isMainFrame && !event.url.startsWith(`${scheme}://`)) event.preventDefault();
  });
  win.once('closed', () => protocol.unhandle(scheme));
  return {
    mount(html: string, file?: string) {
      if (file && !/\.html?$/i.test(file)) throw new Error('只有网页可以加载相邻资源');
      const id = randomUUID();
      pages.set(id, { html, root: file ? dirname(file) : undefined });
      return `${scheme}://${id}/`;
    },
    release(url: string) { pages.delete(new URL(url).hostname); },
    /** 页面重载时回收全部已挂载的沙箱预览页。 */
    clear() { pages.clear(); },
  };
}
