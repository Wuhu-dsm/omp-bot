// Entirely local examples. No credentials, application state or SDK objects.
'use strict'
const business={
 completion(){
  const phrases=[
   ['整理行程','把西湖散步的路线整理成清单。'],
   ['整理摘录','将阅读笔记整理成三段摘要。'],
   ['起草邀请','为这次散步写一封简短邀请。']
  ]
  content.innerHTML='<div id="candidates" role="listbox" aria-label="短语候选"></div>'+
   '<input id="edit" class="field" placeholder="输入短语…" aria-label="短语" role="combobox" aria-expanded="true" aria-controls="candidates" aria-autocomplete="list">'
  const field=$('edit'),list=$('candidates')
  let selected=0
  function dismiss(){
   list.hidden=true
   field.setAttribute('aria-expanded','false')
   field.removeAttribute('aria-activedescendant')
  }
  function highlight(index){
   selected=index
   Array.from(list.children).forEach((b,i)=>b.setAttribute('aria-selected',String(i===index)))
   field.setAttribute('aria-activedescendant','phrase-'+index)
   list.children[index].scrollIntoView({block:'nearest'})
  }
  function update(){
   list.replaceChildren()
   const found=phrases.filter(([name,text])=>(name+text).includes(field.value.trim()))
   list.hidden=false
   field.setAttribute('aria-expanded','true')
   found.forEach(([name,text],index)=>{
    const button=document.createElement('button')
    button.tabIndex=-1
    button.setAttribute('role','option')
    button.id='phrase-'+index
    button.innerHTML='<strong>'+name+'</strong><small>'+text+'</small><span>短语</span>'
    button.onpointerdown=e=>e.preventDefault()
    button.onclick=()=>{field.value=text;field.focus();dismiss();message('已填入草稿')}
    button.onpointermove=()=>highlight(index)
    list.append(button)
   })
   if(found.length)highlight(0)
   else{
    list.textContent='未找到短语'
    field.removeAttribute('aria-activedescendant')
   }
   message(found.length?'↑ ↓ 选择 · 回车填入 · Esc 收起':'试试输入「整理」')
  }
  field.oninput=update
  field.onfocus=()=>{if(list.hidden)update()}
  field.onkeydown=e=>{
   if(e.isComposing)return
   if(e.key==='Escape'){dismiss();message('再次输入即可查看候选');return}
   if(e.key==='Enter'&&!list.hidden){list.children[selected]?.click();return}
   if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return
   e.preventDefault()
   if(list.hidden)return update()
   const count=list.children.length
   if(count)highlight((selected+(e.key==='ArrowDown'?1:-1)+count)%count)
  }
  if(state==='empty')field.value='海底邮局'
  update()
 },
 attachment(){
  section('<h2>待发送的图片</h2><div id="files"></div><button id="add" class="actionButton">添加示例图片</button>'+
    '<dialog id="photo"><img alt=""><button class="circle" aria-label="关闭预览">×</button></dialog>')
  const files=[['wave','奶白折耳挥手欢迎'],['blue-work','蓝灰睡衣专注工作'],['cocoa-think','可可托腮']]
  const list=$('files'),dialog=$('photo')
  dialog.lastChild.onclick=()=>dialog.close()
  function fill(){
   list.replaceChildren()
   for(const [image,name] of files){
    const file=document.createElement('div')
    file.innerHTML='<button class="thumb" aria-label="预览'+name+'"><img src="../portraits/'+image+'.webp" alt=""></button>'+
      '<button class="remove" aria-label="移除'+name+'">×</button><small><span>'+name+'</span>.webp</small>'
    const thumb=file.firstChild
    thumb.onclick=()=>{
     dialog.firstChild.src=thumb.firstChild.src
     dialog.firstChild.alt=name
     dialog.showModal()
    }
    file.children[1].onclick=()=>{file.remove();refresh()}
    list.append(file)
   }
   refresh()
  }
  function refresh(){
   const count=list.children.length
   list.hidden=!count
   $('add').hidden=count===files.length
   $('add').textContent=count?'恢复全部':'添加示例图片'
   message(count?count+' 张图片':'还没有图片')
  }
  $('add').onclick=fill
  if(state==='empty')refresh()
  else fill()
 },
 preview(){
  const title='傍晚的西湖'
  const source='从断桥出发，沿着白堤向西。临近黄昏，湖上的小船慢慢靠岸。'
  section('<div class="sampleLine"><h2>行程笔记</h2><div id="view" aria-label="预览方式"></div></div>'+
    '<input type="search" class="field" id="find" aria-label="查找" placeholder="查找笔记内容"><article id="article"></article>')
  let view=state==='text'?'原文':'阅读'
  function draw(){
   const article=$('article'),query=$('find').value
   article.replaceChildren()
   function line(tag,text){
    const entry=document.createElement(tag)
    const index=query?text.indexOf(query):-1
    if(index<0)entry.textContent=text
    else{
     const mark=document.createElement('mark')
     mark.textContent=query
     entry.append(text.slice(0,index),mark,text.slice(index+query.length))
    }
    article.append(entry)
   }
   if(view==='阅读'){line('h2',title);line('p',source)}
   else line('pre','# '+title+'\n\n'+source)
   message(query?article.querySelector('mark')?'已找到匹配内容':'没有匹配结果':'本地文本预览')
  }
  segments('view',['阅读','原文'],view,value=>{view=value;draw()})
  $('find').oninput=draw
  draw()
 },
 queue(){
  section('<div class="sampleLine"><h2 id="total"></h2><button id="clear" class="quiet">清空</button></div>'+
   '<div id="jobs"></div><button id="restore" class="actionButton"></button>')
  const initial=['将散步路线整理成清单','再补充一条雨天备选路线','写一封周六的邀请']
  let jobs=state==='empty'?[]:initial,last
  function update(next){
   if(next){last=jobs;jobs=next}
   $('total').textContent='等待发送 · '+jobs.length
   $('clear').hidden=!jobs.length
   $('restore').hidden=!last&&jobs.length>0
   $('restore').textContent=last?'撤销':'添加示例消息'
   $('jobs').replaceChildren()
   jobs.forEach((job,index)=>{
    const row=document.createElement('div')
    row.className='option'
    row.innerHTML='<span>'+job+'</span><button class="circle" aria-label="移除第 '+(index+1)+' 条">×</button>'
    row.lastChild.onclick=()=>update(jobs.filter((_,i)=>i!==index))
    $('jobs').append(row)
   })
   message(jobs.length?'演示队列已暂停':'队列中没有等待发送的消息')
  }
  $('clear').onclick=()=>update([])
  $('restore').onclick=()=>{jobs=last||initial;last=null;update()}
  update()
 },
 aside(){
  section('<div id="place" aria-label="会话"></div><p id="citation"></p>'+
   '<textarea class="field" id="draft" rows="3" aria-label="本地草稿" placeholder="输入草稿…"></textarea>'+
   '<button class="actionButton" id="clear">清空草稿</button>')
  const drafts={'主会话':'帮我整理一份散步清单。','旁问':'这段路上哪里适合看日落？'}
  let place=state==='main'?'主会话':'旁问'
  function open(value){
   place=value
   $('citation').textContent=place==='旁问'?'引用「沿着白堤向西」':'西湖傍晚散步路线'
   $('draft').value=drafts[place]
   message('正在编辑'+place+'草稿')
  }
  segments('place',Object.keys(drafts),place,open)
  $('draft').oninput=()=>{drafts[place]=$('draft').value}
  $('clear').onclick=()=>{drafts[place]='';open(place);$('draft').focus()}
  open(place)
 },
 readonly(){
  section('<h2 id="mode">此窗口只读</h2><p>当前会话在另一个窗口编辑。</p>'+
    '<input class="field" disabled placeholder="请先接管会话" id="draft" aria-label="草稿">'+
    '<button class="actionButton" id="take">接管会话</button>'+
    '<dialog id="confirm" aria-label="确认接管"><h2>在这里继续编辑？</h2><p>原窗口将切换为只读。</p>'+
    '<div class="actions"><button class="actionButton" id="cancel">取消</button><button class="actionButton primary" id="ok">确认接管</button></div></dialog>')
  $('take').onclick=()=>$('confirm').showModal()
  $('cancel').onclick=()=>$('confirm').close()
  $('ok').onclick=()=>{
   $('confirm').close()
   $('mode').textContent='此窗口可编辑'
   $('mode').nextSibling.textContent='原窗口现在处于只读状态。'
   $('take').hidden=true
   $('draft').disabled=false
   $('draft').placeholder='输入草稿…'
   $('draft').focus()
   message('已切换示例状态')
  }
  if(state==='confirm')$('take').click()
 },
 setup(){
  section('<img class="portrait" src="../portraits/wave.webp" alt="年糕"><h2 id="step"></h2><p id="info"></p>'+
   '<div class="actions"><button id="next" class="actionButton primary">下一步</button><button id="back" class="actionButton">上一步</button></div>')
  content.classList.add('center')
  const steps=[['欢迎使用年糕','设置完成后，就可以和年糕开始第一次对话。'],['准备登录','在正式应用中，登录将在独立浏览器完成。此处可查看登录后的界面示例。'],['开始第一次对话','这里演示完成状态，没有连接账户或服务。']]
  let index=state==='next'?1:0
  function draw(){
   $('step').textContent=steps[index][0]
   $('info').textContent=steps[index][1]
   $('back').hidden=!index
   $('next').textContent=['下一步','查看完成状态','重新体验'][index]
   message('第 '+(index+1)+' 步，共 3 步')
  }
  $('next').onclick=()=>{index=(index+1)%steps.length;draw()}
  $('back').onclick=()=>{index--;draw()}
  draw()
 },
 model(){
  section('<div class="sampleLine"><h2>演示模型</h2><div id="tabs" aria-label="编辑偏好"></div></div>'+
   '<div id="models" aria-label="演示选项"></div><label class="option" id="param"><span>偏好简短回复</span><input id="short" type="checkbox" role="switch"></label>'+
   '<div class="actions"><button id="apply" class="actionButton primary">应用</button><button id="cancel" class="actionButton">取消</button></div>')
  let saved={model:'示例一',short:false},selected=saved.model
  function show(tab){
   $('models').hidden=tab!=='选择'
   $('param').hidden=tab==='选择'
  }
  function refresh(){
   const changed=selected!==saved.model||$('short').checked!==saved.short
   message('当前使用'+saved.model+' · '+(saved.short?'简短回复':'默认回复')+(changed?' · 有未应用的更改':''))
   $('apply').disabled=$('cancel').disabled=!changed
  }
  segments('tabs',['选择','参数'],state==='options'?'参数':'选择',show)
  segments('models',['示例一','示例二','示例三'],selected,value=>{selected=value;refresh()})
  $('short').onchange=refresh
  $('apply').onclick=()=>{saved={model:selected,short:$('short').checked};refresh()}
  $('cancel').onclick=()=>{
   selected=saved.model
   $('short').checked=saved.short
   select($('models'),Array.from($('models').querySelectorAll('button')).find(b=>b.textContent===selected))
   refresh()
  }
  show(state==='options'?'参数':'选择')
  refresh()
 },
 usage(){
  section('<div class="sampleLine"><h2>示例用量</h2><div id="range" aria-label="统计周期"></div></div>'+
    '<div id="meter"><div class="sampleLine"><span>对话额度</span><span id="amount"></span></div>'+
    '<progress id="bar" max="100" aria-label="对话额度"></progress></div><p id="empty">这个周期还没有用量记录。</p>')
  const periods=['今天','本周','上周']
  function update(period){
   const value=period==='今天'?18:44
   $('meter').hidden=period==='上周'
   $('empty').hidden=period!=='上周'
   $('amount').textContent='已用 '+value+'%'
   $('bar').value=value
  }
  const initial=state==='empty'?'上周':'本周'
  segments('range',periods,initial,update)
  update(initial)
 },
 permission(){
  section('<h2>访问范围</h2><details id="scope"><summary>本地资料</summary>'+
   '<label class="option"><span>查看文稿</span><input type="checkbox" role="switch"></label>'+
   '<label class="option"><span>查看图片</span><input type="checkbox" role="switch"></label></details>'+
   '<p>选择会保留在当前示例中，不会向系统申请权限。</p>')
  function summary(){message('已选 '+$('scope').querySelectorAll('input:checked').length+' 个范围')}
  $('scope').open=state==='open'
  $('scope').onchange=summary
  summary()
 }
}
if(Object.hasOwn(business,item))business[item]()
else if(!Object.hasOwn(atoms,item))message('未找到示例，请从组件目录进入。')
