const looks=[
 {label:'奶白 · 歪头',color:'cream',pose:'idle'},
 {label:'蓝灰 · 挥手',color:'blue',pose:'wave'},
 {label:'可可 · 托腮',color:'cocoa',pose:'think'},
 {label:'奶白 · 工作',color:'cream',pose:'work'}
]
const lookPhoto=look=>window.niangao.still(look.color,look.pose)
const introLook={q:'给年糕换个头像，还是穿布偶猫睡衣吧。',parts:['这四张里，最喜欢哪一张？选好后我就换上。'],count:1,chooser:true}
const lookRoom=newThread('年糕的头像',[introLook],'主聊天','刚刚')
chats.unshift(lookRoom)
if(options.get('scene')==='approval')room=lookRoom
function pending(c=room){return c.approval?.status==='pending'}
function makeRequest(index=3){
 return {index,status:'pending',expanded:true,title:'更换年糕的头像'}
}
lookRoom.approval=makeRequest()
function loadPicker(row){
 const output=row.querySelector('.output')
 const block=document.createElement('div')
 block.className='bubble looks'
 block.innerHTML='<div role="group" aria-label="选择年糕的头像">'+looks.map((look,i)=>
  '<button class="pose-choice" data-look="'+i+'" aria-label="'+look.label+'"><img alt="" draggable="false"><span>'+icon('tick')+'</span></button>').join('')+'</div>'
 all('img',block).forEach((image,i)=>{image.src=lookPhoto(looks[i])})
 output.prepend(block)
}
function markLook(){
 const request=room.approval
 for(const b of all('.pose-choice',feed)){
  b.setAttribute('aria-pressed',Number(b.dataset.look)===request.index)
  b.disabled=!!room.job
 }
}
let approvalClock
const requestCard=$('approval')
function resetDecision(){
 clearTimeout(approvalClock)
 $('allow').disabled=true
 const current=room.approval
 if(!pending()||!decisionVisible())return
 approvalClock=setTimeout(()=>{
  if(room.approval===current&&pending()&&decisionVisible())$('allow').disabled=false
 },500)
}
function decisionVisible(){
 return !$('room').hasAttribute('data-msg-menu')&&!document.hidden&&document.hasFocus()&&!requestCard.hidden&&!$('room').inert&&!$('room').hidden&&
  !document.querySelector('dialog[open]')&&$('sideMenu').hidden&&!document.querySelector('#compose .popup:not([hidden])')
}
function showDecision(){
 const req=room.approval
 const shown=pending()
 requestCard.hidden=!shown
 shell.classList.toggle('waiting',shown)
 $('identity').querySelector('small').hidden=!shown
 if(req)markLook()
 if(shown){
  const look=looks[req.index]
  $('requestImage').src=lookPhoto(look)
  $('requestLook').textContent=look.label
  $('approvalSummary').firstElementChild.textContent='更新左栏和资料页的头像，年糕也会换上同款睡衣。'
  $('approvalSummary').setAttribute('aria-expanded',req.expanded)
 }
 resetDecision()
}
function pickLook(index){
 if(room!==lookRoom||room.job||pending()&&room.approval.index===index)return
 $('requestAgain')?.remove()
 room.approval=makeRequest(index)
 showDecision();update();rowStatus();pin()
 announce('需要批准更换为'+looks[index].label)
}
function decide(accept){
 if(!pending()||!decisionVisible()||(accept&&$('allow').disabled))return
 const request=room.approval,look=looks[request.index]
 request.status=accept?'accepted':'declined'
 if(accept)window.niangao.dress(look.color,look.pose)
 const answer=accept?'换好啦，左栏和资料页都用上了这张头像。':'好，那就保留现在的头像。想换时，随时可以重新选。'
 const t={q:accept?'换成「'+look.label+'」吧。':'先不更改。',parts:[answer],count:1,decision:request}
 room.turns.push(t)
 room.pinned=true
 renderTurns();showDecision();update(accept?'done':'idle');rowStatus();pin()
 if(moving())feed.lastElementChild.animate([{opacity:0,transform:'translateY(9px)'},{opacity:1,transform:'none'}],{duration:240,easing})
 entry.focus({preventScroll:true})
 announce(answer)
}
function reopenDecision(){
 if(room!==lookRoom||room.job)return
 pickLook(room.approval.index)
 feed.querySelector('.looks').scrollIntoView({block:'center',behavior:moving()?'smooth':'instant'})
}
function appendDecisionLink(node,t){
 if(!t.decision||room.approval!==t.decision)return
 node.insertAdjacentHTML('beforeend','<button id="requestAgain" class="follow" data-action="request-again">重新选择头像'+icon('replay')+'</button>')
}
function approvalFold(){
 const request=room.approval
 request.expanded=!request.expanded
 $('approvalSummary').setAttribute('aria-expanded',request.expanded)
}
const decisionVisibility=new MutationObserver(records=>{
 if(records.some(m=>m.target.getAttribute(m.attributeName)!==m.oldValue))resetDecision()
})
for(const el of [...all('dialog,#compose .popup'),$('sideMenu'),$('room')])
 decisionVisibility.observe(el,{attributes:true,attributeOldValue:true,attributeFilter:['open','hidden','inert','data-msg-menu']})
window.addEventListener('focus',resetDecision)
window.addEventListener('blur',resetDecision)
document.addEventListener('visibilitychange',resetDecision)
