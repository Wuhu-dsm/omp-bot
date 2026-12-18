/** 将圆角边缘视为一小圈凸面。只生成九切片边缘，不复制界面、文字或屏幕图像。 */
import { root } from './ui.js';

// 斜射主光、右下反光和两道掠射光决定边缘局部明暗。直边由 CSS 拉伸中间 2px。
function polish(radius, dark) {
  const scale = 3;
  const half = (radius+1)*scale;
  const canvas = document.createElement('canvas');
  canvas.height = canvas.width = half*2;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width,canvas.height);
  const buffer = image.data;
  const bevel = Math.min(radius*.26,6);
  for (let y=0;y<canvas.height;y++) for (let x=0;x<canvas.width;x++) {
    const u = (x+.5-half)/scale, v = (y+.5-half)/scale;
    const px = Math.sign(u)*Math.max(Math.abs(u)-1,0);
    const py = Math.sign(v)*Math.max(Math.abs(v)-1,0);
    const r = Math.hypot(px,py);
    const d = radius-r;
    if (d<0 || d>bevel) continue;
    const light = (-.58*px-.815*py)/r;
    const rim = Math.max(0,1-d/1.35);
    const slope = Math.sin(Math.acos(d/bevel));
    const key = Math.max(0,light*slope);
    const bounce = Math.max(0,-light*slope);
    const inner = Math.exp(-(((d-1.65)/.87)**2));
    const caustic = Math.sin(d/bevel*Math.PI)**2;
    const power = rim*(.38 + key*key + bounce**4*.82) + .6*key**9 +
      caustic*(bounce**6*.42 + key*.07) - inner*(.18+Math.max(0,.4-key)*.29);
    const i = (y*canvas.width+x)*4;
    const bright = power>0;
    buffer[i] = bright ? 241 : 14;
    buffer[i+1] = bright ? 253 : 49;
    buffer[i+2] = bright ? 255 : 98;
    buffer[i+3] = 255*Math.min(1,Math.abs(power))*(bright ? dark?.51:.98 : dark?.82:.37);
  }
  ctx.putImageData(image,0,0);
  return `url(${canvas.toDataURL()}) ${radius*scale} / ${radius}px stretch`;
}

/** 静态边缘只按主题和曲率算一次；按下位置只影响被按下的控件。 */
export function setupOptics() {
  const rules = document.createElement('style');
  rules.textContent = ['light','dark'].map(theme=>{
    const props = [20,28,32].map(r=>`--rim-${r}:${polish(r,theme==='dark')}`).join(';');
    return `:root[data-theme=${theme}]{${props}}`;
  }).join('');
  document.head.append(rules);
  let active;
  function release() {
    active?.classList.remove('lit');
    active = undefined;
  }
  document.addEventListener('pointerdown',e=>{
    release();
    const control = e.target.closest('button:enabled');
    if (!control || e.button!==0 || root.dataset.opaque==='true') return;
    const rect = control.getBoundingClientRect();
    control.style.setProperty('--contact',`${e.clientX-rect.left}px ${e.clientY-rect.top}px`);
    control.classList.add('lit');
    active = control;
  },true);
  for (const event of ['pointercancel','pointerup','blur']) window.addEventListener(event,release);
}
