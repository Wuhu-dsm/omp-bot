// 把真实纹理、色板、字体、着色器和界面编入同一个文件。双击或复制到别处都能离线预览。
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const base = new URL('../../../',import.meta.url);
const read = path => readFileSync(new URL(path,base));
const data = (path, type='image/webp') => 'data:'+type+';base64,'+read(path).toString('base64');
const {baseWithoutBackground, landscapes, prototypeLandscapes} = JSON.parse(read('theme-colors.json'));
const classics = landscapes.map((t,classic)=>({
  ...t, classic, ink:baseWithoutBackground[t.mode].ink.srgb,
  sendFg:t.mode==='dark' ? t.stock : '#ffffff'
}));
const palette = [
  '// 由 pack.mjs 从 theme-colors.json 生成。',
  'window.gameThemes = ' + JSON.stringify(prototypeLandscapes,null,2) + ';',
  'window.classicThemes = ' + JSON.stringify(classics,null,2) + ';',
  'window.themes = [...gameThemes,...classicThemes];',''
].join('\n');
const textures = {
  light:data('welcome/catboy.svg','image/svg+xml'),
  dark:data('welcome/dark-coat/catboy-dark.svg','image/svg+xml'),
  home:data('icons/catboy-home.svg','image/svg+xml')
};
const previews = {};
for (const {id} of [...prototypeLandscapes,...classics]) {
  textures[id]=data(`scenery/app-webp/${id}.webp`);
  previews[id]=data(`scenery/app-webp/previews/${id}.webp`);
}
const preview = new URL('scenery/preview/',base);
const local = path => readFileSync(new URL(path,preview),'utf8').replaceAll('\r\n','\n');
const css = local('game/shell.css').replace('../../../fonts/Geist.ttf',data('fonts/Geist.ttf','font/ttf'));
const scripts = [
  'window.gameScenes = {};',
  'window.textures = '+JSON.stringify(textures)+';',
  'window.previews = '+JSON.stringify(previews)+';'
];
const page = local('game/shell.html.in')
  .replace('../../icons/catboy-app.png',data('icons/catboy-app.png','image/png'))
  .replace('<link rel="stylesheet" href="game/shell.css">',()=>'<style>'+css+'</style>')
  .replace(/\s*<script defer src="([^"]+)"><\/script>/g,(_,src)=>{
    scripts.push(src==='game/themes.js' ? palette : local(src));
    return '';
  });
const code = scripts.join('\n').replace(/<\/script/gi,'<\\/script');
const hash = createHash('sha256').update(code).digest('base64');
const html = page.replace('{{HASH}}',hash)
  .replace('</body>',()=>'<script>'+code+'</script>\n</body>')+
  '\n<!--\n'+read('fonts/OFL.txt').toString('utf8').replaceAll('\r\n','\n')+'\n-->\n';
writeFileSync(new URL('game/themes.js',preview),palette);
writeFileSync(new URL('games.html',preview),html);
if (process.argv[2]) writeFileSync(process.argv[2],html);
