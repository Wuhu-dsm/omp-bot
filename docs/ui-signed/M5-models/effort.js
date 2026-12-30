"use strict";
// Slider state belongs to the selected row. A passive pointer has no effect.
// Capture stays on one slider for the whole press, even when leaving the rail.
const effortMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
let effortPointer=null;
let effortFrame=0;
let activeRail=null;
const effortDragging=()=>!!effortPointer;
function effortGlyph(){
 return '<svg viewBox="0 0 18 20" aria-hidden="true"><path d="M9 1c.8 4.9-3.7 6.1-3 10-1.7-.6-2.3-2.4-2.2-3.9C1.9 9.6.4 12.6 2.4 16c1.1 2 3.4 3.2 6.5 3.2 4.4 0 7.4-3.1 7.4-7.3 0-2.1-1.3-5.2-3.9-7.1.6 1.6.1 3-.7 3.7C12.2 5.7 11.4 3.3 9 1Z" fill="currentColor"/><path class="core" d="M9 9c-.3 2.2-3.1 3.6-3.2 5.8a3.2 3.2 0 0 0 6.4.1c0-1.3-.7-2.7-1.5-3.2 0 .9-.2 1.4-.7 1.6.1-1.3-.2-3-1-4.3Z"/></svg>'
}
function bindEffort(){
 endEffort();
 const node=$('.effort-track');
 if(!node)return;
 const m=highlighted()?.model;
 if(!m?.efforts.length)return;
 const canvas=node.querySelector('canvas');
 const art=canvas.getContext('2d');
 const locate=x=>{
   const rect=node.getBoundingClientRect();
   setEffort(Math.floor((x-rect.left)/rect.width*m.efforts.length));
 };
 const move=e=>{
   if(e.pointerId!==effortPointer?.id)return;
   locate(e.clientX);
 };
 const finish=(e,abort)=>{
   if(e.pointerId!==effortPointer?.id)return;
   if(abort){picker.level=effortPointer.level;picker.touched=effortPointer.touched;refreshEffort(m)}
   else move(e);
   effortPointer=null;
   if(node.hasPointerCapture(e.pointerId))node.releasePointerCapture(e.pointerId);
 };
 node.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0||effortPointer||dialog||!picker)return;
  e.preventDefault();
  node.setPointerCapture(e.pointerId);
  effortPointer={id:e.pointerId,level:picker.level,touched:picker.touched};
  locate(e.clientX);
  $('#pick-search')?.focus({preventScroll:true});
 });
 node.addEventListener('pointermove',move);
 node.addEventListener('pointerup',e=>finish(e,false));
 node.addEventListener('pointercancel',e=>finish(e,true));
 node.addEventListener('lostpointercapture',e=>finish(e,true));
 const resize=new ResizeObserver(()=>paintEffort(performance.now()));
 activeRail={node,canvas,art,resize};
 refreshEffort(m);
 resize.observe(node);
}
function endEffort(){
 cancelAnimationFrame(effortFrame);
 activeRail?.resize.disconnect();
 activeRail=null;
 effortPointer=null;
}
const shades={
 auto:['#3b5969','#709da3','#a7dfdb','#99e3d1','#d1fff9'],
 off:['#73757a','#989c9f','#c9cccd','#aaa6ac','#e6e9ea'],
 minimal:['#435275','#728ac1','#cdd3f6','#b8c8fb','#d6f6ff'],
 low:['#466467','#74a997','#c5e4bb','#a7d4a7','#e7f1b6'],
 medium:['#824760','#d48263','#fcc489','#f29a63','#ffd385'],
 high:['#89373b','#d46b34','#ffc263','#f17842','#ffcb78'],
 max:['#8a3328','#ac7114','#ffd963','#ee6925','#ffc62f']
};
function refreshEffort(m){
 const rail=activeRail;
 if(!rail)return;
 const {node}=rail,v=projectedLevel(m),i=m.efforts.indexOf(v);
 if(i<0)return;
 const palette=shades[v]||shades.max;
 const amount=(i+1)/m.efforts.length;
 rail.colors=palette;
 rail.strength=amount;
 rail.fire=v==='max'||v==='xhigh';
 rail.level=v;
 rail.animated=v!=='off'&&lookNow().motion!==false&&!effortMotion.matches;
 node.className='effort-track t-'+v;
 node.style.setProperty('--edge-progress',amount*100+'%');
 ['coal','fuel','light','tint','heat'].forEach((key,j)=>node.style.setProperty('--'+key,palette[j]));
 node.setAttribute('aria-valuenow',String(i+1));
 node.setAttribute('aria-valuetext',showLevel(v));
 node.querySelector('b').textContent=showLevel(v);
 paintEffort(performance.now());
}
function paintEffort(now){
 cancelAnimationFrame(effortFrame);
 const r=activeRail;
 if(!r?.node.isConnected||document.hidden)return;
 const {art:g,canvas,colors,fire,strength,level,animated}=r;
 const [coal,fuel,light]=colors;
 const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(2,window.devicePixelRatio||1);
 if(!w||!h)return;
 if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){
  canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
  g.setTransform(d,0,0,d,0,0);
 }
 const t=animated?(now*.001*(.42+strength*.65)):1.3;
 const sin=Math.sin,cos=Math.cos;
 const ground=g.createLinearGradient(0,h*.1,w,h);
 ground.addColorStop(0,coal);
 ground.addColorStop(.27,fire?'#9b4224':fuel);
 ground.addColorStop(.6,fire?'#99471c':coal);
 ground.addColorStop(.88,fuel);
 ground.addColorStop(1,fire?'#db9d1e':fuel);
 g.fillStyle=ground;g.fillRect(0,0,w,h);
 if(level!=='off'){
   // Broad shifting cores and narrower differently paced highlights.
   const layers=fire?7:level==='high'?5:3;
   for(let j=0;j<layers;j++){
     const phase=j*1.76,dir=j%2?-1:1,edge=dir>0?h:0;
     const fill=g.createLinearGradient(0,edge,0,h-edge);
     fill.addColorStop(0,j%3===1?light:fuel);fill.addColorStop(.7,j%3===2?coal:light);fill.addColorStop(1,coal);
     g.beginPath();g.moveTo(-2,edge);
     for(let x=-2;x<w+4;x+=2) {
       const a=(x/w)*17+phase+t*(j*.14+.62);
       const bend=.46*sin(a*.74+sin(a*.43+t))+.25*cos(a*1.74-t*1.4+phase)+.13*sin(2.44*a+sin(a*1.1)+t);
       const y=edge-dir*h*(.26+.13*sin(phase+t*.84)+.34*bend);
       g.lineTo(x,y);
     }
     g.lineTo(w+2,edge);g.closePath();
     g.globalAlpha=(fire?.19:.09)*(j%3===2?.64:1);
     g.fillStyle=fill;g.fill();
     g.lineWidth=j%3===0?1.4:.8;g.strokeStyle=j%3===1?fuel:light;g.stroke();
   }
   // Each spark has a different drift and lifetime. The hot center never obscures the label.
   const total=Math.round(w/(fire?14:level==='high'?23:36));
   g.globalCompositeOperation='lighter';
   for(let i=0;i<total;i++){
    const phase=(t*(.18+.064*sin(i*8.8))+.754877666*i+.3)%1;
    const x=(w*(.041+.381966*i+.053*sin(i*4.78))+7*sin(t*.92+i*3.1)+w)%w;
    const y=(.96-.93*phase+.085*sin(i*2.51+t))*h;
    const size=Math.max(.34,(.82+.48*cos(i*3.72)+.15*sin(i*4.5+t))*Math.min(1,h/20));
    const fade=Math.min(1,Math.sin(phase*Math.PI)*2.2);
    const a=(.76+.2*sin(i*13+t*2.45))*fade*(fire?1:.69);
    const glow=g.createRadialGradient(x,y,0,x,y,size*4);
    glow.addColorStop(0,light);glow.addColorStop(1,light+'00');
    g.fillStyle=glow;g.globalAlpha=.45*a;
    g.fillRect(x-size*4,y-size*4,size*8,size*8);
    g.fillStyle='#fff6cc';g.globalAlpha=a;
    g.beginPath();g.arc(x,y,size,0,Math.PI*2);g.fill();
   }
   g.globalCompositeOperation='source-over';g.globalAlpha=1;
 }
 if(animated)effortFrame=requestAnimationFrame(animateEffort);
}
function animateEffort(now){
 if(!activeRail?.node.isConnected)return;
 if((activeRail.next||0)<=now){
  activeRail.next=now+1000/30-.7;paintEffort(now);
 }else effortFrame=requestAnimationFrame(animateEffort)
}
function resumeEffort(){
 if(!document.hidden&&activeRail?.node.isConnected)refreshEffort(highlighted().model);
}
document.addEventListener('visibilitychange',resumeEffort);
effortMotion.addEventListener('change',resumeEffort);
