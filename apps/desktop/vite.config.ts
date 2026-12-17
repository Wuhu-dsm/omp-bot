/** 所有资源走相对路径，离线桌面不启动开发服务器。 */
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const shikiEntry = normalizePath(fileURLToPath(new URL('./src/renderer/components/markdown/shiki-desktop.ts', import.meta.url)));
const unpackGrammar = 'virtual:desktop-unpack-grammar';
const langium = 'virtual:desktop-mermaid-langium';
const parserChunk = /[\\/]@mermaid-js[\\/]parser[\\/]dist[\\/]chunks[\\/]mermaid-parser\.core[\\/]chunk-.*\.mjs$/;
const shikiGrammar = /[\\/]@shikijs[\\/]langs[\\/]dist[\\/][^\\/]+\.mjs$/;
const grammarDeclaration = /^const lang = Object\.freeze\(JSON\.parse\((".+")\)\)\r?$/m;

/** 大资源仍从本地加载；不移除任何语法或别名。 */
function offlineRendererData(): Plugin {
  let languageCore: string | undefined;
  return {
    name: 'omp-offline-renderer-data',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === 'shiki' && importer && /[\\/]@streamdown[\\/]code[\\/]/.test(importer)) return shikiEntry;
      if (source === unpackGrammar || source === langium) return `\0${source}`;
    },
    async load(id) {
      if (id === `\0${langium}`) return languageCore;
      if (id === `\0${unpackGrammar}`) {
        return `export default (data) => new Response(
          new Blob([Uint8Array.fromBase64(data)]).stream().pipeThrough(new DecompressionStream('gzip'))
        ).json();`;
      }
      return undefined;
    },
    transform(code, id) {
      if (code.length < 250_000) return;
      // @mermaid-js/parser 将 Langium 与所有图语法预捆为一个大模块，沿上游生成边界恢复静态导入。
      if (parserChunk.test(id)) {
        const boundary = code.indexOf('// src/language/generated/ast.ts');
        if (boundary < 0) this.error('无法识别 Mermaid 解析器生成边界');
        const api = '__name, lib_exports, AbstractAstReflection, DefaultTokenBuilder, DefaultValueConverter, ' +
          'createDefaultCoreModule, createDefaultSharedCoreModule, inject, EmptyFileSystem, loadGrammarFromJson';
        languageCore = `${code.slice(0, boundary)}\nexport { ${api} };`;
        return { code: `import { ${api} } from "${langium}";\n${code.slice(boundary)}`, map: null };
      }
      if (!shikiGrammar.test(id)) return;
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
  base: './', plugins: [offlineRendererData(), react(), tailwindcss()],
  build: {
    outDir: 'dist/renderer', target: 'esnext', reportCompressedSize: false,
    // file:// 窗口不能跨源拉取公式字体，其他资源仍遵守默认阈值。
    assetsInlineLimit: file => /[\\/]KaTeX_[^\\/]+\.woff2$/.test(file) || undefined,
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
            { name: 'renderer-panels', test: /[\\/]src[\\/]renderer[\\/](?:panels|usage)[\\/]/ },
            { name: 'renderer-stream', test: /[\\/]src[\\/]renderer[\\/](?:stream|components[\\/]markdown)[\\/]/ },
            { name: 'renderer-workspace', test: /[\\/]src[\\/]renderer[\\/](?:subagents|terminal|plan|review|jobs|overview)[\\/]/ },
          ],
        },
      },
    },
  },
  logLevel: 'warn',
});
