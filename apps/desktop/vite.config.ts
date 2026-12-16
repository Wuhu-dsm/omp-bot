/** 所有资源走相对路径，离线桌面不启动开发服务器。 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { prototypeMoon } from './prototype-moon.ts';

const shikiEntry = normalizePath(fileURLToPath(new URL('./src/renderer/components/markdown/shiki-desktop.ts', import.meta.url)));
const reliefPart = 'virtual:desktop-relief/';
const unpackGrammar = 'virtual:desktop-unpack-grammar';
const inlineRelief = /[\\/]s1-prototype[\\/]moon[\\/]relief\.png\?inline$/;
const shikiGrammar = /[\\/]@shikijs[\\/]langs[\\/]dist[\\/][^\\/]+\.mjs$/;
const grammarDeclaration = /^const lang = Object\.freeze\(JSON\.parse\((".+")\)\)\r?$/m;

/** 大资源仍从本地加载；不改纹理像素，不移除任何语法或别名。 */
function offlineRendererData(): Plugin {
  const parts: string[] = [];
  return {
    name: 'omp-offline-renderer-data',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === 'shiki' && importer && /[\\/]@streamdown[\\/]code[\\/]/.test(importer)) return shikiEntry;
      if (source.startsWith(reliefPart) || source === unpackGrammar) return `\0${source}`;
    },
    async load(id) {
      if (id === `\0${unpackGrammar}`) {
        return `export default (data) => new Response(
          new Blob([Uint8Array.fromBase64(data)]).stream().pipeThrough(new DecompressionStream('gzip'))
        ).json();`;
      }
      if (id.startsWith(`\0${reliefPart}`)) {
        return `export default ${JSON.stringify(parts[Number(id.slice(reliefPart.length + 1))])};`;
      }
      if (!inlineRelief.test(id)) return;
      const path = id.slice(0, -'?inline'.length);
      this.addWatchFile(path);
      const data = await readFile(path, 'base64');
      parts.length = 0;
      const imports: string[] = [];
      // file 窗口无法把普通文件图片上传为 WebGL 纹理，保留原来的 data URL。
      const partSize = 420_000;
      for (let offset = 0; offset < data.length; offset += partSize) {
        imports.push(`import(${JSON.stringify(`${reliefPart}${parts.length}`)})`);
        parts.push(data.slice(offset, offset + partSize));
      }
      return {
        code: `const parts = await Promise.all([${imports.join(',')}]);
          export default 'data:image/png;base64,' + parts.map(part => part.default).join('');`,
        moduleType: 'js',
      };
    },
    transform(code, id) {
      if (code.length < 250_000 || !shikiGrammar.test(id)) return;
      // 保留原模块的导入和导出，按需解压体积最大的 TextMate 数据。
      const declaration = grammarDeclaration.exec(code);
      if (!declaration) this.error(`无法识别大型 Shiki 语法的声明：${id}`);
      const data = gzipSync(JSON.parse(declaration[1])).toString('base64');
      return {
        code: `import unpackGrammar from ${JSON.stringify(unpackGrammar)};\n` +
          code.replace(grammarDeclaration, `const lang = Object.freeze(await unpackGrammar("${data}"))`),
        map: null,
      };
    },
  };
}

export default defineConfig({
  base: './', plugins: [prototypeMoon(), offlineRendererData(), react(), tailwindcss()],
  build: {
    outDir: 'dist/renderer', target: 'esnext', reportCompressedSize: false,
    rolldownOptions: {
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          includeDependenciesRecursively: false,
          maxSize: 360_000,
          groups: [
            { name: 'react', test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ },
            { name: 'terminal', test: /[\\/]node_modules[\\/]@xterm[\\/]/ },
            { name: 'syntax', test: /[\\/]node_modules[\\/](?:shiki|@shikijs|@streamdown)[\\/]/, entriesAware: true },
            { name: 'workbench-vendor', test: /[\\/]node_modules[\\/]/, entriesAware: true },
          ],
        },
      },
    },
  },
  logLevel: 'warn',
});
