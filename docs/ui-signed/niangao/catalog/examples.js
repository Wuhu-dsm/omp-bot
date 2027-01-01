'use strict'
const $=id=>document.getElementById(id)
const params=new URLSearchParams(location.search),root=document.documentElement
const item=params.get('item')||'colors'
const collection=collections.find(c=>c.items.some(i=>i.id===item))
const spec=collection?.items.find(i=>i.id===item)
const state=params.get('state')||Object.values(spec?.states||{})[0]
root.dataset.mode=params.get('mode')==='light'?'light':'dark'
root.classList.toggle('reduce',params.get('reduce')==='1'||matchMedia('(prefers-reduced-motion: reduce)').matches)
document.title=(spec?.name||'组件示例')+' · 年糕'
const content=$('content')
function message(text){$('message').textContent=text}
function section(markup){
 content.innerHTML=markup
 content.className='sheetbox'
}
function disable(group,value){
 for(const button of group.querySelectorAll('button'))button.disabled=value
}
function select(group,button){
 for(const b of group.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===button))
}
function segments(id,labels,initial,change){
 const group=$(id)
 group.classList.add('seg')
 group.setAttribute('role','group')
 for(const value of labels){
  const button=document.createElement('button')
  button.textContent=value
  button.setAttribute('aria-pressed',String(initial===value))
  button.onclick=()=>{select(group,button);change(value)}
  group.append(button)
 }
 buildSegment(group)
 group.onkeydown=e=>{
  if(!['ArrowRight','ArrowLeft'].includes(e.key))return
  const buttons=Array.from(group.querySelectorAll('button'))
  const index=buttons.indexOf(e.target)+(e.key==='ArrowRight'?1:-1)
  const next=buttons[(index+buttons.length)%buttons.length]
  next.focus()
  next.click()
  e.preventDefault()
 }
}
const atoms={
 colors(){
  const colorTokens=[
   ['stock','画布','bg'],['panel','面板','panel'],['agentBubble','年糕气泡','surface'],
   ['userBubble','用户气泡与发送','accent'],['composer','输入托盘','tray'],['primary','确认按钮','primary'],
   ['ink','主文字','ink'],['secondary','次文字','sub'],['muted','说明文字','muted'],
   ['tile','设置分组','tile'],['statusBlue','状态提示','status-blue'],['focus','焦点环','focus']
  ]
  const radii=[
   ['control','控件','surface',12],['tile','设置分组','tile',16],['menu','弹出菜单','popup',20],
   ['userBubble','消息气泡','accent',22],['dialog','弹窗','dialog',24],['composer','输入托盘','tray',32]
  ]
  const surface=state==='surface'
  content.className='palette'
  content.innerHTML='<div id="tokens"></div><div class="sampleLine"><strong id="role"></strong><code id="token"></code></div><div id="both"></div>'
  // Read both values from the same B stylesheets before painting the swatches.
  const entries=surface?radii:colorTokens
  const mode=root.dataset.mode
  function palette(theme){
   root.dataset.mode=theme
   const css=getComputedStyle(root)
   return Object.fromEntries(entries.map(([, ,key])=>{
    const raw=css.getPropertyValue('--'+key).trim()
    return [key,raw.length===4?'#'+Array.from(raw.slice(1),c=>c+c).join(''):raw]
   }))
  }
  const colors={dark:palette('dark'),light:palette('light')}
  root.dataset.mode=mode
  for(const [name,label,key,radius] of entries){
   const button=document.createElement('button')
   const color=colors[mode][key]
   button.dataset.role=name
   const value=surface?radius+' pt':color
   button.innerHTML='<i></i><strong>'+label+'</strong><code>'+value+'</code>'
   button.firstChild.style.background=color
   if(surface)button.firstChild.style.borderRadius=radius+'px'
   button.onclick=()=>{
    select($('tokens'),button)
    $('role').textContent=label+' · '+value
    $('both').textContent='深色 '+colors.dark[key]+'   ·   浅色 '+colors.light[key]
    $('token').textContent=surface?'DesktopSurfaceRole.'+name+'.radius':'p.'+name+'   /   var(--'+key+')'
   }
   $('tokens').append(button)
  }
  $('tokens').firstElementChild.click()
 },
 type(){
  root.dataset.type=state
  const roles=[
   ['panelTitle','面板标题',20,26,500],['title','标题',16,22,500],['readingBody','阅读正文',16,22],
   ['input','输入',15,24],['body','正文',14,20],['label','标签',13,18],['code','代码',14,21]
  ]
  content.innerHTML='<input class="field" id="sentence" aria-label="排版样句" placeholder="输入排版样句" value="沿着白堤慢慢走，West Lake 16:30"><div id="lines"></div>'
  for(const [key,label,size,line,weight=400] of roles){
   const row=document.createElement('div')
   row.innerHTML='<span>'+label+'<code>'+size+' / '+line+'</code></span><p></p>'
   row.lastChild.style.font=weight+' '+size+'px/'+line+'px var(--'+(key==='code'?'code':'text')+')'
   row.title='DesktopTextRole.'+key
   $('lines').append(row)
  }
  $('sentence').oninput=()=>{
   for(const p of document.querySelectorAll('#lines p'))p.textContent=$('sentence').value||'一行可以被编辑的文字'
  }
  $('sentence').oninput()
 },
 button(){
  section('<div class="sampleLine"><h2>保存这份散步清单？</h2><button id="close" class="circle" aria-label="关闭">×</button></div>'+
   '<p>内容只保留在当前示例中。</p><div class="actions"><button class="actionButton primary" id="ok">保存清单</button><button class="actionButton" id="cancel">取消</button></div>')
  function finish(text){
   message(text)
   $('ok').disabled=state==='disabled'
   $('ok').textContent='保存清单'
  }
  $('ok').onclick=()=>{
   $('ok').disabled=true
   $('ok').textContent='正在保存…'
   message('确认中')
   clearTimeout(timer)
   timer=setTimeout(()=>finish('示例已保存'),950)
  }
  $('cancel').onclick=()=>{clearTimeout(timer);finish('已取消')}
  $('close').onclick=()=>{
   clearTimeout(timer)
   content.innerHTML='<button class="actionButton" id="again">重新打开</button>'
   $('again').onclick=atoms.button
   $('again').focus()
   message('已关闭')
  }
  let timer
  message('')
  if(state==='disabled'){
   $('ok').disabled=true
   message('主操作暂不可用，仍可取消或关闭。')
  }else if(state==='waiting'){
   $('ok').disabled=true
   $('ok').textContent='正在保存…'
   message('保持确认中，点击取消可返回。')
  }
 },
 selection(){
  section('<label class="option"><span>活动提醒</span><input id="remind" type="checkbox" role="switch" checked></label>'+
   '<div class="option"><span>提醒范围</span><div id="scope" aria-label="提醒范围"></div></div>')
  let choice='仅重要'
  const update=()=>{
   disable($('scope'),!$('remind').checked||$('remind').disabled)
   message($('remind').checked?'提醒范围 · '+choice:'已关闭提醒')
  }
  segments('scope',['全部','仅重要','提到我时'],choice,value=>{choice=value;update()})
  $('remind').disabled=state==='disabled'
  $('remind').onchange=update
  update()
 },
 icons(){
  const groups={
   rail:['i-chat','i-search','i-activity','i-bulb','i-paw','i-compose','i-gear','i-columns','i-session','i-bubble','i-book','i-more'],
   action:['composer-plus','composer-arrow','composer-stop','i-mic','i-model','i-copy','i-msg-face','i-msg-more','i-msg-reply','i-msg-select','i-pin','i-replay','i-text-edit','i-close'],
   status:['i-pr-alert','i-pr-bolt','i-pr-chat','i-pr-done','i-pr-list','i-pr-pen','i-pr-run','i-pr-shield','i-pr-skip','i-lock','i-check','i-shield'],
   interface:['i-desktop','i-system','i-sun','i-moon','i-pref-keyboard','i-clock','i-gauge','i-info-round','i-field-search','i-down','i-right','i-equal'],
   file:['i-folder','i-file','i-sheet','i-code','i-branch','i-chip','i-play','i-wave','i-reply','i-latest','i-pencil','i-tick']
  }
  content.innerHTML='<div id="symbols"></div><div class="sampleLine"><a id="asset" target="_blank" rel="noopener"></a><button id="show" class="circle" aria-pressed="true" aria-label="切换图标选中状态"></button></div>'
  for(const key of groups[state]||groups.rail){
   const button=document.createElement('button')
   const path='assets/desktop/niangao/'+key+'.svg'
   button.innerHTML='<img src="../../../../'+path+'" alt=""><code>'+key+'</code>'
   button.onclick=()=>{
    select($('symbols'),button)
    $('asset').href='../../../../'+path
    $('asset').textContent=path
    $('show').replaceChildren(button.firstChild.cloneNode())
   }
   $('symbols').append(button)
  }
  $('show').onclick=()=>{const b=$('show');b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'))}
  $('symbols').firstElementChild.click()
 }
}
if(Object.hasOwn(atoms,item))atoms[item]()
