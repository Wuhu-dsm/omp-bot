const messageActions=(()=>{
 const quote=document.createElement('div')
 quote.id='quote'
 quote.hidden=true
 quote.innerHTML=icon('msg-reply')+'<div><strong>回复年糕</strong><p></p></div><button class="circle" data-msg="cancel" aria-label="取消引用">'+icon('close')+'</button>'
 $('tray').before(quote)

 let current
 const choices=menu=>all('button',menu).filter(b=>b.offsetWidth)
 function dismiss(focus=false){
  if(!current)return
  const {menu,anchor}=current
  current=null
  $('room').removeAttribute('data-msg-menu')
  anchor.setAttribute('aria-expanded','false')
  if(menu.matches(':popover-open'))menu.hidePopover()
  if(focus)anchor.focus({preventScroll:true})
 }
 function display(anchor,menu){
  if(current?.anchor===anchor){dismiss(true);return}
  dismiss()
  current={menu,anchor}
  $('room').setAttribute('data-msg-menu','')
  anchor.setAttribute('aria-expanded','true')
  menu.showPopover()
  const r=anchor.getBoundingClientRect()
  const left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,r.left+(r.width-menu.offsetWidth)/2))
  const gap=menu.classList.contains('msg-picker')?4:6
  const above=r.top-menu.offsetHeight-gap
  const top=above>=8?above:Math.min(innerHeight-menu.offsetHeight-8,r.bottom+gap)
  menu.style.left=left+'px'
  menu.style.top=top+'px'
  menu.style.transformOrigin=r.left+r.width/2-left+'px '+(above>=8?'100%':'0')
  const item=menu.querySelector('[aria-checked="true"]')||choices(menu)[0]
  menu.style.setProperty('--msg-offset',above>=8?'8px':'-8px')
  item.focus({preventScroll:true})
 }
 document.addEventListener('pointerdown',e=>{
  if(current&&!current.anchor.contains(e.target)&&!current.menu.contains(e.target))dismiss()
 },true)
 document.addEventListener('keydown',e=>{
  if(!current||e.isComposing)return
  if(e.key==='Enter'&&e.ctrlKey){e.preventDefault();e.stopPropagation();return}
  if(e.key==='Tab'){dismiss(true);return}
  if(e.key==='Escape'){
   e.preventDefault();e.stopPropagation()
   dismiss(true)
  }
  if(e.key.startsWith('Arrow')||e.key==='Home'||e.key==='End'){
   e.preventDefault();e.stopPropagation()
   const buttons=choices(current.menu),index=buttons.indexOf(document.activeElement)
   const step=e.key==='ArrowRight'||e.key==='ArrowDown'?1:-1
   const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+step+buttons.length)%buttons.length
   buttons[next].focus({preventScroll:true})
  }
 },true)
 document.addEventListener('focusin',e=>{
  if(current&&!current.menu.contains(e.target)&&current.anchor!==e.target)dismiss()
 })
 reader.addEventListener('scroll',()=>dismiss())
 window.addEventListener('resize',()=>dismiss())
 new ResizeObserver(([{contentRect:{width}}])=>{
  if(width>0&&(width<660||width>=676))reader.toggleAttribute('data-msg-compact',width<660)
  dismiss()
 }).observe(reader)

 function restore(){
  dismiss()
  quote.hidden=!room.quoteDraft
  quote.querySelector('p').textContent=room.quoteDraft?.text||''
 }
 function take(){
  const value=room.quoteDraft
  room.quoteDraft=null
  restore()
  return value
 }
 quote.querySelector('button').onclick=()=>{take();entry.focus({preventScroll:true});pin()}

 function sent(row,t){
  if(!t.quote)return
  const ask=row.querySelector('.ask')
  ask.classList.add('msg-answer')
  ask.innerHTML='<button class="msg-sent"><span>'+icon('msg-reply')+'你回复了年糕</span><small><span></span></small></button><span></span>'
  ask.lastElementChild.textContent=t.q
  const ref=ask.querySelector('button')
  ref.querySelector('small span').textContent=t.quote.text
  if(room.turns[t.quote.index].stopped){
   ref.setAttribute('aria-expanded','false')
   ref.title='展开原回复'
   ref.onclick=()=>{
    const expand=ref.getAttribute('aria-expanded')!=='true'
    ref.setAttribute('aria-expanded',expand)
    ref.title=expand?'收起原回复':'展开原回复'
   }
   return
  }
  ref.title='查看原回复'
  ref.onclick=()=>{
   const target=feed.children[t.quote.index].querySelector('.bubble')
   const top=reader.scrollTop+target.getBoundingClientRect().top-reader.getBoundingClientRect().top
   reader.scrollTo({top:Math.max(0,top-reader.clientHeight*.24),behavior:moving()?'smooth':'instant'})
   target.classList.add('located')
   setTimeout(()=>target.classList.remove('located'),2000)
  }
 }
 function mount(row,t){
  const out=row.querySelector('.output'),bar=out.querySelector('.toolrow')
  const tools=document.createElement('div')
  tools.className='msg-tools'
  tools.setAttribute('role','group')
  tools.setAttribute('aria-label','回复操作')
  const trigger=(kind,title,shape)=>'<button class="circle" data-msg="'+kind+'" aria-label="'+title+'">'+icon('msg-'+shape)+'</button>'
  tools.innerHTML=trigger('react','添加表情','face')+trigger('quote','回复','reply')+trigger('more','更多','more')
  const [react,reply,more]=tools.children
  bar.prepend(tools)
  function popup(button,name,content){
   const menu=document.createElement('div')
   menu.className='msg-pop '+name
   menu.setAttribute('role','menu')
   menu.setAttribute('aria-label',button.getAttribute('aria-label'))
   menu.popover='manual'
   menu.innerHTML=content
   bar.append(menu)
   button.setAttribute('aria-haspopup','menu')
   button.setAttribute('aria-expanded','false')
   button.onclick=()=>display(button,menu)
   return menu
  }
  const picker=popup(react,'msg-picker',['👍','❤️','😂','😮','😢','🙏'].map(x=>'<button role="menuitemcheckbox" tabindex="-1">'+x+'</button>').join(''))
  const mini='<button role="menuitem" class="mini" tabindex="-1" data-msg="pick">'+icon('msg-face')+'添加表情</button><button role="menuitem" class="mini" tabindex="-1" data-msg="respond">'+icon('msg-reply')+'回复</button>'
  const menu=popup(more,'msg-menu',mini+'<button role="menuitem" tabindex="-1" data-action="copy">'+icon('copy')+'复制回复</button><button role="menuitem" tabindex="-1" data-msg="select">'+icon('msg-select')+'选择文字</button>')
  const badge=document.createElement('button')
  badge.className='msg-badge'
  all('.bubble',out).at(-1).append(badge)
  function paint(){
   badge.hidden=!t.reaction
   badge.dataset.emoji=t.reaction||''
   badge.setAttribute('aria-label','移除表情'+badge.dataset.emoji)
   for(const option of picker.children)option.setAttribute('aria-checked',option.textContent===t.reaction)
  }
  function change(value){
   dismiss(true)
   t.reaction=t.reaction===value?null:value
   paint()
   if(moving()&&t.reaction)badge.animate([{transform:'translateY(6px)',opacity:.1},{transform:'none',opacity:1}],{duration:100,easing})
   announce(t.reaction?'已添加表情'+t.reaction:'已移除表情')
   pin()
  }
  paint()
  for(const option of picker.children)option.onclick=()=>change(option.textContent)
  badge.onclick=()=>{change(null);(react.offsetWidth?react:more).focus({preventScroll:true})}
  menu.onclick=e=>{
   const action=e.target.closest('button')
   if(!action)return
   dismiss(true)
   if(action.dataset.msg==='pick')display(more,picker)
   if(action.dataset.msg==='respond')reply.click()
   if(action.dataset.msg==='select'){
    const bubbles=all('.bubble',out),range=document.createRange()
    range.setStartBefore(bubbles[0]);range.setEndAfter(bubbles.at(-1))
    getSelection().removeAllRanges();getSelection().addRange(range)
   }
  }
  reply.onclick=()=>{
   const text=all('.bubble',out).map(b=>b.querySelector('pre')?.textContent||b.innerText).join(' ').trim().replace(/\s+/g,' ')
   room.quoteDraft={index:room.turns.indexOf(t),text:text||'年糕的回复'}
   restore()
   entry.focus({preventScroll:true})
   announce('正在回复年糕')
   pin()
  }
 }
 return {mount,restore,sent,take}
})()
