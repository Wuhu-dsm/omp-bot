/** 将本地插画、样式和脚本内嵌，单个文件即可离线打开。 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (file, format = 'utf8') => readFileSync(join(import.meta.dir, file), format);
const page = read('index.html')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, file) => `<style>${read(file)}</style>`)
  .replace(/src="(art\/[^"<>]+\.webp)"/g, (_, file) => `src="data:image/webp;base64,${read(file, 'base64')}"`)
  .replace(/<script src="([^"]+)"><\/script>/g, (_, file) => `<script>\n${read(file)}</script>`);
const output = join(import.meta.dir, '../../out/pelican-ride');
mkdirSync(output, { recursive: true });
const target = join(output, '鹈鹕兜风记.html');
writeFileSync(target, page);
console.log(target);
