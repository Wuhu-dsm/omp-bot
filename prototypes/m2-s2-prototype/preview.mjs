/** 单独运行的原型宿主：静态文件白名单、同源设置请求，不连接正式桌面或会话。 */
import { join } from 'node:path';
import { prepareProfile } from './profile.mjs';

const profile = await prepareProfile();
const { openSubagentSettings } = await import('../../packages/worker/src/adapter/verification/subagent-settings.mjs');
const settings = await openSubagentSettings(profile);
const root = import.meta.dir;
const route = '/prototypes/m2-s2-prototype/';
const files = new Map([
  ['/prototypes/m2-s1-review/tokens.css', '../m2-s1-review/tokens.css'],
  ['/prototypes/m2-s1-prototype/composer.css', '../m2-s1-prototype/composer.css'],
  ['/prototypes/m2-s1-review/icons.js', '../m2-s1-review/icons.js'],
  ['/prototypes/s1-prototype/moon/idle.webp', '../s1-prototype/moon/idle.webp'],
]);
for (const file of new Bun.Glob('*.{js,css,html}').scanSync(root)) files.set(route + file, file);
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" };
let queue = Promise.resolve();
async function configure(request) {
  const change = await request.json();
  const result = queue.then(() => settings(change));
  // 一次 SDK 保存及其回读完成后，再受理下一个页面的修改。
  queue = result.then(() => {}, () => {});
  return Response.json({ ...await result, context: profile.context }, { headers });
}

const server = Bun.serve({ hostname: '127.0.0.1', port: profile.port, maxRequestBodySize: 256 * 1024, idleTimeout: 120,
  async fetch(request, host) {
    const url = new URL(request.url);
    const denied = () => new Response(null, { status: 403 });
    if (request.headers.get('host') !== host.url.host) return denied();
    if (request.method === 'POST' && url.pathname === '/settings') {
      if (request.headers.get('origin') !== host.url.origin || request.headers.get('content-type') !== 'application/json'
        || request.headers.get('x-omp-review') !== 'subagents') return denied();
      try { return await configure(request); }
      catch (error) {
        const message = error instanceof SyntaxError ? '请检查提交的设置内容。' : error.message;
        return Response.json({ error: message }, { status: 400, headers });
      }
    }
    if (request.method !== 'GET') return denied();
    if (url.pathname === '/') return Response.redirect(host.url.origin + route + 'index.html' + url.search, 302);
    const file = files.get(url.pathname);
    if (!file) return new Response(null, { status: 404 });
    return new Response(Bun.file(join(root, file)), { headers });
  },
});
console.log(`子代理交互评审：${server.url.href}`);
console.log(profile.context.demo ? '对话为演示，设置写入隔离样例。' : '对话为演示，设置写入指定的项目与全局目录。');
if (profile.allowGeneration) console.log('已允许主动生成代理草稿，生成时将调用所选配置中的模型。');
