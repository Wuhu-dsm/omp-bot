const ideaSamples=[
 {title:'傍晚的三行诗',creative:true,q:'把沿着湖边散步的傍晚，写成一首三行小诗。',
  parts:['我把脚步放慢了半拍<br>让一只白鹭先走<br>让落日多坐一会儿'],
  follow:'换成雨天',extra:['一滴雨落进湖里<br>我撑开伞<br>湖面撑开了一千把']},
 {title:'一周照片小片',creative:true,q:'用手机里这周拍的照片，怎么剪一支三十秒的短片？',
  parts:['<h2>按光线剪一周</h2><p>先挑九张照片。三张清晨，三张白天，三张入夜。同一时间拍的照片，按景别从远到近放。</p>','每张留三秒。最后三秒停在你最想记住的一个细节，写下拍摄日期。'],
  follow:'想个片名',extra:['《七天的光》<br>《早上好，晚安》<br>《这一周，天气很好》']},
 {title:'给明年的一封信',creative:true,q:'给明年今天的自己写封信，帮我想个自然的开头。',
  parts:['今天坐下来写信时，有件很小的事让我很高兴。我先把它写在这里，看看一年之后，你还记不记得。'],
  follow:'怎样收尾？',extra:['等你读到这句，抬头看看窗外吧。今天的我也正在看。']},
 {title:'Swift 安全取值',q:'Swift 里怎样安全地取出站点数组的第一个元素？',
  parts:['先用 first 取第一个站点。数组为空时会得到 nil，适合用 if let 判断。',snippet('<span>if let</span> start = stops.first {\n    print(start)\n}')],
  follow:'为空时显示提示',extra:[snippet('print(stops.first ?? <b>"还没有添加站点"</b>)')]},
 {title:'提交前自查',q:'我改了一个会话窗口，提交前有哪些容易漏掉的交互？',
  parts:['先输入半句，切到另一个会话再回来。检查草稿、光标和滚动位置。','试试只用键盘打开并关闭设置。再缩小窗口，检查按钮能否点到、最后一行有没有被挡住。'],
  follow:'还可以试什么？',extra:['在动画中途点两次收起和展开。然后打开减少动态效果，确认焦点还留在原控件上。']},
 {title:'雨天备选路线',q:'如果散步到一半下雨，怎么临时调整计划？',
  parts:['先在安全、有遮挡的地方停一下。看一眼雨势和回程方向，把最想去的地方留到下次。','附近有书店的话，进去挑一本跟这座城市有关的书。也可以找个靠窗的位置，和朋友慢慢聊几句。'],
  follow:'写一句改约的消息',extra:['外面在下雨，我们把散步留到下个晴天吧。今天要不要找家书店坐坐？']}
]
const presentIdeas=(()=>{
 const page=$('ideas'),scroller=$('ideaScroll'),list=$('ideaList')
 const menu=$('ideaMenu'),pin=$('ideaPin'),hide=$('ideaHide'),undo=$('ideaUndo')
 const groups=[
  ['',[
   ['🪄','给西湖边的傍晚留一个小时，走一条不赶时间的路线','从断桥出发，在沿途安排几个能坐下来吹风的地方。',samples[0]],
   ['📸','从一整相册的风景里，挑出最有故事的三张照片','看一看天色、人物和身边的小细节，给每张照片起个名字。',samples[3]],
   ['✉️','写一条周末邀请，发给很久没见的朋友','约好时间和碰面地点，语气轻松一点，像平时说话一样。',samples[4]],
   ['🎬','把这周拍下来的日常剪成一支三十秒的短片','从第一束晨光剪到最后一盏灯，试试用九张照片讲完这一周。',ideaSamples[1]]
  ]],
  ['阅读与创作',[
   ['📚','读完一本书，留下一段真正用得上的笔记','合上书回想一个细节，再把它和自己的经历连起来。',samples[2]],
   ['🖋️','用三行诗，记住湖边落日的最后几分钟','把白鹭、晚风和散步时的心情写进去。',ideaSamples[0]],
   ['📮','给明年今天的自己写一封信','从今天一件让你高兴的小事开始，写下想留给未来的话。',ideaSamples[2]]
  ]],
  ['写点代码',[
   ['💻','用 Swift 写一份能按顺序打印的散步清单','用数组装下三个站点，再用一个循环逐站打印。',samples[1]],
   ['🧩','只取路线里的第一站，遇到空数组也能处理','用几行 Swift 试试可选值，再加上一句空列表提示。',ideaSamples[3]],
   ['🧪','给会话窗口做一轮提交前的交互检查','从半句草稿、键盘焦点到窄窗里的最后一行，找出容易遗漏的细节。',ideaSamples[4]]
  ]],
  ['出门之前',[
   ['🎒','把随身包收拾得轻一点','只带短途散步需要的东西，出门前再看一次天气。',samples[5]],
   ['☔️','给周末的散步计划准备一个雨天版本','找个能躲雨的地方，换成一次书店之约。',ideaSamples[5]]
  ]]
 ]
 const pinned=new Set(),hidden=new Set()
 let target
 function closeMenu(restore=false){
  if(!target)return
  const button=target.button
  menu.hidden=true;target=null
  button.setAttribute('aria-expanded','false')
  if(restore)button.focus({preventScroll:true})
 }
 function toggleMenu(button,idea){
  const current=target?.button===button
  closeMenu()
  if(current)return
  target={idea,button}
  button.setAttribute('aria-expanded','true')
  pin.querySelector('span').textContent=pinned.has(idea)?'取消置顶':'置顶'
  menu.hidden=false
  const box=button.getBoundingClientRect()
  const above=box.bottom+menu.offsetHeight+12>innerHeight
  menu.classList.toggle('above',above)
  menu.style.left=Math.max(8,box.right-menu.offsetWidth)+'px'
  menu.style.top=Math.max(8,above?box.top-menu.offsetHeight-6:box.bottom+6)+'px'
  pin.focus({preventScroll:true})
 }
 function makeRow(idea){
  const [art,title,detail,sample]=idea
  const row=document.createElement('div')
  row.className='idea-row'
  row.innerHTML='<button class="idea-use"><span class="idea-art" aria-hidden="true"></span><span class="idea-summary"><strong></strong><small></small></span></button><button class="idea-more" aria-haspopup="menu" aria-controls="ideaMenu" aria-expanded="false"><svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="13" cy="8" r="1.2"/></svg></button>'
  row.querySelector('.idea-art').textContent=art
  row.querySelector('strong').textContent=title
  row.querySelector('small').textContent=detail
  const more=row.lastElementChild
  more.setAttribute('aria-label',sample.title+'，更多操作')
  more.onclick=()=>toggleMenu(more,idea)
  row.firstElementChild.onclick=()=>openIdea(sample.q)
  return row
 }
 const rows=new Map(groups.flatMap(([,ideas])=>ideas.map(idea=>[idea,makeRow(idea)])))
 function refresh(focus){
  const sections=[]
  for(const [name,items] of [['置顶',[...pinned].reverse()],...groups]){
   const active=items.filter(i=>!hidden.has(i)&&(name==='置顶'||!pinned.has(i)))
   if(!active.length)continue
   const section=document.createElement('section')
   if(name){
    const title=document.createElement('h2')
    title.textContent=name
    section.append(title)
   }
   section.append(...active.map(i=>rows.get(i)))
   sections.push(section)
  }
  list.replaceChildren(...sections)
  $('ideaEmpty').hidden=sections.length>0
  undo.hidden=!hidden.size
  undo.querySelector('span').textContent=hidden.size?'已隐藏 '+hidden.size+' 个点子':''
  if(focus){
   focus.focus({preventScroll:true})
   focus.scrollIntoView({block:'nearest'})
  }
 }
 pin.onclick=()=>{
  const {idea,button}=target
  const unset=pinned.has(idea)
  closeMenu()
  if(unset)pinned.delete(idea)
  else pinned.add(idea)
  refresh(button)
  if(!unset)scroller.scrollTop=0
  const row=rows.get(idea)
  if(moving())row.animate([{background:'var(--active)'},{background:'transparent'}],{duration:450,easing})
  announce(unset?'已取消置顶':'已置顶')
 }
 hide.onclick=()=>{
  const row=target.button.parentNode
  const visible=all('.idea-row',list),index=visible.indexOf(row)
  const next=visible[index+1]||visible[index-1]
  hidden.add(target.idea)
  closeMenu()
  refresh(next?.lastElementChild||$('ideaRestore'))
 }
 $('ideaRestore').onclick=()=>{
  const first=rows.get(hidden.values().next().value)
  hidden.clear()
  refresh(first.firstElementChild)
  announce('已恢复所有点子')
 }
 $('ideaBack').onclick=()=>$('chatKey').click()
 menu.addEventListener('keydown',event=>{
  const key=event.key
  if(key==='Tab'){closeMenu(true);return}
  if(!['Escape','ArrowDown','ArrowUp','Home','End'].includes(key))return
  event.stopPropagation();event.preventDefault()
  if(key==='Escape')closeMenu(true)
  else if(key==='Home')pin.focus()
  else if(key==='End')hide.focus()
  else (event.target===pin?hide:pin).focus()
 })
 document.addEventListener('pointerdown',event=>{
  if(target&&!menu.contains(event.target)&&!target.button.contains(event.target))closeMenu()
 })
 document.addEventListener('focusin',event=>{
  if(target&&!menu.contains(event.target)&&target.button!==event.target)closeMenu()
 })
 let lastFold=0
 scroller.addEventListener('scroll',()=>{
  closeMenu(true)
  const fold=Math.min(1,Math.max(0,scroller.scrollTop/64))
  if(lastFold!==fold)scroller.style.setProperty('--fold',fold)
  lastFold=fold
 })
 window.addEventListener('resize',()=>closeMenu(true))
 refresh()
 return open=>{
  closeMenu()
  page.hidden=!open
  if(open)scroller.focus({preventScroll:true})
 }
})()
