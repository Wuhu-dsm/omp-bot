const {refreshProfile,profileTab}=(()=>{
 const panel=$('profilePanel'),bar=$('profileTabs'),tabs=all('button',bar)
 const collapsed=new Set(),positions=new Map()
 let page='activity',slide
 const badge=(c,t)=>pending(c)?'pr-alert':c.job?'pr-run':t?.stopped?'pr-skip':'pr-done'
 function item(key,title,detail,time,image,activate){
  const b=document.createElement('button')
  b.className='pr-item'
  b.dataset.prKey=key
  b.innerHTML='<span class="pr-badge"></span><span class="pr-text"><strong></strong></span><span class="pr-arrow">'+icon('right')+'</span>'
  if(typeof image==='string')b.firstElementChild.innerHTML=icon(image)
  else b.firstElementChild.append(image)
  const text=b.querySelector('.pr-text')
  text.firstElementChild.textContent=title
  for(const [tag,value] of [['small',detail],['time',time]]){
   if(!value)continue
   const part=document.createElement(tag)
   part.textContent=value
   text.append(part)
  }
  b.onclick=activate
  return b
 }
 function group(name,rows){
  if(!rows.length)return
  const key=page+'-'+name
  const section=document.createElement('section')
  section.className='pr-section'
  const title=document.createElement('button')
  title.className='pr-toggle'
  title.dataset.prKey=key
  title.append(document.createTextNode(name))
  title.insertAdjacentHTML('beforeend',icon('down'))
  const wrap=document.createElement('div')
  wrap.className='pr-fold'
  const content=document.createElement('div')
  content.className='pr-items'
  content.append(...rows)
  wrap.append(content)
  function sync(){
   const closed=collapsed.has(key)
   title.setAttribute('aria-expanded',String(!closed))
   wrap.inert=closed
  }
  title.onclick=()=>{
   if(collapsed.has(key))collapsed.delete(key)
   else collapsed.add(key)
   sync()
  }
  sync()
  section.append(title,wrap)
  panel.append(section)
 }
 function empty(shape,title,detail){
  const message=document.createElement('div')
  message.className='pr-empty'
  message.innerHTML=icon(shape)+'<strong>'+title+'</strong><span>'+detail+'</span>'
  panel.append(message)
 }
 function activity(c){
  const last=c.turns.at(-1)
  const detail=pending(c)?c.approval.title:c.job?'正在回复':last?.stopped?'回复已中断':last?.q
  return item(c.id,c.title,detail,c.when,badge(c,last),()=>openProfileChat(c))
 }
 function decision(c){
  const a=c.approval
  const denied=a.status==='declined'
  const state=pending(c)?'需要批准':denied?'已拒绝':'已同意'
  return item(c.id,a.title,c.title,state,pending(c)?'pr-alert':denied?'pr-skip':'pr-done',()=>openProfileChat(c))
 }
 function thread(c){
  const title=c===room?c.title+' · 当前':c.title
  return item(c.id,title,c.draft.trim()?'草稿 · '+c.draft:c.when,'','pr-chat',()=>openProfileChat(c))
 }
 function render(){
  const focused=panel.contains(document.activeElement)?document.activeElement.dataset.prKey:null
  const scroll=panel.scrollTop
  panel.replaceChildren()
  if(page==='activity'){
   group('需要处理',chats.filter(pending).map(activity))
   const dates=new Map()
   for(const c of chats){
    if(pending(c))continue
    if(!dates.has(c.group))dates.set(c.group,[])
    dates.get(c.group).push(activity(c))
   }
   for(const [date,rows] of dates)group(date,rows)
   if(!panel.childElementCount)empty('pr-list','暂无动态','开始会话后，可在这里查看进展。')
  }else if(page==='approval'){
   group('待审批',chats.filter(pending).map(decision))
   group('已处理',chats.filter(c=>c.approval&&!pending(c)).map(decision))
   if(!panel.childElementCount)empty('pr-shield','暂无审批','需要你确认的操作会出现在这里。')
  }else if(page==='actions'){
   const clips=all('#ng-list [data-clip]')
   group('动作预览',clips.map(b=>{
    const key=b.dataset.clip
    return item(key,b.textContent,'','',b.querySelector('img').cloneNode(),()=>window.niangao.open(key))
   }))
  }else{
   group('未发送的草稿',[blank,...chats].filter(c=>c.draft.trim()).map(thread))
   group('会话列表',chats.filter(c=>!c.draft.trim()).map(thread))
   if(!panel.childElementCount)empty('pr-chat','暂无会话','发送第一条消息后，可从这里返回。')
  }
  panel.scrollTop=scroll
  if(focused)all('button',panel).find(b=>b.dataset.prKey===focused)?.focus({preventScroll:true})
 }
 function refreshProfile(){
  const img=$('pr-portrait')
  const url=window.niangao.portrait()
  if(img.src!==url)img.src=url
  const status=$('pr-status')
  status.classList.toggle('pr-live',pending(room)||!!room.job)
  status.querySelector('span').textContent=pending(room)?'需要批准':room.job?'正在回复':'本地演示'
  $('pr-approval').classList.toggle('pr-alert',chats.some(pending))
  if(!$('ng-stage').open)render()
 }
 function profileTab(key){
  const target=tabs.find(b=>b.dataset.profileTab===key)
  if(page===key)return
  positions.set(page,panel.scrollTop)
  const direction=Math.sign(tabs.indexOf(target)-tabs.findIndex(b=>b.dataset.profileTab===page))
  slide?.cancel()
  $('profile').querySelector('.pr-previous')?.remove()
  let previous
  if(moving()&&panel.offsetHeight){
   previous=document.createElement('div')
   previous.className='pr-previous'
   previous.inert=true
   previous.style.height=panel.offsetHeight+'px'
   previous.append(...panel.childNodes)
   panel.after(previous)
   previous.scrollTop=positions.get(page)
  }
  page=key
  for(const b of tabs){
   b.setAttribute('aria-selected',String(b===target))
   b.tabIndex=b===target?0:-1
  }
  panel.setAttribute('aria-labelledby',target.id)
  bar.style.setProperty('--pr-active',tabs.indexOf(target))
  render()
  panel.scrollTop=positions.get(page)||0
  if(previous){
   const timing={duration:320,easing:getComputedStyle(root).getPropertyValue('--pane-ease').trim()||easing}
   const center={opacity:1,transform:'none'}
   const edge=d=>({opacity:0,transform:'translateX('+d*100+'%)'})
   const exit=previous.animate([center,edge(-direction)],timing)
   exit.onfinish=exit.oncancel=()=>previous.remove()
   slide=panel.animate([edge(direction),center],timing)
  }
 }
 for(const b of tabs)b.onclick=()=>profileTab(b.dataset.profileTab)
 bar.onkeydown=e=>{
  const i=tabs.indexOf(e.target)
  if(e.altKey||e.metaKey||e.ctrlKey||i<0)return
  let next
  if(e.key==='ArrowLeft')next=tabs.at(i-1)
  else if(e.key==='ArrowRight')next=tabs[(i+1)%tabs.length]
  else if(e.key==='Home')next=tabs[0]
  else if(e.key==='End')next=tabs.at(-1)
  else return
  e.preventDefault()
  next.focus({preventScroll:true})
  profileTab(next.dataset.profileTab)
 }
 $('pr-picture').onclick=()=>showGallery()
 $('ng-stage').addEventListener('close',()=>{if(!$('profile').inert)refreshProfile()})
 return {refreshProfile,profileTab}
})()
