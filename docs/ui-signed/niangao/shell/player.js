'use strict'
window.niangao=(()=>{
 const id=s=>document.getElementById('ng-'+s)
 const stage=id('stage'),screen=id('screen'),list=id('list'),toggle=id('toggle'),suits=id('suits')
 const actor=document.getElementById('actor')
 const clips={
  idle:{size:156,poster:34,title:'眨眼歪头',zoom:1.46,portrait:1.405},
  wave:{size:96,poster:30,fps:24,title:'挥手欢迎',zoom:1.31,portrait:1.34,once:4000},
  listen:{size:96,poster:40,title:'侧耳听',zoom:1.36},
  think:{size:90,poster:42,title:'托腮想想',zoom:1.34},
  work:{size:126,poster:51,title:'敲键盘',zoom:1.07,cycle:[36,96]},
  make:{size:120,poster:51,title:'捏颗星星',zoom:1.15},
  done:{size:65,poster:26,title:'撒纸花',zoom:1.07,once:2167},
  rest:{size:165,poster:61,title:'窝进尾巴',zoom:1.25,portrait:1.32,cycle:[54,114]},
  nod:{size:66,poster:11,title:'点点头',zoom:1.35,once:2200},
  stretch:{size:100,poster:45,title:'伸懒腰',zoom:1.09,portrait:1.18,once:3333}
 }
 let coat='cream',pose='idle',current='',scene='',selected='idle',reduce=false
 const file=(color,clip)=>(color==='cream'?'':color+'-')+clip+'.webp'
 const still=(color,clip)=>'portraits/'+file(color,clip)
 const motion=clip=>'../../../assets/desktop/niangao/'+file(coat,clip)
 const tile=240,columns=12
 // One local atlas for the active clip. No fetch or per-frame image allocation.
 const validSheet=(image,clip)=>image.naturalWidth===columns*tile&&image.naturalHeight===Math.ceil(clip.size/columns)*tile
 // The WebP encoder rounds each timestamp down, not each duration.
 const at=(clip,i)=>Math.floor(i*1000/(clip.fps||30))
 const frameAt=(clip,time)=>Math.min(clip.size-1,Math.floor(((Math.floor(time)+1)*(clip.fps||30)-1)/1000))
 // Gallery playback uses the entire source. The portrait can end on a hold or a shorter cycle.
 function paint(context,sheet,clip,time,first=0,end=clip.size){
  const i=frameAt(clip,time),next=i+1<end?i+1:(first??i)
  const start=at(clip,i),mix=next===i?0:(time-start)/(at(clip,i+1)-start)
  const side=context.canvas.width
  // Add the weighted premultiplied pixels. Source-over would dim translucent fur.
  context.globalCompositeOperation='copy'
  context.globalAlpha=1-mix
  context.drawImage(sheet,i%columns*tile,Math.floor(i/columns)*tile,tile,tile,0,0,side,side)
  if(mix){
   context.globalCompositeOperation='lighter'
   context.globalAlpha=mix
   context.drawImage(sheet,next%columns*tile,Math.floor(next/columns)*tile,tile,tile,0,0,side,side)
  }
  return i+mix
 }
 function framing(clip,z,position){
  const curl=clip===clips.rest?Math.min(1,position/29):0
  const x=.5-.48*z,y=.021-.025*(z-1)-.219*curl*curl*(3-2*curl)
  return 'translate('+100*x+'%,'+100*y+'%) scale('+z+')'
 }
 function drawPortrait(entering=false){
  const {clip,sheet,time,first,end,zoom}=playing
  const position=paint(portraitContext,sheet,clip,time,first,end)
  if(entering||playing.curling){
   live.style.transform=framing(clip,zoom,position)
   playing.curling=clip===clips.rest&&position<29
  }
 }
 const stillImage=new Image(480,480)
 const live=document.createElement('canvas')
 const boot=document.getElementById('boot')
 stillImage.alt=''
 stillImage.draggable=false
 live.width=live.height=tile
 live.hidden=true
 live.setAttribute('aria-hidden','true')
 actor.append(stillImage,live)
 const portraitContext=live.getContext('2d')
 let playing,decoding,portraitFrame=0,origin=null,inView=true
 function suspend(){
  if(portraitFrame)cancelAnimationFrame(portraitFrame)
  portraitFrame=0
  origin=null
 }
 function releasePortrait(){
  suspend()
  if(decoding)decoding.removeAttribute('src')
  decoding=null
  if(playing)playing.sheet=null
  stillImage.onload=stillImage.onerror=null
 }
 function updateClock(){
  if(!playing||reduce||!inView||stage.open||document.hidden||(!boot.hidden&&boot.dataset.stage!=='ready')){
   suspend()
   return
  }
  if(!portraitFrame&&(playing.sheet||(playing.native&&playing.clip.once)))portraitFrame=requestAnimationFrame(present)
 }
 function present(now){
  portraitFrame=0
  const {clip,sheet}=playing
  if(origin===null)origin=now-playing.time
  // Anchor to the first visible tick. Do not accumulate rounded frame intervals.
  playing.time=Math.round((now-origin)*1000)/1000
  if(clip.once&&playing.time>=clip.once){
   play(current==='nod'&&scene==='listen'?'listen':'idle')
   return
  }
  const end=at(clip,playing.end)
  if(!clip.once&&playing.time>=end){
   const first=at(clip,playing.first)
   playing.time=first+(playing.time-end)%(end-first)
  }
  if(sheet)drawPortrait()
  updateClock()
 }
 function fallback(state,url){
  stillImage.onload=()=>{
   if(state!==playing||state.sheet)return
   delete actor.dataset.offline
   live.hidden=true
   stillImage.hidden=false
  }
  stillImage.onerror=()=>{if(state===playing&&!state.sheet)actor.dataset.offline='true'}
  stillImage.src=url
 }
 function play(key,time=0){
  releasePortrait()
  current=key
  const clip=clips[key]
  const [first,end]=clip.cycle??[0,clip.size]
  const state=playing={clip,time,first:clip.once?null:first,end,sheet:null,native:false}
  actor.dataset.clip=stillImage.dataset.clip=key
  stillImage.dataset.coat=coat
  if(stage.open)return
  state.zoom=document.getElementById('workspace').classList.contains('home')?clip.portrait??clip.zoom:clip.zoom
  stillImage.style.transform=framing(clip,state.zoom,clip.poster)
  if(reduce||live.hidden)fallback(state,still(coat,key))
  if(reduce)return
  const sheet=new Image()
  function original(){
   if(playing!==state||stage.open)return
   decoding=null
   state.native=true
   fallback(state,motion(key))
   updateClock()
  }
  function ready(){
   if(playing!==state||stage.open)return
   if(!validSheet(sheet,clip)){original();return}
   decoding=null
   state.sheet=sheet
   // Keep the previous pixels until the next clip is decoded and painted.
   drawPortrait(true)
   live.hidden=false
   stillImage.hidden=true
   delete actor.dataset.offline
   updateClock()
  }
  if(!portraitContext){original();return}
  decoding=sheet
  sheet.src='frames/'+file(coat,key)
  sheet.decode().then(ready,original)
 }
 new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;updateClock()}).observe(actor)
 new MutationObserver(updateClock).observe(boot,{attributes:true,attributeFilter:['hidden','data-stage']})
 function set(next){
  const freeze=!reduce&&next.reduce
  const changed=scene!==next.scene||reduce!==next.reduce
  scene=next.scene
  actor.dataset.scene=scene
  reduce=next.reduce
  if(changed)play(scene==='welcome'?'wave':scene)
  if(stage.open&&freeze&&!paused)seekTo(index())
 }
 function react(){
  if(reduce||stage.open||['work','think','make','done'].includes(scene)||['wave','stretch'].includes(current))return
  play(current==='rest'?'stretch':'wave')
 }
 function acknowledge(){
  if(scene==='listen'&&!stage.open&&!reduce)play('nod')
 }
 const seek=id('seek'),speed=id('speed'),position=id('position'),notice=id('notice')
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=480
 canvas.setAttribute('aria-hidden','true')
 const graphic=canvas.getContext('2d')
 if(graphic)graphic.imageSmoothingQuality='high'
 screen.append(canvas)
 let playback=1,paused=false,cursor=0,last=0,request=0,source=null
 const active=()=>clips[selected]
 const start=i=>at(active(),i)
 const index=()=>frameAt(active(),cursor)
 function sync(){
  const i=index(),size=active().size
  if(seek.valueAsNumber!==i)seek.valueAsNumber=i
  seek.style.setProperty('--amount',100*i/(size-1)+'%')
  seek.setAttribute('aria-valuetext','第 '+(i+1)+' 帧，共 '+size+' 帧')
  position.textContent=(i+1)+' / '+size
 }
 function render(updatePosition=true){
  if(source.kind==='frames')paint(graphic,source.image,active(),cursor)
  if(!updatePosition)return
  const i=index()
  canvas.dataset.clip=selected
  canvas.dataset.coat=coat
  canvas.dataset.frame=String(i)
  sync()
 }
 function stopClock(){
  cancelAnimationFrame(request)
  request=0
  last=0
 }
 function resume(){
  if(!request&&stage.open&&!document.hidden&&!paused&&source?.ready)request=requestAnimationFrame(tick)
 }
 function tick(now){
  request=0
  if(paused||!stage.open||document.hidden)return
  const before=index()
  if(last)cursor+=(now-last)*playback
  last=now
  const length=start(active().size)
  if(cursor>=length){
   cursor%=length
   // Return to the unscaled source when normal playback reaches a seam.
   if(playback===1&&source.kind==='frames'){cursor=0;load('original');return}
  }
  render(index()!==before)
  resume()
 }
 function load(kind){
  stopClock()
  const path=file(coat,selected)
  if(kind==='frames'&&source?.kind===kind&&source.path===path){
   if(source.ready){render();resume()}
   return
  }
  const image=new Image()
  const next=source={path,kind,image,ready:false}
  image.alt=''
  image.draggable=false
  image.dataset.clip=selected
  image.dataset.coat=coat
  screen.setAttribute('aria-busy','true')
  notice.hidden=true
  function failed(){
   if(source!==next)return
   source=null
   screen.removeAttribute('aria-busy')
   notice.textContent=kind==='frames'?'缺少逐帧预览，点重播查看原动画':'动作文件不可用，请检查预览目录'
   notice.hidden=false
   pause(true)
   if(kind!=='poster'){
    const fallback=new Image()
    fallback.src=still(coat,selected)
    fallback.alt=''
    canvas.hidden=true
    screen.replaceChildren(canvas,fallback)
   }else screen.replaceChildren()
  }
  image.onerror=failed
  image.onload=()=>{
   if(source!==next||!stage.open)return
   if(kind==='frames'&&(!graphic||!validSheet(image,active()))){
    failed();return
   }
   next.ready=true
   canvas.hidden=kind!=='frames'
   if(canvas.hidden)screen.replaceChildren(canvas,image)
   else screen.replaceChildren(canvas)
   screen.removeAttribute('aria-busy')
   screen.dataset.source=kind
   render()
   resume()
  }
  image.src=kind==='frames'?'frames/'+path:kind==='poster'?still(coat,selected):motion(selected)
 }
 function pause(value){
  paused=value
  const label=value?'播放':'暂停'
  toggle.classList.toggle('paused',value)
  toggle.setAttribute('aria-label',label)
  toggle.title=label
  if(value)stopClock()
 }
 function select(key){
  selected=key
  cursor=reduce?start(active().poster):0
  seek.max=String(active().size-1)
  for(const b of list.children)b.setAttribute('aria-pressed',String(b.dataset.clip===key))
  screen.setAttribute('aria-label','年糕 · '+active().title)
  sync()
  pause(reduce)
  load(reduce?'poster':playback===1?'original':'frames')
 }
 function seekTo(i){
  pause(true)
  cursor=start(i)
  sync()
  load('frames')
 }
 function step(change){
  const size=active().size
  seekTo((index()+change+size)%size)
 }
 function togglePlay(){
  if(!paused){seekTo(index());return}
  pause(false)
  load(playback===1&&!cursor?'original':'frames')
 }
 function replay(){
  cursor=0
  sync()
  pause(false)
  load(playback===1?'original':'frames')
 }
 function speedUp(){
  playback=playback===1?.5:playback===.5?1.5:1
  speed.textContent=playback+'×'
  speed.setAttribute('aria-label','播放速度 '+playback+' 倍')
  if(!paused&&source?.kind==='original')load('frames')
 }
 function dress(color,clip='idle'){
  coat=color
  pose=clip
  for(const b of suits.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.coat===coat))
  for(const b of list.children)b.firstElementChild.src=still(coat,b.dataset.clip)
  play(current,playing.time)
  if(stage.open)load(source?.kind==='poster'?'poster':'frames')
  document.dispatchEvent(new Event('portraitchange'))
 }
 function open(clip=current){
  if(stage.open)return
  stage.showModal()
  releasePortrait()
  select(Object.hasOwn(clips,clip)?clip:'idle')
  list.querySelector('[aria-pressed=true]').scrollIntoView({block:'nearest',inline:'nearest'})
 }
 for(const [key,clip] of Object.entries(clips)){
  const item=document.createElement('button')
  item.type='button'
  item.dataset.clip=key
  const thumb=new Image()
  thumb.alt=''
  thumb.src=still(coat,key)
  item.append(thumb,document.createTextNode(clip.title))
  item.onclick=()=>select(key)
  list.append(item)
 }
 suits.onclick=e=>{
  const b=e.target.closest('button')
  if(b&&coat!==b.dataset.coat)dress(b.dataset.coat)
 }
 stage.onclose=()=>{
  stopClock()
  source=null
  screen.replaceChildren()
  play(current,playing.time)
 }
 stage.onclick=e=>{
  if(e.target!==stage)return
  const b=stage.getBoundingClientRect()
  if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)stage.close()
 }
 id('close').onclick=()=>stage.close()
 id('again').onclick=replay
 id('prev').onclick=()=>step(-1)
 id('next').onclick=()=>step(1)
 speed.onclick=speedUp
 toggle.onclick=togglePlay
 seek.oninput=()=>seekTo(seek.valueAsNumber)
 stage.onkeydown=e=>{
  if(e.altKey||e.metaKey||e.ctrlKey)return
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
   e.preventDefault()
   step((e.key==='ArrowLeft'?-1:1)*(e.shiftKey?10:1))
  }else if(e.key===' '&&e.target===seek){
   e.preventDefault()
   if(!e.repeat)togglePlay()
  }
 }
 document.addEventListener('visibilitychange',()=>{
  updateClock()
  if(!stage.open)return
  if(document.hidden)stopClock()
  else if(!paused)load('frames')
 })
 const init=new URLSearchParams(location.search).get('motion')
 if(Object.hasOwn(clips,init))window.addEventListener('load',()=>open(init))
 return {set,open,react,acknowledge,dress,still,portrait:()=>still(coat,pose)}
})()
