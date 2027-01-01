const drawerCompact=matchMedia('(max-width:1139px)')
let browsing=false,profiling=false,wasClosed=false,returnProfile
const visited=[]
if(['blue','rose','sage'].includes(options.get('accent')))root.dataset.accent=options.get('accent')
function trackVisit(c){
 if(c===blank)return
 const old=visited.indexOf(c)
 if(old>=0)visited.splice(old,1)
 visited.unshift(c)
}
function syncPortrait(){
 $('profileKey').querySelector('img').src=window.niangao.portrait()
 if(profiling)refreshProfile()
}
document.addEventListener('portraitchange',syncPortrait)
syncPortrait()
function displayProfile(open,tab){
 if(open&&browsing)toggleIdeas(false)
 if(open&&compact.matches&&!closed)sidebar(false)
 if(open&&!profiling)returnProfile=document.activeElement
 const overlay=open&&drawerCompact.matches
 profiling=open
 flip([$('column'),$('title'),document.querySelector('.crumb')],()=>{
  shell.classList.toggle('profiling',open)
  updateListWidth()
  $('profile').inert=!open
  $('profileVeil').inert=!overlay
  $('navigation').inert=overlay
  $('room').inert=overlay||compact.matches&&!closed
  for(const b of all('#activity,#activityKey,#identity,#profileKey'))b.setAttribute('aria-expanded',open)
 })
 if(open){
  if(tab)profileTab(tab)
  refreshProfile()
  if(overlay)$('profileClose').focus({preventScroll:true})
 }else if($('profile').contains(document.activeElement)||overlay||document.activeElement===document.body){
  const target=returnProfile?.getBoundingClientRect().width&&!returnProfile.closest('[inert]')?returnProfile:$('activity')
  target.focus({preventScroll:true})
 }
 sizeEntry();pin()
}
drawerCompact.addEventListener('change',()=>{if(profiling)displayProfile(true)})
function openProfileChat(c){
 if(drawerCompact.matches)displayProfile(false)
 choose(c)
}
function toggleIdeas(on){
 if(browsing===on)return
 if(on&&profiling)displayProfile(false)
 if(on){wasClosed=closed;sidebar(false)}
 browsing=on
 shell.classList.toggle('browsing',on)
 $('room').hidden=on
 $('ideasKey').setAttribute('aria-pressed',on)
 $('chatKey').setAttribute('aria-pressed',!on)
 presentIdeas(on)
 if(!on){
  if(!compact.matches&&!wasClosed)sidebar(true)
  if(!compact.matches)$('ideasKey').focus({preventScroll:true})
  else $('openSide').focus({preventScroll:true})
  sizeEntry();pin()
 }
}
function openIdea(question){
 choose(blank)
 const previous=room.draft
 draft(previous&&previous!==question?previous+'\n'+question:question)
}
const finder=$('finder'),findBox=$('findQuery'),results=$('matchList')
let matchIndex=0,matches=[],dismissTimer
function lookup(c,q){
 const text=c.searchText||''
 const hit=text.toLocaleLowerCase().indexOf(q)
 const titleAt=c.title.toLocaleLowerCase().indexOf(q)
 return {c,hit,titleAt,text}
}
function snippetFor(el,text,hit,q){
 const start=hit<0?0:Math.max(0,hit-9)
 const prefix=start?'…':''
 const excerpt=prefix+text.slice(start,start+Math.max(86,q.length+16))
 if(q&&hit>=0)highlight(el,excerpt,prefix.length+hit-start,q.length)
 else el.textContent=excerpt
}
function activeMatch(index,scroll=true){
 if(!matches.length){findBox.removeAttribute('aria-activedescendant');return}
 matchIndex=(index+matches.length)%matches.length
 for(const [i,el] of Array.from(results.children).entries())el.setAttribute('aria-selected',i===matchIndex)
 const current=results.children[matchIndex]
 findBox.setAttribute('aria-activedescendant',current.id)
 if(scroll)current.scrollIntoView({block:'nearest'})
}
function findMatches(){
 const q=findBox.value.trim().toLocaleLowerCase()
 $('findClear').hidden=!findBox.value
 $('matchHeading').textContent=q?'搜索结果':'最近访问'
 const order=[...new Set([...visited,...chats])]
 matches=order.map(c=>lookup(c,q)).filter(m=>!q||m.hit>=0||m.titleAt>=0)
 if(!q)matches=matches.slice(0,5)
 results.replaceChildren()
 for(const [i,{c,text,hit,titleAt}] of matches.entries()){
  const row=document.createElement('button')
  row.id='match-'+c.id
  row.setAttribute('role','option')
  row.tabIndex=-1
  row.innerHTML='<i>'+icon('session')+'</i><span><strong></strong><small><span></span><time></time></small></span>'
  const title=row.querySelector('strong')
  if(q&&titleAt>=0)highlight(title,c.title,titleAt,q.length)
  else title.textContent=c.title
  snippetFor(row.querySelector('small span'),q?text:c.preview,hit,q)
  row.querySelector('time').textContent=' · '+c.when
  row.onpointermove=()=>{if(matchIndex!==i)activeMatch(i,false)}
  row.onmousedown=e=>e.preventDefault()
  row.onclick=()=>openMatch(i)
  results.append(row)
 }
 $('matchHeading').hidden=!matches.length
 $('findEmpty').hidden=matches.length>0
 $('matchList').parentElement.scrollTop=0
 activeMatch(0,false)
}
function openMatch(index){
 const hit=matches[index]
 if(!hit)return
 const term=findBox.value.trim().toLocaleLowerCase()
 hideFinder(true)
 if(profiling&&drawerCompact.matches)displayProfile(false)
 choose(hit.c,term)
 entry.focus({preventScroll:true})
}
function showFinder(){
 if(finder.open)return
 if(compact.matches&&!closed)sidebar(false)
 hidePop();closeSideMenu()
 findBox.value=''
 findMatches()
 finder.showModal()
 $('searchKey').setAttribute('aria-pressed',true)
 findBox.focus()
}
function hideFinder(instant=false){
 clearTimeout(dismissTimer)
 const finish=()=>{
  finder.close();finder.classList.remove('leaving')
  $('searchKey').setAttribute('aria-pressed',false)
 }
 if(instant||!moving())return finish()
 finder.classList.add('leaving')
 dismissTimer=setTimeout(finish,260)
}
finder.oncancel=e=>{e.preventDefault();hideFinder()}
findBox.oninput=findMatches
$('findClear').onclick=()=>{findBox.value='';findMatches();findBox.focus()}
finder.onkeydown=e=>{
 if(e.isComposing||e.keyCode===229)return
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){
  e.preventDefault()
  activeMatch(matchIndex+(e.key==='ArrowDown'?1:-1))
 }else if(e.target===findBox&&e.key==='Enter'){
  e.preventDefault()
  openMatch(matchIndex)
 }
}
for(const modal of [finder,$('rename')])modal.onclick=e=>{
 if(e.target!==modal)return
 const r=modal.getBoundingClientRect()
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal===finder?hideFinder():modal.close()
}
const sideMenu=$('sideMenu')
let menuRoom
function closeSideMenu(restore=false){
 if(sideMenu.hidden)return
 sideMenu.hidden=true
 $('moreChats').setAttribute('aria-expanded',false)
 if(restore)$('moreChats').focus()
}
function chatOptions(anchor,c){
 if(!sideMenu.hidden){closeSideMenu(true);return}
 menuRoom=c
 sideMenu.querySelector('[data-action=rename]').hidden=c===blank
 $('moreChats').setAttribute('aria-expanded',true)
 sideMenu.hidden=false
 const r=anchor.getBoundingClientRect()
 sideMenu.style.left=Math.max(8,r.right-sideMenu.offsetWidth)+'px'
 sideMenu.style.top=Math.max(8,Math.min(innerHeight-8-sideMenu.offsetHeight,r.bottom+6))+'px'
 sideMenu.querySelector('button').focus({preventScroll:true})
}
sideMenu.onkeydown=e=>{
 if(e.key==='Tab'){closeSideMenu(true);return}
 if(!['ArrowUp','ArrowDown'].includes(e.key))return
 e.preventDefault()
 const buttons=all('button:not([hidden])',sideMenu)
 buttons[(buttons.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length].focus()
}
function renameChat(){
 $('nameInput').value=menuRoom.title
 $('saveName').disabled=false
 $('rename').showModal()
 $('nameInput').select()
}
$('nameInput').oninput=()=>$('saveName').disabled=!$('nameInput').value.trim()
$('nameForm').onsubmit=e=>{
 e.preventDefault()
 const name=$('nameInput').value.trim()
 if(!name)return
 menuRoom.title=name
 if(room===menuRoom)$('title').textContent=name
 $('rename').close()
 indexRows()
 notify('会话已重命名')
}
document.addEventListener('pointerdown',e=>{
 if(!sideMenu.hidden&&!e.target.closest('#moreChats,#sideMenu,.row-more'))closeSideMenu()
},true)
window.addEventListener('resize',()=>closeSideMenu())
$('threads').addEventListener('scroll',()=>closeSideMenu(),{passive:true})
