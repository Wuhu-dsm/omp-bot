;(()=>{
 const dialog=$('settings')
 const tabs=dialog.querySelector('.pref-tabs')
 const choices=all('[role=tab]',tabs)
 const cursor=tabs.querySelector('.pref-cursor')
 const narrow=matchMedia('(max-width:594px)')
 const selected=()=>tabs.querySelector('[aria-selected=true]')
 function track(){
  const tab=selected()
  tabs.setAttribute('aria-orientation',narrow.matches?'horizontal':'vertical')
  if(!tab.offsetWidth)return
  cursor.style.width=tab.offsetWidth+'px'
  cursor.style.transform='translate('+tab.offsetLeft+'px,'+tab.offsetTop+'px)'
  if(!tabs.classList.contains('tracking')){
   cursor.getBoundingClientRect()
   tabs.classList.add('tracking')
  }
 }
 function select(tab){
  const previous=selected()
  if(tab!==previous){
   previous.tabIndex=-1
   previous.setAttribute('aria-selected','false')
   $(previous.getAttribute('aria-controls')).hidden=true
   tab.tabIndex=0
   tab.setAttribute('aria-selected','true')
   const page=$(tab.getAttribute('aria-controls'))
   page.hidden=false
   page.scrollTop=0
   $('pref-title').textContent=tab.textContent
   if(moving())page.animate([{opacity:0,transform:'translateY(5px)'},{opacity:1,transform:'none'}],{duration:165,easing})
  }
  tab.focus({preventScroll:true})
  tab.scrollIntoView({block:'nearest',inline:'nearest'})
  track()
 }
 new ResizeObserver(track).observe(tabs)
 new MutationObserver(()=>{
  if(!dialog.open){
   tabs.classList.remove('tracking')
   return
  }
  const suit=$('ng-suits').querySelector('[aria-pressed=true]')
  const still=new Image()
  still.alt=''
  still.src=window.niangao.portrait()
  for(const portrait of all('.pref-portrait',dialog))portrait.replaceChildren(still.cloneNode())
  for(const title of all('.pref-coat',dialog))title.textContent='布偶猫睡衣 · '+suit.textContent
  $('pref-count').textContent=chats.length+' 个'
  $('pref-drafts').textContent=[...chats,blank].filter(c=>c.draft.trim()).length+' 条'
  select(choices[0])
 }).observe(dialog,{attributes:true,attributeFilter:['open']})
 tabs.addEventListener('keydown',e=>{
  const i=choices.indexOf(e.target)
  if(i<0)return
  let next
  switch(e.key){
   case 'ArrowRight':case 'ArrowDown':next=(i+1)%choices.length;break
   case 'ArrowLeft':case 'ArrowUp':next=(i+choices.length-1)%choices.length;break
   case 'Home':next=0;break
   case 'End':next=choices.length-1;break
   default:return
  }
  e.preventDefault()
  select(choices[next])
 })
 function press(button){
  for(const choice of all('button',button.parentElement))choice.setAttribute('aria-pressed',choice===button)
 }
 function accent(button){
  root.dataset.accent=button.dataset.prefAccent
  press(button)
 }
 accent(all('[data-pref-accent]',dialog).find(b=>b.dataset.prefAccent===root.dataset.accent)||dialog.querySelector('[data-pref-accent=blue]'))
 dialog.addEventListener('click',e=>{
  const button=e.target.closest('button')
  if(!button)return
  if(button.getAttribute('role')==='tab')select(button)
  if(button.dataset.prefGoto)select($(button.dataset.prefGoto))
  if(button.dataset.prefAccent)accent(button)
  if(button.dataset.prefSize){
   shell.dataset.reading=button.dataset.prefSize
   press(button)
   pin()
  }
  if(button.id==='pref-choose'){
   dialog.close()
   showGallery()
  }
 })
 $('pref-spaced').addEventListener('change',e=>{shell.classList.toggle('pref-spaced',e.target.checked);pin()})
 $('pref-wrap').addEventListener('change',e=>{shell.classList.toggle('pref-wrap',e.target.checked);pin()})
})()
