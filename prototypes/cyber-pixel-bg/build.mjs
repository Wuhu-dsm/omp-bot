/**
 * 将赛博霓虹像素背景三方案裁决台打包为单文件零依赖离线 HTML
 *
 * 输出位置：out/cyber-pixel-bg/cyber-pixel-lab.html
 * 使用方式：bun prototypes/cyber-pixel-bg/build.mjs
 */

import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(rootDir, '../..');
const outDir = resolve(repoRoot, 'out/cyber-pixel-bg');
const outHtmlPath = resolve(outDir, 'cyber-pixel-lab.html');
const tempEntry = resolve(outDir, '.entry.mjs');

mkdirSync(outDir, { recursive: true });
writeFileSync(
  tempEntry,
  `import { bootCyberPixelLab } from ${JSON.stringify(resolve(rootDir, 'src/lab-app.js'))};\nbootCyberPixelLab();\n`,
  'utf8',
);

const bundled = await Bun.build({
  entrypoints: [tempEntry],
  target: 'browser',
  format: 'iife',
  minify: false,
});

unlinkSync(tempEntry);

if (!bundled.success) {
  console.error('裁决台打包失败：', bundled.logs);
  process.exit(1);
}

const appScript = (await bundled.outputs[0].text()).replace(/<\/script/gi, '<\\/script');
const styles = `${readFileSync(resolve(rootDir, 'styles.css'), 'utf8')}\n${readFileSync(resolve(rootDir, 'workbench.css'), 'utf8')}`;
const indexHtml = readFileSync(resolve(rootDir, 'index.html'), 'utf8');

const singleFileHtml = indexHtml
  .replace(
    /<link rel="stylesheet" href="\.\/styles\.css" \/>\s*<link rel="stylesheet" href="\.\/workbench\.css" \/>/,
    () => `<style>\n${styles}\n</style>`,
  )
  .replace(/<script type="module">[\s\S]*?<\/script>/, () => `<script>\n${appScript}\n</script>`);

writeFileSync(outHtmlPath, singleFileHtml, 'utf8');

const sizeKb = (Buffer.byteLength(singleFileHtml, 'utf8') / 1024).toFixed(1);
console.log(`已生成单文件离线裁决台：${outHtmlPath} (${sizeKb} KB)`);
