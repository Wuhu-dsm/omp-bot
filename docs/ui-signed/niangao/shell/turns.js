let following=0
function haltFollow(){
 cancelAnimationFrame(following)
 following=0
}
function follow(){
 const to=reader.scrollHeight-reader.clientHeight
 const diff=to-reader.scrollTop
 if(diff<1.5||!moving()) {
  reader.scrollTop=to
  following=0
 }else{
  reader.scrollTop+=Math.max(1,diff*.32)
  following=requestAnimationFrame(follow)
 }
}
function pin(){
 if(room.pinned&&!following){
  if(room.job&&moving())follow()
  else reader.scrollTop=reader.scrollHeight
 }
 $('latest').hidden=room.pinned||room===blank
}
function jump(){
 room.pinned=true
 haltFollow();follow()
 $('latest').hidden=true
}
function sizeEntry(){
 entry.style.height='auto'
 entry.style.height=entry.scrollHeight+'px'
}
function update(scene){
 const active=!!room.job
 const visible=active||!!entry.value.trim()
 $('sendSlot').inert=!visible
 $('sendSlot').classList.toggle('open',visible)
 $('send').disabled=pending()||!visible
 $('send').classList.toggle('stop',active)
 $('send').setAttribute('aria-label',active?'停止生成':'发送')
 $('replay').disabled=active
 $('replay').hidden=active||room===blank||pending()||!!room.turns.at(-1)?.decision
 $('latest').hidden=room.pinned||room===blank
 previewTools()
 syncActor(scene)
}
function draft(text,focus=true){
 room.draft=entry.value=text
 sizeEntry();hidePop();update()
 if(focus)entry.focus({preventScroll:true})
 pin()
}
function snippetButton(sample,i){
 return '<button data-example="'+i+'">'+icon(sample.icon)+sample.short+'</button>'
}
function prepareSamples(){
 $('starters').innerHTML=samples.slice(0,3).map(snippetButton).join('')
 $('examplesList').innerHTML=samples.map(snippetButton).join('')
}
function makeBubble(part,fresh){
 const b=document.createElement('div')
 b.className='bubble'+(part.startsWith('<header>')?' code':'')+(fresh?' fresh':'')
 b.innerHTML=part;icons(b)
 return b
}
function tail(row,t,last,fresh=false){
 const out=row.querySelector('.output')
 if(t.stopped){
  out.insertAdjacentHTML('beforeend','<div class="stopped">已中断'+(last?'<button data-action="replay">'+icon('replay')+'重新生成</button>':'')+'</div>')
 }else if(t.count===t.parts.length&&(!last||!room.job)){
  const tools=document.createElement('div')
  tools.className='toolrow'+(fresh?' fresh':'')
  if(last&&t.follow)tools.insertAdjacentHTML('beforeend','<button class="follow" data-action="follow">'+t.follow+icon('reply')+'</button>')
  appendDecisionLink(tools,t)
  out.append(tools)
  messageActions.mount(row,t)
 }else if(!t.count&&t.wait){
  out.insertAdjacentHTML('beforeend','<div class="typing" role="status" aria-label="年糕正在回复"><b></b><b></b><b></b></div>')
 }
}
function exchange(t,last){
 const row=document.createElement('article')
 row.className='exchange'
 row.innerHTML='<div class="ask"></div><div class="output"></div>'
 row.firstElementChild.textContent=t.q
 messageActions.sent(row,t)
 for(const part of t.parts.slice(0,t.count))row.lastElementChild.append(makeBubble(part,false))
 if(t.chooser)loadPicker(row)
 tail(row,t,last)
 return row
}
function renderTurns(){
 messageActions.restore()
 feed.replaceChildren(...room.turns.map((t,i)=>exchange(t,i===room.turns.length-1)))
 if(room.approval)markLook()
}
function stop(s){
 clearTimeout(s.job.timer)
 const t=s.turns.at(-1)
 const fragment=s.job.fragment
 if(fragment?.isConnected){
  t.parts=t.parts.slice(0,t.count)
  if(fragment.textContent)t.parts[t.count-1]=fragment.innerHTML
  else t.count--
 }
 s.job=null;t.stopped=true
 if(room===s){renderTurns();update();pin();announce('已中断')}
 rowStatus()
}
function stream(bubble,job){
 const walker=document.createTreeWalker(bubble,NodeFilter.SHOW_TEXT)
 let node
 const texts=[]
 while((node=walker.nextNode()))if(!node.parentElement.closest('button,header'))texts.push(node)
 const count=texts.reduce((n,t)=>n+t.length,0)
 const text=texts.map(node=>node.data)
 texts.forEach(t=>t.data='')
 job.fragment=bubble
 job.finishFragment=()=>{
  texts.forEach((t,i)=>t.data=text[i])
  job.fragment=null
  job.finishFragment=null
 }
 const start=performance.now()
 function tick(time){
  if(room.job!==job||job.fragment!==bubble||!bubble.isConnected)return
  let left=root.classList.contains('reduce')?count:Math.min(count,Math.ceil((time-start)*.072))
  const more=left<count
  texts.forEach((t,i)=>{
   const value=text[i].slice(0,Math.max(0,left))
   if(value!==t.data)t.data=value
   left-=text[i].length
  })
  pin()
  if(more)requestAnimationFrame(tick)
 }
 tick(start+14)
 return Math.min(count/0.072+160,2000)
}
function run(s,q,sample,quote){
 const t={original:sample,quote,parts:sample.parts,follow:sample.follow,extra:sample.extra,q,count:0,wait:false,stopped:false}
 const job=s.job={phase:'think'}
 s.turns.push(t);s.pinned=true
 if(room===s)renderTurns()
 else choose(s)
 if(moving())feed.lastElementChild.firstElementChild.classList.add('new')
 update();rowStatus();pin();announce('年糕正在思考')
 function later(delay,fn){job.timer=setTimeout(fn,delay)}
 function complete(){
  job.finishFragment?.()
  s.job=null
  if(room===s){
   const row=feed.lastElementChild
   if(!row.querySelector('.toolrow'))tail(row,t,true,moving())
   update(s.draft.trim()?'listen':'done')
   announce('回复完成');pin()
  }
  if(room===s&&room.approval)markLook()
  rowStatus()
 }
 function reveal(){
  job.finishFragment?.()
  const part=t.parts[t.count++]
  let delay=700
  if(room===s){
   const out=feed.lastElementChild.lastElementChild
   out.querySelector('.typing')?.remove()
   const bubble=makeBubble(part,moving())
   out.append(bubble)
   if(!root.classList.contains('reduce')&&!bubble.querySelector('ol,pre'))delay=stream(bubble,job)
   else if(moving()&&bubble.querySelector('ol'))all('li',bubble).forEach((line,i)=>line.animate([{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:180,delay:i*90,easing,fill:'backwards'}))
   pin()
  }
  later(delay,t.count<t.parts.length?reveal:complete)
 }
 later(180,()=>{
  t.wait=true
  if(room===s){tail(feed.lastElementChild,t,true);pin()}
  later(1100,()=>{
   job.phase=sample.creative?'make':'work'
   if(room===s){syncActor();announce(sample.creative?'年糕正在创作':'年糕正在工作')}
   later(1850,reveal)
  })
 })
}
function send(){
 if(pending())return
 if(room.job){stop(room);return}
 const q=entry.value.trim()
 if(!q)return
 const previous=room.turns.at(-1)
 const item=[...samples,...ideaSamples].find(s=>s.q===q)
 const data=item||(previous?.follow===q?{parts:previous.extra,creative:previous.original?.creative}:{parts:['这条消息只在本地演示。点输入框左边的加号，选个问题试试完整回复。']})
 room.draft='';entry.value='';sizeEntry();hidePop()
 let target=room
 if(room===blank){
  const title=item?.title||Array.from(q).slice(0,15).join('').replace(/\s+/g,' ')
  let unique=title
  for(let i=2;chats.some(c=>c.title===unique);i++)unique=title+' · '+i
  target=newThread(unique)
  chats.splice(1,0,target);indexRows();$('threads').scrollTop=0
 }
 run(target,q,data,messageActions.take())
 entry.focus({preventScroll:true})
}
function replay(){
 if(room.demo){conversationCommand('replay');return}
 if(room.job||room===blank||pending()||room.turns.at(-1)?.decision)return
 hidePop()
 const previous=room.turns.pop()
 run(room,previous.q,previous.original||previous,previous.quote)
}
async function copyReply(button,code){
 const scope=button.closest(code?'.bubble':'.output')
 const targets=code?[scope.querySelector('pre')]:all('.bubble',scope)
 const value=targets.map(t=>t.querySelector('pre')?.textContent||t.innerText).join('\n\n')
 try{await navigator.clipboard.writeText(value)}
 catch{
  const range=document.createRange()
  range.setStartBefore(targets[0]);range.setEndAfter(targets.at(-1))
  getSelection().removeAllRanges();getSelection().addRange(range)
  notify('已选中，请按 ⌘C 复制')
  return
 }
 if(!code)notify('已复制回复')
 if(!button.isConnected||button.dataset.busy)return
 const before=button.innerHTML
 button.dataset.busy='yes'
 button.innerHTML=icon('check')+(code?'已复制':'')
 label(button,'已复制');announce('已复制')
 setTimeout(()=>{button.innerHTML=before;label(button,code?'复制代码':'复制回复');delete button.dataset.busy},1400)
}
