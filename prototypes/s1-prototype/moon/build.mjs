/** 在现有原型的两道 GPU 渲染之间插入实验分支，内联原始界面和地形，双击即可离线比较。 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const read = name => readFileSync(path.join(root,name),'utf8');
const atlas = readFileSync(path.join(root,'relief.png')).toString('base64');
let engine = read('../particles.js');
function insert(anchor, replacement) {
  if (!engine.includes(anchor)) throw Error('原型渲染入口已改变：'+anchor);
  engine = engine.replace(anchor, () => replacement);
}
const terrain = read('surface.glsl').replace('#include "lighting.glsl"', () => read('lighting.glsl'));
insert('      // 深色：忠实复刻',terrain+'\n      // 深色：忠实复刻');
insert('        // 2x2 像素级点阵',`        if (uMoon) {
          fragColor=vec4(lunar(px)*uIntensity,uIntensity);
          return;
        }
        // 2x2 像素级点阵`);
insert('      uniform float uDpr;',`      uniform float uDpr;
      uniform vec3 uImpact;
      uniform bool uCorona;
      uniform vec2 uAnchor;
      ${read('ejecta.glsl')}`);
insert('        // 覆盖整个工作台对角线',`        if (uCorona) { eject(center,radius); return; }
        // 覆盖整个工作台对角线`);
insert('      function resizeGL() {',`      const moon = Moon.bind(gl,bgProg,ptProg);
      function resizeGL() {
        Moon.resize();`);
insert('const elapsed = ((now || performance.now()) - startTime) * 0.001;', 'const elapsed = Moon.clock(now || performance.now());');
insert('        gl.drawArrays(gl.TRIANGLES, 0, 6);',`        moon.terrain(isHero && !isLight);
        gl.drawArrays(gl.TRIANGLES, 0, 6);`);
insert('          gl.drawArrays(gl.POINTS, 0, PARTICLE_COUNT);',`          gl.drawArrays(gl.POINTS, 0, PARTICLE_COUNT);
          moon.dust(isHero,PARTICLE_COUNT);`);
insert('        renderGL(now);','        if (Moon.tick()) renderGL(now);');
insert('        if (level === "off") return;',`        if (level === "off") { Moon.clock(now || performance.now()); return; }`);
const lab = read('lab.js').replace('{{RELIEF}}',atlas);
const base = read('../index.html');
const output = base.replace(/<title>[\s\S]*?<link rel="stylesheet" href="\.\/styles.css" \/>/,
    () => `<title>omp-bot · 深色月面实验</title>\n<style>${read('../styles.css')}</style>`)
  .replace(/<script src="\.\/([\w-]+\.js)"><\/script>/g, (_,file)=>{
    let source=file==='particles.js' ? `${lab}\n${engine}` : read('../'+file);
    if (file==='pi-sculpture.js') {
      source=source.replace('const startTs = performance.now();','let lastFrame = -1;')
        .replace('const t = (now - startTs) * 0.001;', `const t = Moon.time();
        if (lastFrame===t) { rafId=requestAnimationFrame(render); return; }
        lastFrame = t;`);
    }
    return (file==='particles.js' ? read('controls.html') : '')+'\n<script>\n'+source.replace(/<\/script/gi,'<\\/script')+'\n</script>';
  }).replace('</body>',`<script>
    OmpProtoAPI.setState({navMode:'new',newLocationMode:'worktree',collapsedProjects:{'omp-bot':true},overviewOpen:false});
    if (OmpParticles.backend!=='webgl2-28k') {
      document.querySelector('#moonBar').textContent='月面预览需要 WebGL2，请开启浏览器的图形加速。';
    }
  </script>\n</body>`);
writeFileSync(path.join(root,'../moon-lab.html'),output);
