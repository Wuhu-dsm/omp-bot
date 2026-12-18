/** 仅在构建机取本地静态图标，交付物没有框架、外链或本机数据。 */
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = import.meta.dir;
const load = name => readFileSync(resolve(dir, name), 'utf8');
const desktop = createRequire(resolve(dir, '../../apps/desktop/package.json'));
const { createElement } = desktop('react');
const { renderToStaticMarkup } = desktop('react-dom/server');
const library = desktop('lucide-react');
const icons = {};
for (const name of readdirSync(dir).filter(name => name.endsWith('.js'))) {
  for (const [, key] of load(name).matchAll(/\bicon\(['"](\w+)['"]/g)) {
    if (icons[key]) continue;
    if (!library[key]) throw Error(`找不到图标：${key}`);
    icons[key] = renderToStaticMarkup(createElement(library[key], { size: 17, strokeWidth: 1.75, 'aria-hidden': true }));
  }
}
const bundle = await Bun.build({ entrypoints: [resolve(dir, 'app.js')], target: 'browser', format: 'iife',
  define: { GLASS_ICONS: JSON.stringify(icons) } });
if (!bundle.success) throw new AggregateError(bundle.logs, '打包失败');
const js = await bundle.outputs[0].text();
const html = load('index.html').replace(/<link rel="stylesheet" href="([\w.-]+)">/g, (_, file) => `<style>${load(file)}</style>`)
  .replace('<script type="module" src="app.js"></script>', () => `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`);
const out = resolve(dir, '../../out/glass-workbench');
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, 'omp-bot.html'), html);
writeFileSync(resolve(out, '试用说明.md'), load('REVIEW.md'));
console.log(resolve(out, 'omp-bot.html'));
