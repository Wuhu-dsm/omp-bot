// Keep a single editor mounted. A menu borrows the focus without replacing a draft.
const tray=$('tray'),trayTools=all('#entryActions .tray-tool')
let trayMenu=null,composing=false,draftOffset=0
function tools(open){
 if(!open&&tray.classList.contains('expanded'))draftOffset=entry.scrollTop
 const changed=tray.classList.contains('expanded')!==open
 tray.classList.toggle('expanded',open)
 if(!open)entry.scrollTop=0
 else if(changed)entry.scrollTop=draftOffset
 for(const button of trayTools)button.inert=!open
 $('mic').inert=!open
}
function previewTools(){
 const used=room.turns.length?20:0
 $('compose').style.setProperty('--used',used+'%')
 $('usageValue').textContent='已使用 '+used+'% · 剩余 '+(100-used)+'%'
 const name=room.previewModel||'清风'
 $('modelButton').querySelector('span').textContent=name
 $('modelButton').setAttribute('aria-label','示例模型，'+name)
 for(const b of all('#modelMenu button'))b.setAttribute('aria-pressed',b.textContent===name)
 tools(tray.classList.contains('expanded'))
}
// Interrupt a card in place if the same trigger is pressed during its exit.
function revealPopup(menu,open){
 const card=menu.classList.contains('tray-card')
 const offset=card?(menu.classList.contains('right')?8:-8):(menu.classList.contains('below')?-8:8)
 const out={opacity:0,transform:(card?'translateX(':'translateY(')+offset+'px) scale(.95)'}
 const shown={opacity:1,transform:'none'}
 const style=getComputedStyle(menu)
 const active=menu.getAnimations()
 const from=active.length?{transform:style.transform,opacity:style.opacity}:open?out:shown
 for(const animation of active)animation.cancel()
 menu.inert=!open
 if(!moving()){menu.hidden=!open;return}
 const duration=card?(open?300:200):150
 const easing=open?'cubic-bezier(.15,1,.4,1)':'cubic-bezier(.45,.1,.2,1)'
 const motion=menu.animate([from,open?shown:out],{duration,easing})
 if(!open)motion.onfinish=motion.oncancel=()=>{if(menu.inert)menu.hidden=true}
}
function hidePop(restore=false){
 if(!trayMenu)return
 const {button,menu}=trayMenu
 trayMenu=null
 revealPopup(menu,false)
 button.setAttribute('aria-expanded','false')
 $('latest').hidden=room.pinned||room===blank
 if(restore)entry.focus({preventScroll:true})
}
function alignTrayMenu(){
 if(!trayMenu)return
 const {button,menu}=trayMenu
 const rect=tray.getBoundingClientRect(),box=$('compose').getBoundingClientRect()
 const above=rect.top-20,below=innerHeight-rect.bottom-20
 const downward=below>above
 const top=downward?rect.bottom-box.top+8:rect.top-box.top-8
 menu.classList.toggle('below',downward)
 menu.classList.toggle('right',button!==$('privacy')&&button!==$('plus'))
 menu.style.maxHeight=Math.max(0,downward?below:above)+'px'
 menu.style.setProperty('--offset',(downward?top:box.height-top)+'px')
}
function pop(button,pointed=false){
 const wasOpen=trayMenu?.button===button
 hidePop(true)
 if(wasOpen)return
 const menu=$(button.getAttribute('aria-controls'))
 trayMenu={button,menu}
 tools(true)
 menu.classList.toggle('pointed',pointed)
 menu.hidden=false
 button.setAttribute('aria-expanded','true')
 $('latest').hidden=true
 alignTrayMenu()
 revealPopup(menu,true)
 const first=menu.querySelector('[aria-pressed=true]')||menu.querySelector('button')
 first.focus({preventScroll:true})
}
new ResizeObserver(alignTrayMenu).observe(tray)
window.addEventListener('resize',alignTrayMenu)
$('entryActions').addEventListener('mousedown',e=>e.preventDefault())
$('entryActions').addEventListener('click',e=>{
 const button=e.target.closest('button[aria-controls]')
 if(button)pop(button,e.detail>0)
})
$('modelMenu').addEventListener('click',e=>{
 const b=e.target.closest('button')
 if(!b)return
 room.previewModel=b.textContent
 previewTools()
 hidePop(true)
 announce('已切换到示例模型'+room.previewModel)
})
for(const b of all('#compose .dismiss'))b.onclick=()=>hidePop(true)
tray.addEventListener('click',e=>{
 if(!e.target.closest('textarea,button'))entry.focus({preventScroll:true})
})
entry.addEventListener('compositionstart',()=>{composing=true})
entry.addEventListener('compositionend',()=>{composing=false;focusTools()})
function focusTools(){
 if(composing)return
 const focus=document.activeElement
 const editing=tray.contains(focus)
 if(trayMenu&&!editing&&!trayMenu.menu.contains(focus))hidePop()
 tools(document.hasFocus()&&(editing||!!trayMenu))
}
$('compose').addEventListener('focusin',e=>{
 if(e.target===entry)hidePop()
 focusTools()
})
$('compose').addEventListener('focusout',()=>queueMicrotask(focusTools))
window.addEventListener('blur',()=>{if(!composing){hidePop();tools(false)}})
window.addEventListener('focus',focusTools)
$('compose').addEventListener('keydown',e=>{
 if(!trayMenu||e.isComposing)return
 const {menu}=trayMenu
 menu.classList.remove('pointed')
 if(e.key==='Escape'){
  e.preventDefault()
  if(!e.repeat)hidePop(true)
 }else if(['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
  e.preventDefault()
  const buttons=all('button',menu),index=buttons.indexOf(document.activeElement)
  const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+buttons.length+(e.key==='ArrowDown'?1:-1))%buttons.length
  buttons[next].focus({preventScroll:true})
 }
})
