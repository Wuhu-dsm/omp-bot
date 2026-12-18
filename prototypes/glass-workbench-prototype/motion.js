/** 按需共用一条 rAF，坐标为 CSS px。解析解可从任意一帧的位置、速度重新定向。 */
import { root } from './ui.js';
const jobs = new Map();
let frame = 0, last = 0, samples = 0, slow = 0;

function step(job, time) {
  const {from,velocity,target,small} = job;
  const t = Math.max(0,(time-job.time)/1000);
  const x = from-target;
  const w = small ? 36 : 26;
  const a = small ? .82*w : w;
  const decay = Math.exp(-a*t);
  const b = velocity + a*x;
  const freq = Math.sqrt(w*w-a*a);
  const s = freq ? Math.sin(freq*t)/freq : t;
  const c = freq ? Math.cos(freq*t) : 1;
  job.pos = target + (x*c+b*s)*decay;
  job.speed = (velocity*c - (a*velocity+w*w*x)*s)*decay;
}
function end(key,job) {
  jobs.delete(key);
  job.paint(job.target,true);
}
function tick(time) {
  frame = 0;
  if (last && time>last && !document.hidden && root.dataset.quality!=='solid') {
    // 连续联动的帧预算只作降级信号，不估算 GPU 帧率。
    if (time-last>20) slow++;
    if (++samples===40) {
      if (slow>2) {
        root.dataset.quality = root.dataset.quality==='low' ? 'solid' : 'low';
        document.dispatchEvent(new Event('qualitychange'));
      }
      slow = samples = 0;
    }
  }
  for (const [key,job] of jobs) {
    step(job,time);
    if (!job.node.isConnected || (Math.abs(job.pos-job.target)<.25 && Math.abs(job.speed)<2)) end(key,job);
    else job.paint(job.pos,false);
  }
  last = jobs.size ? time : 0;
  if (jobs.size) frame = requestAnimationFrame(tick);
}

function spring(key,node,from,target,paint,small=false,animate=true) {
  const previous = jobs.get(key);
  const time = performance.now();
  if (previous) step(previous,time);
  // 切换选项后坐标原点也会移动；速度仍在同一条轴上。
  const start = previous ? previous.pos + (small ? from : 0) : from;
  if (!animate || document.hidden || root.dataset.reduce==='true' || (!previous && start===target)) {
    jobs.delete(key);
    paint(target,true);
    return;
  }
  jobs.set(key,{node,from:start,target,velocity:previous?.speed ?? 0,time,paint,small});
  paint(start,false);
  if (!frame) frame = requestAnimationFrame(tick);
}

/** 隐藏、降动或接管拖动时，立即完成外壳，取消整个帧链。 */
export function settle() {
  cancelAnimationFrame(frame);
  frame = last = 0;
  for (const [key,job] of jobs) end(key,job);
}
document.addEventListener('visibilitychange',()=>{ if (document.hidden) settle(); });
window.addEventListener('pagehide',settle);

/** 先排最终态，只移动外壳；出场期间不可点击，反向从可见宽度继续。 */
export function movePanel(node, from, to, animate) {
  const left = node.id==='sidebar';
  const morph = left && from && to;
  const extent = morph ? Math.max(to,from) : to || from;
  spring(node,node,from,to,(position,done)=>{
    node.classList.toggle('exiting',!done && !to);
    if (done) {
      node.style.removeProperty('translate');
      node.style.removeProperty('clip-path');
      node.style.removeProperty('min-width');
      return;
    }
    if (morph) {
      node.style.minWidth = `${extent-10}px`;
      node.style.translate = '';
      node.style.clipPath = `inset(0 ${Math.max(0,extent-position)}px 0 0 round 30px)`;
      return;
    }
    node.style.removeProperty('min-width');
    const shift = (extent-position)*(left ? -1 : 1);
    node.style.translate = `${shift}px 0`;
    if (left && shift<0) node.style.clipPath = `inset(0 0 0 ${-shift}px round 30px)`;
    else node.style.removeProperty('clip-path');
  },false,animate);
}

/** 输入器编辑节点不替换、不缩放。 */
export function moveDock(node, from) {
  const target = node.getBoundingClientRect().top;
  spring(node,node,from,target,(pos,done)=>node.style.translate = done ? '' : `0 ${pos-target}px`);
}

/** 选中片与竖线采用同一小弹簧。 */
export function slideMark(node, offset, name) {
  spring(name,node,offset,0,(pos,done)=>{
    node.classList.toggle('travelling',!done);
    if (done) node.style.removeProperty(`--${name}`);
    else node.style.setProperty(`--${name}`,`${pos}px`);
  },true);
}
