// The offline prototype replays the two phases. Native readiness is driven by the service.
;(()=>{
 const args=new URLSearchParams(location.search)
 const scene=args.get('scene')
 if(scene!=='launch'&&scene!=='restore')return
 const overlay=document.getElementById('boot')
 const html=document.documentElement
 const welcome=scene==='launch'
 const mode=args.get('mode')
 html.dataset.mode=mode==='light'||(mode==='system'&&matchMedia('(prefers-color-scheme:light)').matches)?'light':'dark'
 html.classList.toggle('reduce',args.get('reduce')==='1'||matchMedia('(prefers-reduced-motion: reduce)').matches)
 overlay.hidden=false
 overlay.dataset.stage='ring'
 overlay.setAttribute('aria-label',welcome?'正在打开工作区':'正在恢复会话')
 const block=e=>{if(e.key!=='Tab')e.preventDefault();e.stopImmediatePropagation()}
 window.addEventListener('keydown',block,true)
 document.addEventListener('DOMContentLoaded',()=>{
  const focus=welcome&&window===window.top
  shell.inert=true
  if(focus)tools(true)
  function arrange(element,target){
   const rect=target.getBoundingClientRect()
   Object.assign(element.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'})
  }
  function align(){
   const narrow=shell.classList.contains('narrow')
   $('skRail').hidden=narrow
   $('skList').hidden=narrow||closed
   arrange($('skRail'),$('dock'))
   arrange($('skList'),$('side'))
   arrange($('skTray'),tray)
   $('skWelcome').hidden=!welcome
   $('skChat').hidden=welcome
   if(welcome){
    arrange($('skWelcome'),$('presence'))
    arrange($('skWelcome').children[0],actor)
    arrange($('skWelcome').children[1],document.querySelector('#presence h2'))
    arrange($('skWelcome').children[2],$('workPath').firstElementChild)
   }else{
    const {left,top,width}=tray.getBoundingClientRect()
    Object.assign($('skChat').style,{left:left+24+'px',top:top-96+'px',width:width-48+'px'})
   }
  }
  const resize=new ResizeObserver(align)
  resize.observe(tray)
  resize.observe(shell)
  align()
  const draw=setTimeout(()=>{overlay.dataset.stage='skeleton'},560)
  setTimeout(()=>{
   clearTimeout(draw)
   resize.disconnect()
   overlay.dataset.stage='ready'
   shell.inert=false
   window.removeEventListener('keydown',block,true)
   if(focus)entry.focus({preventScroll:true})
   if(welcome)window.niangao.set({host:actor,scene:'welcome',reduce:!moving(),key:room.id})
   setTimeout(()=>{overlay.hidden=true},moving()?190:0)
  },1740)
 },{once:true})
})()
