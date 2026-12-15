/** 将同一套 GLSL 分发给本地静态工作台和可单文件离线打开的调色台。 */
import { readFileSync, writeFileSync } from 'node:fs';

const file = name => new URL(name, import.meta.url);
const read = name => readFileSync(file(name), 'utf8');
const data = (name, mime) => `data:image/${mime};base64,${readFileSync(file(name)).toString('base64')}`;
const surface = read('surface.glsl').replace('#include "lighting.glsl"', () => read('lighting.glsl'));
const source = { surface, ejecta: read('ejecta.glsl') };
writeFileSync(file('shaders.js'), `// 由 moon/build.mjs 从月面材质源文件生成。\nwindow.OmpMoonShaders = ${JSON.stringify(source, null, 2)};\n`);

const html = read('../index.html')
  .replace(/<title>[\s\S]*?(?=<link rel="stylesheet" href="\.\/styles.css")/, '<title>omp-bot · 深色月面实验</title>\n')
  .replace(/<link rel="stylesheet" href="\.\/([\w-]+\.css)" \/>/g, (_, name) => `<style>${read('../'+name)}</style>`)
  .replace('./moon/idle.webp', () => data('idle.webp','webp'))
  .replace(/<script src="\.\/([\w/-]+\.js)"><\/script>/g, (_, name) => {
    const moon = name === 'particles.js';
    let script = read('../'+name);
    if (moon) script = read('lab.js')+'\n'+script.replace('./moon/relief.png', () => data('relief.png','png'));
    if (name === 'pi-sculpture.js') {
      script = script.replace('const startTs = performance.now();','let lastFrame = -1;')
        .replace('const t = (now - startTs) * 0.001;', `const t = window.OmpParticles.time;
          if (lastFrame===t) { rafId=requestAnimationFrame(render); return; }
          lastFrame = t;`);
    }
    return (moon ? read('controls.html') : '')+'\n<script>\n'+script.replace(/<\/script/gi,'<\\/script')+'\n</script>';
  })
  .replace('</body>', `<script>
    OmpProtoAPI.setState({navMode:'new',newLocationMode:'worktree',collapsedProjects:{'omp-bot':true},overviewOpen:false});
  </script>\n</body>`);
writeFileSync(file('../moon-lab.html'),html);
