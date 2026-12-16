/** 保留 Streamdown 的增量高亮缓存，仅替换它在生产环境引用的 Shiki 入口。 */
import { createBundledHighlighter } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { bundledLanguages } from 'shiki/langs';

export { bundledLanguages, bundledLanguagesInfo } from 'shiki/langs';

/** 保留完整语法目录，只打包桌面双主题，不引入备用的 WASM 引擎。 */
export const createHighlighter = createBundledHighlighter({
  langs: bundledLanguages,
  themes: {
    'github-light': () => import('shiki/themes/github-light.mjs'),
    'github-dark': () => import('shiki/themes/github-dark.mjs'),
  },
  engine: () => createJavaScriptRegexEngine({ forgiving: true }),
});
