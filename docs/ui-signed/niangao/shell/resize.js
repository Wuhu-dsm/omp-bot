// The user's preferred width survives closing the list and temporary limits on space.
const divider=$('sideResize'),minList=240,maxList=420
let listWidth=minList,drag=null
function widthLimit(){
 const profileSpace=profiling&&!drawerCompact.matches?$('profile').offsetWidth:0
 return Math.max(minList,Math.min(maxList,innerWidth-$('dock').offsetWidth-profileSpace-420))
}
function setListWidth(w,commit=false){
 const max=widthLimit()
 const px=Math.round(Math.min(max,Math.max(minList,w)))
 if(commit)listWidth=px
 shell.style.setProperty('--wide',px+'px')
 divider.setAttribute('aria-valuemax',max)
 divider.setAttribute('aria-valuenow',closed?0:px)
 divider.setAttribute('aria-valuemin',closed?0:minList)
 divider.setAttribute('aria-valuetext',closed?'已收起':px+' 像素')
 divider.setAttribute('aria-label',closed?'展开会话栏':'调整会话栏宽度')
 divider.style.cursor=closed||px===minList?'e-resize':px===max?'w-resize':'ew-resize'
}
function updateListWidth(){
 setListWidth(listWidth)
}
function preview(e){
 const dx=e.clientX-drag.x
 if(Math.abs(dx)>4||Math.abs(e.clientY-drag.y)>4)drag.moved=true
 if(!drag.moved)return
 if(closed){
  const reveal=Math.min(drag.width,Math.max(0,dx))
  shell.style.setProperty('--reveal',reveal+'px')
  shell.style.setProperty('--peek-opacity',Math.min(1,reveal/(.3*drag.width)))
 }else{
  const width=drag.width+dx
  shell.classList.toggle('closing-list',width<=20)
  setListWidth(width)
 }
}
function endDrag(e,commit){
 if(!drag||e.pointerId!=null&&e.pointerId!==drag.id)return
 const gesture=drag
 if(commit)preview(e)
 drag=null
 gesture.events.abort()
 if(gesture.raf)cancelAnimationFrame(gesture.raf)
 if(divider.hasPointerCapture(gesture.id))divider.releasePointerCapture(gesture.id)
 const delta=e.clientX-gesture.x
 const toggle=commit&&(!gesture.moved||(closed?delta>=64:gesture.width+delta<=20))
 if(commit&&gesture.moved&&!closed&&!toggle)setListWidth(gesture.width+delta,true)
 if(toggle)sidebar(closed)
 else updateListWidth()
 shell.style.removeProperty('--reveal')
 shell.style.removeProperty('--peek-opacity')
 shell.classList.remove('closing-list','resizing-list')
 sizeEntry();pin()
}
function cancelDrag(e){endDrag(e,false)}
divider.addEventListener('pointerdown',e=>{
 if(drag||!e.isPrimary||e.button!==0)return
 e.preventDefault()
 divider.setPointerCapture(e.pointerId)
 const events=new AbortController()
 const options={signal:events.signal}
 drag={id:e.pointerId,x:e.clientX,y:e.clientY,width:$('side').offsetWidth,moved:false,raf:0,events}
 // Capture can transfer during a second drag at precisely the previous release point.
 document.addEventListener('pointermove',moveDivider,options)
 document.addEventListener('pointerup',event=>endDrag(event,true),options)
 document.addEventListener('pointercancel',cancelDrag,options)
 shell.classList.add('resizing-list')
})
function moveDivider(e){
 if(!drag||drag.id!==e.pointerId)return
 drag.latest=e
 if(!drag.raf)drag.raf=requestAnimationFrame(()=>{drag.raf=0;preview(drag.latest)})
}
divider.addEventListener('lostpointercapture',e=>{if(!(e.buttons&1))cancelDrag(e)})
window.addEventListener('blur',cancelDrag)
window.addEventListener('resize',e=>{cancelDrag(e);updateListWidth()})
document.addEventListener('keydown',e=>{
 if(!drag)return
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancelDrag(e)}
 else if(e.key==='Tab'||e.metaKey||e.ctrlKey)cancelDrag(e)
},true)
divider.addEventListener('keydown',e=>{
 if(e.isComposing||drag)return
 if(!['Home','ArrowLeft','ArrowRight','Enter',' '].includes(e.key))return
 e.preventDefault()
 if(e.key==='Enter'||e.key===' '){
  if(!e.repeat)sidebar(closed)
 }else if(e.key==='Home'){
  setListWidth(minList,true)
  if(closed)sidebar(true)
 }else if(closed){
  if(e.key==='ArrowRight')sidebar(true)
 }else{
  const step=e.shiftKey?96:24
  setListWidth($('side').offsetWidth+(e.key==='ArrowRight'?step:-step),true)
 }
})
// A width change can rewrap a draft even when the outer window hasn't resized.
let lastEntryWidth=0
new ResizeObserver(([change])=>{
 if(change.contentRect.width!==lastEntryWidth){
  lastEntryWidth=change.contentRect.width
  sizeEntry()
  pin()
 }
}).observe(entry)
