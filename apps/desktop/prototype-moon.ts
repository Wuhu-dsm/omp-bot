/** 在 Vite 中引用原月面引擎；file 窗口的 WebGL 纹理必须使用同源数据。 */
import type { Plugin } from 'vite';

const reliefSource = "new URL('./moon/relief.png', document.currentScript.src || document.baseURI).href";

/** 仅替换原型中依赖 classic script 路径的纹理地址。 */
export function prototypeMoon(): Plugin {
  return {
    name: 'omp-prototype-moon',
    enforce: 'pre',
    transform(code, id) {
      if (!id.split('?', 1)[0].endsWith('/prototypes/s1-prototype/particles.js')) return;
      if (!code.includes(reliefSource)) this.error('原型月面纹理入口已变更');
      return {
        code: `import reliefUrl from './moon/relief.png?inline';\n${code.replace(reliefSource, () => 'reliefUrl')}`,
        map: null,
      };
    },
  };
}
