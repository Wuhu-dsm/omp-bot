'use strict'
const el=id=>document.getElementById(id)
const narrow=matchMedia('(max-width: 840px)')
const nav=el('index'), input=el('query')
const items=collections.flatMap(({items,...meta})=>items.map(item=>({...meta,...item})))
const preferences=new URLSearchParams(location.search)
const systemMotion=matchMedia('(prefers-reduced-motion: reduce)')
let current,state
const pressed=button=>button.getAttribute('aria-pressed')==='true'
const press=(button,value)=>button.setAttribute('aria-pressed',String(value))
function sourceLink(a,href,label){
 a.href=href
 a.textContent=label
}
function showNav(open){
 const visible=!narrow.matches||open
 el('catalog').hidden=!visible
 el('dimmer').hidden=!(narrow.matches&&open)
 el('nav').setAttribute('aria-expanded',String(open))
 el('nav').setAttribute('aria-label',open?'收起导航':'展开导航')
 document.querySelector('main').inert=narrow.matches&&open
 if(narrow.matches&&open)input.focus()
}
function populate(){
 const term=input.value.toLowerCase().trim()
 const hits=items.filter(item=>[item.id,item.group,item.name,item.hint,item.parts,item.swift||'',...Object.keys(item.states)]
   .some(field=>field.toLowerCase().includes(term)))
 let group=''
 nav.replaceChildren()
 for(const item of hits){
  if(group!==item.group){
   group=item.group
   const heading=document.createElement('h2')
   heading.textContent=group
   nav.append(heading)
  }
  const row=document.createElement('a')
  row.href='#'+item.id
  row.textContent=item.name
  if(current===item)row.setAttribute('aria-current','page')
  nav.append(row)
 }
 el('noHits').hidden=hits.length!==0
 el('index').hidden=hits.length===0
}
function reveal(){
 nav.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'})
}
function choose(){
 current=items.find(i=>'#'+i.id===location.hash)||items[0]
 el('name').textContent=current.name
 el('group').textContent=current.group
 el('status').textContent=current.kind
 document.title=current.name+' · 年糕组件库'
 el('hint').textContent=current.hint
 el('parts').textContent=current.parts
 el('demo').hidden=el('demoTitle').hidden=!current.code
 el('demo').firstChild.textContent=current.code||''
 const src=current.source||'catalog/business.js'
 sourceLink(el('source'),current.workspaceTitle?src+'?item='+current.id:src,src)
 el('swift').hidden=!current.swift
 el('referenceOnly').hidden=!!current.swift
 if(current.swift)sourceLink(el('swift'),'../../../clients/swift/UI/'+current.swift,'clients/swift/UI/'+current.swift)
 else el('swift').removeAttribute('href')
 el('states').replaceChildren()
 for(const [name,value] of Object.entries(current.states)){
  const button=document.createElement('button')
  button.textContent=name
  button.dataset.state=value
  button.onclick=()=>{state=value;preview()}
  el('states').append(button)
 }
 state=Object.values(current.states)[0]
 populate()
 reveal()
 preview()
 document.querySelector('main').scrollTop=0
}
function preview(){
 const theme=pressed(el('theme'))?'light':'dark'
 document.documentElement.dataset.mode=theme
 const reduce=pressed(el('reduce'))||systemMotion.matches
 document.documentElement.classList.toggle('reduce',reduce)
 const example=current.source?.endsWith('.html')?current.source:'catalog/examples.html'
 const url=new URL(current.sample?example:'index.html?'+state,location.href)
 const params=url.searchParams
 if(current.sample){params.set('item',current.id);params.set('state',state)}
 params.set('accent','rose')
 params.set('mode',theme)
 if(reduce)params.set('reduce','1')
 for(const button of el('states').children)press(button,button.dataset.state===state)
 const full=new URL(url)
 if(current.workspaceTitle){
  full.pathname=new URL('index.html',location.href).pathname
  full.searchParams.delete('item')
  full.searchParams.set('scene',current.id)
 }
 el('full').href=full.href
 el('live').title=current.name+'交互预览'
 el('live').src=url.href
}
el('nav').onclick=()=>showNav(true)
el('dimmer').onclick=()=>showNav(false)
el('catalog').onclick=e=>{
 if(e.target.closest('a')){
  showNav(false)
  input.value=''
  populate()
  requestAnimationFrame(()=>el('name').focus({preventScroll:true}))
 }
}
el('clear').onclick=()=>{input.value='';populate();input.focus()}
input.oninput=populate
el('catalog').onkeydown=e=>{
 if(e.isComposing)return
 if(e.key==='Enter'&&e.target===input){nav.querySelector('a')?.click();return}
 if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return
 e.preventDefault()
 const choices=[input,...nav.querySelectorAll('a')]
 const adjacent=choices.indexOf(e.target)+(e.key==='ArrowDown'?1:-1)
 choices[(choices.length+adjacent)%choices.length].focus()
}
document.addEventListener('keydown',e=>{
 if(e.isComposing)return
 if(e.key==='Escape'){
  if(input.value)el('clear').click()
  else if(!el('dimmer').hidden){showNav(false);el('nav').focus()}
  else input.blur()
 }
 if((e.key==='/'&&e.target!==input)||((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k')){
  e.preventDefault();showNav(narrow.matches);input.focus();input.select()
 }
})
el('reset').onclick=preview
el('width').onclick=e=>{
 const button=e.currentTarget
 press(button,!pressed(button))
 el('stage').classList.toggle('phone',pressed(button))
}
for(const key of ['reduce','theme']){
 const button=el(key)
 button.onclick=()=>{press(button,!pressed(button));preview()}
}
press(el('theme'),preferences.get('mode')==='light')
function motion(){
 el('reduce').disabled=systemMotion.matches
 press(el('reduce'),systemMotion.matches||preferences.get('reduce')==='1')
}
systemMotion.addEventListener('change',()=>{motion();preview()})
window.addEventListener('hashchange',choose)
narrow.addEventListener('change',()=>showNav(false))
motion()
showNav(false)
choose()
