let tipTimer
function notify(text){
 announce(text)
 $('notice').textContent=text
 $('notice').hidden=false
 clearTimeout(tipTimer)
 tipTimer=setTimeout(()=>$('notice').hidden=true,2400)
}
function showSettings(){
 if(compact.matches&&!closed)sidebar(false)
 $('settings').showModal()
}
function showGallery(){
 if(compact.matches&&!closed)sidebar(false)
 window.niangao.open()
}
function modeChoice(key){
 mode=key
 color()
}
shell.addEventListener('click',e=>{
 const b=e.target.closest('button')
 if(!e.target.closest('#compose'))hidePop()
 if(!b)return
 const d=b.dataset
 if(sideMenu.contains(b))closeSideMenu()
 if(d.look!==undefined)pickLook(+d.look)
 if(d.chat)choose(chats.find(c=>c.id===d.chat))
 if(d.example!==undefined)draft(samples[+d.example].q)
 if(d.modeChoice)modeChoice(d.modeChoice)
 if(d.typeChoice)typeface(d.typeChoice)
 switch(d.action){
  case 'compose':choose(blank);break
  case 'fold':sidebar(closed);break
  case 'close-side':sidebar(false);break
  case 'chats':if(browsing)toggleIdeas(false);else sidebar(closed);break
  case 'search':showFinder();break
  case 'ideas':toggleIdeas(!browsing);break
  case 'profile':displayProfile(!profiling);break
  case 'activity':displayProfile(!profiling||$('pr-activity').getAttribute('aria-selected')!=='true','activity');break
  case 'more-chats':chatOptions(b,room);break
  case 'row-more':chatOptions(b,chats.find(c=>c.id===b.previousElementSibling.dataset.chat));break
  case 'rename':renameChat();break
  case 'cancel-name':$('rename').close();break
  case 'approval':choose(lookRoom);if(!pending())reopenDecision();break
  case 'request-again':reopenDecision();break
  case 'details':approvalFold();break
  case 'allow':decide(true);break
  case 'decline':decide(false);break
  case 'clear-search':
   if(!$('query').value){search(false);break}
   $('query').value='';filter();$('query').focus();break
  case 'theme':modeChoice(root.dataset.mode==='dark'?'light':'dark');break
  case 'settings':showSettings();break
  case 'close-settings':$('settings').close();break
  case 'gallery':showGallery();break
  case 'send':send();break
  case 'follow':draft(room.turns.at(-1).follow,window===window.top&&!options.has('compact'));window.niangao.acknowledge();break
  case 'replay':replay();break
  case 'latest':jump();break
  case 'copy':case 'copy-code':copyReply(b,d.action==='copy-code');break
 }
})
$('settings').addEventListener('click',e=>{
 if(e.target!==$('settings'))return
 const b=$('settings').getBoundingClientRect()
 if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)$('settings').close()
})
document.addEventListener('pointerdown',e=>{
 root.classList.remove('keyed')
 if(!composing&&!tray.contains(document.activeElement)&&!e.target.closest('#tray,#compose .popup'))tools(false)
 if(e.target.closest('#workspace')&&!e.target.closest('.popup,#entryActions button[aria-controls]'))hidePop()
},true)
document.addEventListener('keydown',e=>{
 if(e.defaultPrevented||composing||e.isComposing||e.keyCode===229||document.querySelector('dialog[open]'))return
 if(e.key==='Tab'){
  root.classList.add('keyed')
  requestAnimationFrame(()=>requestAnimationFrame(()=>root.classList.remove('keyed')))
 }
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();showFinder();return}
 if(e.ctrlKey&&e.key==='Enter'&&pending()){
  e.preventDefault()
  if(!e.repeat)decide(true)
  return
 }
 if(e.key==='Escape'){
  if(e.repeat)return
  if(!sideMenu.hidden)closeSideMenu(true)
  else if(profiling)displayProfile(false)
  else if(browsing)toggleIdeas(false)
  else if(searching)search(false)
  else if(compact.matches&&!closed)sidebar(false)
  else if(pending())decide(false)
  else if(room.job)stop(room)
  else if(e.target===entry)entry.blur()
  return
 }
 if(e.target===$('query')&&e.key==='Enter')$('rows').querySelector('[data-chat]:not([hidden])')?.click()
 if(e.target===entry&&e.key==='Enter'&&!e.shiftKey&&!e.altKey){
  e.preventDefault()
  if(!room.job&&!pending())send()
 }
})
entry.addEventListener('input',()=>{
 room.draft=entry.value
 if(profiling)refreshProfile()
 const surface=$('traySkin')
 const height=surface.offsetHeight
 sizeEntry();hidePop();update();pin()
 const diff=surface.offsetHeight-height
 if(diff&&moving()&&!shell.classList.contains('home'))surface.animate([{top:diff+'px'},{top:'0px'}],{duration:160,easing})
})
$('query').addEventListener('input',filter)
$('motion').addEventListener('change',e=>{motionOff=e.target.checked;reduce();syncActor()})

let hover
actor.addEventListener('pointerenter',e=>{
 if(e.pointerType==='mouse'&&!room.job&&!room.draft.trim()&&moving())hover=setTimeout(()=>{
  if(!room.job&&!room.draft.trim()&&moving()&&!document.querySelector('dialog[open]'))window.niangao.react()
 },550)
})
for(const event of ['pointerleave','click'])actor.addEventListener(event,()=>clearTimeout(hover))
for(const type of ['wheel','touchstart','keydown'])reader.addEventListener(type,haltFollow,{passive:true})
feed.addEventListener('animationend',e=>{
 if(e.animationName==='sendIn')e.target.classList.remove('new')
 if(e.animationName==='reveal'||e.animationName==='actionsIn')e.target.classList.remove('fresh')
})
reader.addEventListener('scroll',()=>{
 if(following)return
 room.pinned=reader.scrollHeight-reader.scrollTop-reader.clientHeight<18
 $('latest').hidden=room.pinned
},{passive:true})
const observer=new ResizeObserver(()=>{pin();selection()})
observer.observe(reader);observer.observe(feed);observer.observe($('rows'))
window.addEventListener('resize',()=>{sizeEntry();pin()})
compact.addEventListener('change',e=>sidebar(!e.matches&&!browsing))
reduced.addEventListener('change',()=>{reduce();syncActor()})
scheme.addEventListener('change',color)
root.classList.add('first','intro')
setTimeout(()=>root.classList.remove('intro'),400)
icons(shell);prepareSamples();indexRows();search(false);layout();color();reduce();choose(room)
requestAnimationFrame(()=>requestAnimationFrame(()=>root.classList.remove('first')))
if(!location.search||options.get('scene')==='send')draft(room.turns.at(-1).follow,window===window.top&&!options.has('compact'))
if(options.has('focus'))tools(true)
if(options.has('tool')){
 const button=all('#entryActions button[aria-controls]').find(b=>b.id===options.get('tool'))
 if(button)pop(button,true)
}
if(options.has('settings'))showSettings()
if(options.has('search'))showFinder()
if(options.has('ideas'))toggleIdeas(true)
if(options.has('profile'))displayProfile(true,'activity')
if(options.has('play')){if(room===blank)choose(chats.find(c=>c!==lookRoom));replay()}

// Local starting points used by the component library. The interactions from
// here on run through the same controls as the full-size B reference.
if(options.has('term')&&finder.open){
 findBox.value=options.get('term')
 findMatches()
}
if(options.get('list')==='closed')sidebar(false)
if(options.get('list')==='wide')setListWidth(maxList,true)
if(options.has('menu')){
 sidebar(true)
 requestAnimationFrame(()=>chatOptions($('moreChats'),room))
}
if(options.has('details')&&pending())$('approvalSummary').click()
