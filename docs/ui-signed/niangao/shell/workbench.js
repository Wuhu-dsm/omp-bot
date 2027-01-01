const $=id=>document.getElementById(id)
const all=(s,el=document)=>Array.from(el.querySelectorAll(s))
if(window===window.top)for(const element of all('[data-autofocus]'))element.autofocus=true
const shell=$('workspace'), entry=$('entry'), reader=$('reader'),feed=$('feed')
const root=document.documentElement
const options=new URLSearchParams(location.search)
const scheme=matchMedia('(prefers-color-scheme:dark)')
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const compact=matchMedia('(max-width:839px)')
function icon(name){
 return '<svg aria-hidden="true" class="ic" data-shape="'+name+'"><use href="#i-'+name+'"/></svg>'
}
function icons(scope){all('[data-i]',scope).forEach(node=>node.outerHTML=icon(node.dataset.i))}
function newThread(title='新建会话',turns=[],group='今天',when='刚刚'){
 return {id:String(++serial),title,turns,when,group,job:null,draft:'',pinned:true,scroll:0}
}
let serial=0
const chats=samples.map(sample=>newThread(sample.title,[{...sample,count:sample.parts.length}],sample.group,sample.when))
const blank=newThread()
let room=['home','launch'].includes(options.get('scene'))?blank:chats[options.get('scene')==='code'?1:0]
let mode=['light','system'].includes(options.get('mode'))?options.get('mode'):'dark'
let motionOff=options.get('reduce')==='1'
let closed=compact.matches,searching=false
function label(b,name){b.title=name;b.setAttribute('aria-label',name)}
function color(){
 const theme=mode==='system'?(scheme.matches?'dark':'light'):mode
 root.dataset.mode=theme
 label($('switchTheme'),theme==='dark'?'切换到浅色':'切换到深色')
 all('[data-mode-choice]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.modeChoice===mode))
}
function reduce(){
 const off=reduced.matches||motionOff
 $('motion').checked=off
 $('motion').disabled=reduced.matches
 $('systemNote').hidden=!reduced.matches
 root.classList.toggle('reduce',off)
 if(off)for(const a of document.getAnimations())a.cancel()
}
const moving=()=>!root.matches('.reduce,.keyed,.first')
const easing='cubic-bezier(.15,1,.4,1)'
const announce=text=>{$('announcement').textContent=text}
const actor=$('actor')
let lastState='',restTimer
function syncActor(scene){
 if(room.demo){clearTimeout(restTimer);return}
 if(!scene)scene=pending()?'idle':room.job?room.job.phase:room.draft.trim()?'listen':room===blank?'welcome':'idle'
 const key=room.id
 const identity=scene+key
 if(identity!==lastState){
  clearTimeout(restTimer)
  lastState=identity
  const caption=scene==='think'?'年糕在思考':scene==='work'?'年糕在工作':scene==='make'?'年糕在创作':scene==='done'?'完成啦':'年糕'
  statusLabel(caption)
  if(scene==='welcome'||scene==='idle')restTimer=setTimeout(()=>syncActor('rest'),scene==='welcome'?12000:60000)
  if(scene==='done')restTimer=setTimeout(()=>syncActor(),3500)
 }
 window.niangao.set({host:actor,scene,reduce:root.classList.contains('reduce'),key})
}
const flights=new WeakMap()
function flip(elements,mutate){
 if(!moving()){elements.forEach(el=>flights.get(el)?.cancel());return mutate()}
 const before=elements.map(el=>el.getBoundingClientRect())
 mutate()
 elements.forEach((el,i)=>{
  flights.get(el)?.cancel()
  const r=el.getBoundingClientRect(),p=before[i]
  if(!p.width||!r.width)return
  const dx=p.x-r.x+(p.width-r.width)/2,dy=p.y-r.y+(p.height-r.height)/2
  if(Math.abs(dx)+Math.abs(dy)<.5)return
  if(el===$('traySkin')){
   const half=(p.height-r.height)/2
   flights.set(el,el.animate([{transform:'translate('+dx+'px,'+dy+'px)',top:-half+'px',bottom:-half+'px'},{transform:'none',top:0,bottom:0}],{duration:260,easing}))
   return
  }
  const scale=el===actor?p.width/r.width:1
  flights.set(el,el.animate([{transform:'translate('+dx+'px,'+dy+'px) scale('+scale+')'},{transform:'none'}],{duration:el===actor?300:260,easing}))
 })
}
function layout(){
 shell.classList.toggle('narrow',compact.matches)
 shell.classList.toggle('closed',closed)
 $('side').inert=closed
 $('dock').inert=closed&&compact.matches
 $('room').inert=(!closed&&compact.matches)||(profiling&&drawerCompact.matches)
 $('veil').inert=closed||!compact.matches
 $('chatKey').setAttribute('aria-pressed',!browsing)
 $('searchKey').setAttribute('aria-pressed',$('finder').open)
 $('openSide').setAttribute('aria-expanded',!closed)
 $('chatKey').setAttribute('aria-expanded',!closed)
 updateListWidth()
}
function sidebar(open){
 const returnFocus=!open&&(compact.matches?$('navigation'):$('side')).contains(document.activeElement)
 if(!open){closeSideMenu();search(false)}
 closed=!open
 flip([$('column'),document.querySelector('.crumb'),$('title')],layout)
 if(compact.matches&&!closed)$('chatKey').focus({preventScroll:true})
 if(returnFocus)(compact.matches?$('openSide'):$('chatKey')).focus({preventScroll:true})
}
function search(on){
 if(on&&closed)sidebar(true)
 if(!on)$('query').value=''
 filter()
 if(on)$('query').focus()
}
function locate(query){
 const target=all('.ask,.bubble',feed).find(b=>b.textContent.toLocaleLowerCase().includes(query))
 if(!target)return
 const mid=target.getBoundingClientRect().top-reader.getBoundingClientRect().top+(target.offsetHeight-reader.clientHeight)/2
 reader.scrollTop+=mid
 room.pinned=reader.scrollHeight-reader.scrollTop-reader.clientHeight<18
 target.classList.add('located')
 let selected
 if(globalThis.CSS?.highlights&&globalThis.Highlight){
  const walker=document.createTreeWalker(target,NodeFilter.SHOW_TEXT)
  let node
  while((node=walker.nextNode())){
   const offset=node.data.toLocaleLowerCase().indexOf(query)
   if(offset<0||offset+query.length>node.length)continue
   const range=new Range()
   range.setStart(node,offset);range.setEnd(node,offset+query.length)
   selected=new Highlight(range)
   CSS.highlights.set('found',selected)
   break
  }
 }
 setTimeout(()=>{
  target.classList.remove('located')
  if(selected&&CSS.highlights.get('found')===selected)CSS.highlights.delete('found')
 },2000)
}
function highlight(text,value,at,length){
 const mark=document.createElement('mark')
 mark.textContent=value.slice(at,at+length)
 text.replaceChildren(value.slice(0,at),mark,value.slice(at+length))
}
function filter(){
 const q=$('query').value.trim().toLocaleLowerCase()
 searching=!!q
 $('side').classList.toggle('searching',searching)
 $('side').querySelector('[data-action=clear-search]').hidden=!searching
 let seen=0
 all('#rows [data-chat]').forEach((row,i)=>{
  const {c,titleAt,text,hit}=lookup(chats[i],q)
  const label=row.querySelector('span')
  row.parentElement.hidden=row.hidden=!!q&&titleAt<0&&hit<0
  if(row.hidden)return
  seen++
  label.textContent=c.title
  if(q&&titleAt>=0)highlight(label,c.title,titleAt,q.length)
  else if(q){
   const excerpt=document.createElement('small')
   snippetFor(excerpt,text,hit,q)
   label.append(excerpt)
  }
 })
 all('#rows h3').forEach(h=>h.hidden=searching)
 for(const section of all('.day-group')){
  section.hidden=searching&&!section.querySelector('[data-chat]:not([hidden])')
  showDay(section,searching||!collapsedDays.has(section.dataset.day))
 }
 $('empty').hidden=seen>0
 selection()
}
const collapsedDays=new Set()
function showDay(group,expand){
 const h=group.previousElementSibling
 group.inert=!expand
 group.classList.toggle('folded',!expand)
 h.firstElementChild.setAttribute('aria-expanded',expand)
}
function indexRows(){
 const rows=$('rows')
 rows.replaceChildren()
 let group,holder=rows
 chats.forEach(c=>{
  if(c!==lookRoom&&group!==c.group){
   const h=document.createElement('h3')
   const fold=document.createElement('button')
   fold.className='day-label'
   fold.textContent=group?c.group:'其他会话'
   fold.insertAdjacentHTML('beforeend',icon('down'))
   h.append(fold)
   const section=document.createElement('div')
   section.dataset.day=c.group
   section.className='day-group'
   section.append(document.createElement('div'))
   holder=section.firstElementChild
   fold.onclick=()=>{
    if(collapsedDays.has(c.group))collapsedDays.delete(c.group)
    else collapsedDays.add(c.group)
    showDay(section,!collapsedDays.has(c.group))
    selection()
   }
   if(!group)h.insertAdjacentHTML('beforeend','<button id="create" class="circle" data-action="compose" aria-label="新建会话" title="新建会话"><svg class="ic" aria-hidden="true"><use href="#composer-plus"/></svg></button>')
   group=c.group
   rows.append(h,section)
  }
  const wrap=document.createElement('div')
  wrap.className='chat-item'
  wrap.innerHTML='<button class="thread"><span></span><div class="busy" aria-hidden="true" hidden><i></i><i></i><i></i><i></i></div><i class="waiting-dot" hidden></i><time></time></button><button class="circle row-more" aria-label="会话操作" data-action="row-more">'+icon('more')+'</button>'
  const b=wrap.firstElementChild
  b.dataset.chat=c.id
  b.querySelector('span').textContent=c.title
  b.querySelector('time').textContent=c.when
  wrap.lastElementChild.setAttribute('aria-label',c.title+'的操作')
  holder.append(wrap)
 })
 rowStatus()
 filter()
}
function rowStatus(){
 all('#rows [data-chat]').forEach((b,i)=>{
  const c=chats[i]
  const messages=c.turns.map(t=>[t.q,...t.parts.slice(0,t.count).map(html=>html.replace(/<button\b[^>]*>[\s\S]*?<\/button>/g,'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim())])
  c.searchText=messages.flat().join(' ')
  const latest=messages.at(-1)
  c.preview=(c.turns.at(-1)?.parts.at(-1)?.startsWith('<header>')?latest[1]:latest?.at(-1))||c.title
  b.querySelector('.busy').hidden=!c.job
  b.querySelector('.waiting-dot').hidden=!pending(c)
  b.setAttribute('aria-label',c.title+(c.job?'，工作中':pending(c)?'，需要批准':''))
 })
 $('chatKey').classList.toggle('has-alert',chats.some(c=>pending(c)))
 if(profiling)refreshProfile()
}
function selection(){
 const cursor=$('cursor')
 let active
 all('#rows [data-chat]').forEach(b=>{
  const yes=b.dataset.chat===room.id
  if(yes&&!b.hidden&&!b.closest('.folded'))active=b
  b.setAttribute('aria-current',yes)
 })
 cursor.style.opacity=active?1:0
 if(active)cursor.style.height=active.offsetHeight+'px'
 if(active)cursor.style.transform='translateY('+($('rows').offsetTop+active.parentElement.offsetTop)+'px)'
}
function choose(next,term){
 if(browsing)toggleIdeas(false)
 trackVisit(next)
 hidePop()
 const query=term??(searching?$('query').value.trim().toLocaleLowerCase():'')
 const expand=collapsedDays.delete(next.group)
 if(searching||expand)search(false)
 if(compact.matches&&!closed)sidebar(false)
 haltFollow()
 if(room!==blank)room.scroll=reader.scrollTop
 const home=next===blank
 const swap=home!==(room===blank)
 room=next
 showConversation()
 flip([actor,$('traySkin'),entry,$('entryActions')],()=>{
  shell.classList.toggle('home',home)
  $('title').textContent=room.title
  entry.placeholder=home?'问年糕一个问题…':'消息'
  entry.value=room.draft
  sizeEntry()
  renderTurns()
  showDecision()
 })
 if(moving()&&swap){
  const next=home?document.querySelector('#presence h2'):$('identity')
  next.animate([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:180,delay:140,fill:'backwards',easing})
 }
 if(moving()&&!home)feed.animate([{opacity:.12,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:180,easing:'cubic-bezier(0,0,.58,1)'})
 selection();update()
 if(profiling)refreshProfile()
 reader.scrollTop=room.pinned?reader.scrollHeight:room.scroll
 if(query&&!room.title.toLocaleLowerCase().includes(query))locate(query)
 if(!room.demo&&(home||compact.matches)&&(!root.classList.contains('first')||home&&window===window.top))entry.focus({preventScroll:true})
}
