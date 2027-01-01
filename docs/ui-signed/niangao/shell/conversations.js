// Reuse the catalog's local examples. Only presentation preferences and controls cross the frame.
const conversations=collections.flatMap(group=>group.items).filter(item=>item.workspaceTitle).map(item=>{
 const thread=newThread(item.workspaceTitle)
 const states=Object.values(item.states)
 const state=options.get('scene')===item.id?options.get('state'):null
 thread.demo={item,state:states.includes(state)?state:states[0]}
 return thread
})
chats.unshift(...conversations)
room=conversations.find(c=>c.demo.item.id===(location.search?options.get('scene'):'activity'))||room

const picker=$('sceneState')
function conversationCommand(action){
 const demo=room.demo
 if(!demo?.frame)return
 demo.frame.contentWindow.postMessage({type:'example',action,state:picker.value,mode:root.dataset.mode,
  accent:root.dataset.accent,font:root.dataset.type,reduce:root.classList.contains('reduce')},'*')
}
function playbackButton(){
 const demo=room.demo
 const button=$('replay')
 const name=!demo?'重播':demo.item.id==='tags'?'重置':demo.playing?'暂停':demo.paused?'继续':'回放'
 const shape=!demo||demo.item.id==='tags'?'replay':demo.playing?'pause':'play'
 label(button,demo?name+'示例':'重播最后一轮')
 if(button.querySelector('span').textContent===name)return
 button.querySelector('svg').outerHTML=icon(shape)
 button.querySelector('span').textContent=name
}
function selectScene(demo){
 const stopped=picker.querySelector('option[disabled]')
 if(demo.stopped&&!stopped){
  const option=new Option('已停止','')
  option.disabled=true
  picker.add(option)
 }else if(!demo.stopped)stopped?.remove()
 picker.value=demo.stopped?'':demo.state
}
function showConversation(){
 const demo=room.demo
 $('column').hidden=!!demo
 $('scenePicker').hidden=!demo
 for(const c of conversations){
  const frame=c.demo.frame
  if(!frame||frame.hidden||demo===c.demo)continue
  frame.hidden=true
  frame.contentWindow.postMessage({type:'example',action:'leave'},'*')
 }
 playbackButton()
 if(!demo)return
 const {item,state}=demo
 picker.replaceChildren(...Object.entries(item.states).map(([name,value])=>new Option(name,value)))
 selectScene(demo)
 if(!demo.frame){
  const frame=document.createElement('iframe')
  frame.className='conversation-frame'
  frame.dataset.item=item.id
  frame.src=item.source+'?'+new URLSearchParams({item:item.id,state,surface:'workspace',
   mode:root.dataset.mode,reduce:root.classList.contains('reduce')?'1':'0'})
  frame.onload=()=>{if(room.demo===demo)conversationCommand('show')}
  demo.frame=frame
  $('room').append(frame)
 }else{
  demo.frame.hidden=false
  conversationCommand('show')
 }
 demo.frame.title=room.title
}
picker.onchange=()=>conversationCommand('state')
document.querySelector('.skip').addEventListener('click',event=>{
 if(!room.demo)return
 event.preventDefault()
 conversationCommand('focus')
})
window.addEventListener('message',event=>{
 if(event.data?.type!=='playback')return
 const demo=conversations.find(c=>c.demo.frame?.contentWindow===event.source)?.demo
 if(!demo||!Object.values(demo.item.states).includes(event.data.state))return
 demo.state=event.data.state
 demo.playing=event.data.playing
 demo.paused=event.data.paused
 demo.stopped=event.data.stopped
 if(room.demo===demo){selectScene(demo);playbackButton()}
})
new MutationObserver(()=>conversationCommand('appearance')).observe(root,{
 attributes:true,attributeFilter:['data-mode','data-type','data-accent','class']
})
