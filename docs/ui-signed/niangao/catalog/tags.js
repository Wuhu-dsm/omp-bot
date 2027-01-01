'use strict'
const $ = id => document.getElementById(id)
const root = document.documentElement
const params = new URLSearchParams(location.search)
const entry = $('entry'), shelf = $('shelf'), thread = $('thread')
const section = params.get('item') === 'tags' ? 'tags' : 'activity'
const states = Object.values(collections.flatMap(group => group.items).find(item => item.id === section).states)
const showingReply = section === 'activity'
const inWorkspace = window !== window.top && params.get('surface') === 'workspace'
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const parts = new WeakMap()
let scene, caret, serial, failures

// Only visible sample text and local artwork. No source paths, SDK tokens or credential values.
const wave = {label:'图片', name:'挥手.webp', portrait:'wave', tone:'cream'}
const work = {label:'图片', name:'专心工作.webp', portrait:'blue-work', tone:'blue'}
const think = {label:'图片', name:'托腮.webp', portrait:'cocoa-think', tone:'cocoa'}
const sheet = {label:'文档', name:'贴纸尺寸.md', icon:'document', detail:'画布 512 × 512 px\n背景透明\n四周留白 32 px\n配文置于底部', lines:'4 行文本'}
const list = {label:'粘贴', icon:'clipboard', detail:'让我想想\n马上就好\n嗯，有道理\n等一下哦\n…', lines:'128 行文本'}
const key = {label:'素材库', icon:'lock', style:'secret', hint:'密钥别名'}
const temporary = {label:'临时密钥', icon:'lock', style:'secret', hint:'密钥别名'}
const chat = {label:'年糕贴纸', icon:'chat', hint:'会话'}
const brief = {label:'设计说明.md', icon:'file', hint:'引用文件'}
const aside = {label:'/btw', icon:'bubble', style:'code', hint:'侧问'}
const samples = [wave,work,think,sheet]
const marks = {
 document:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v5a1 1 0 0 0 1 1h5M8 13h8m-8 4h5"/>',
 clipboard:'<rect x="8" y="2" width="8" height="5" rx="2"/><path d="M8 4H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M8 12h8m-8 4h5"/>',
 lock:'<rect x="4.5" y="10" width="15" height="11" rx="3"/><path d="M7.5 10V7a4.5 4.5 0 1 1 9 0v3M12 14.5v2"/>',
 warning:'<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5m0 3.5v.5"/>',
 terminal:'<rect x="2" y="4" width="20" height="16" rx="4"/><path d="m6 9 3 3-3 3m6 0h4"/>'
}
function element(tag, style, text) {
 const node = document.createElement(tag)
 node.className = style
 if (text) node.textContent = text
 return node
}
function icon(name) {
 if (marks[name]) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('class','ic')
  svg.setAttribute('aria-hidden','true')
  svg.innerHTML = marks[name]
  return svg
 }
 const image = element('img','glyph')
 image.alt = ''
 image.src = '../../../assets/desktop/niangao/i-' + name + '.svg'
 return image
}
function portrait(item) {
 const image = element('img','art ' + item.tone)
 image.src = 'portraits/' + item.portrait + '.webp'
 image.alt = ''
 image.draggable = false
 return image
}
function thumbnail(item) {
 if (item.portrait) return portrait(item)
 const tile = element('span',item.icon === 'clipboard' ? 'fileArt paste' : 'fileArt')
 tile.append(icon(item.icon))
 return tile
}
function title(item) {
 return item.number ? item.label + ' ' + item.number : item.label
}
function caption(tag, style, text) {
 const node = element(tag,style,text)
 const dot = text.lastIndexOf('.')
 if (dot > 0) {
  node.classList.add('fileTitle')
  node.replaceChildren(element('span','',text.slice(0,dot)),element('span','',text.slice(dot)))
 }
 return node
}
function activator(style, item) {
 const button = element('button',style)
 button.title = [title(item), item.name].filter(Boolean).join(' · ')
 button.setAttribute('aria-label','预览' + button.title)
 button.setAttribute('aria-haspopup','dialog')
 button.onclick = () => {
  $('summary').textContent = button.title
  $('detail').replaceChildren(item.portrait ? portrait(item) : element('pre','',item.detail))
  $('inspect').showModal()
 }
 parts.set(button,item)
 return button
}
function token(item) {
 const node = item.portrait || item.detail ? activator('token',item) : element('span','token')
 if (item.style) node.classList.add(item.style)
 if (item.portrait) node.classList.add('picture')
 node.contentEditable = 'false'
 if (item.hint) {
  node.title = item.hint + ' · ' + item.label
  node.setAttribute('aria-label',node.title)
  node.setAttribute('role','img')
 }
 const label = caption('span','caption',item.label)
 if (item.number) label.append(element('span','number',item.number))
 node.append(item.portrait ? portrait(item) : icon(item.icon),label)
 parts.set(node,item)
 return node
}
function fill(node, ...items) {
 node.replaceChildren(...items.map(item => typeof item === 'string' ? item : token(item)))
}
function attachment(item, tag) {
 const row = element('div','attachment' + (item.reason ? ' failed' : ''))
 const open = item.reason ? element('span','openItem') : activator('openItem',item)
 const type = title(item)
 const text = element('span','')
 const name = item.name || type
 const meta = [item.name && type, item.reason || item.lines].filter(Boolean).join(' · ')
 text.append(caption('strong','',name), element('small','',meta))
 open.append(thumbnail(item),text)
 const remove = element('button','remove')
 remove.append(icon('close'))
 remove.title = '移除' + type + (item.name ? ' · ' + item.name : '')
 remove.setAttribute('aria-label',remove.title)
 remove.onclick = () => {
  if (tag) tag.remove()
  else failures = failures.filter(failure => failure !== item)
  refresh()
  restore()
  $('announcement').textContent = '已移除' + type
 }
 row.append(open,remove)
 parts.set(row,item)
 return row
}
function refresh() {
 const tags = [...entry.querySelectorAll('.token')].filter(tag => parts.get(tag)?.number)
 const rows = tags.map(tag => attachment(parts.get(tag),tag))
 rows.push(...failures.map(item => attachment(item)))
 shelf.replaceChildren(...rows.sort((a,b) => parts.get(a).number - parts.get(b).number))
 shelf.hidden = !shelf.childElementCount
 $('problem').hidden = !failures.length
 updateSend()
}
function updateSend() {
 entry.toggleAttribute('data-empty',!entry.textContent)
 $('send').hidden = !$('stop').hidden || !entry.textContent.trim()
}
function display(bubble, answer) {
 const turn = element('div','exchange')
 const media = element('div','media')
 for (const tag of bubble.querySelectorAll('.picture')) {
  const item = parts.get(tag)
  const photo = activator('photo ' + item.tone,item)
  photo.append(portrait(item))
  media.append(photo)
 }
 if (media.childElementCount) turn.append(media)
 turn.append(bubble)
 thread.append(turn)
 if (answer) thread.append(element('div','bubble',answer))
}
function exchange(message, answer) {
 const bubble = element('div','ask')
 fill(bubble,...message)
 display(bubble,answer)
}
function numbered(item, number) {return {...item,number}}
function add(item) {return numbered(item,++serial)}
function loadScene(value) {
 scene = value
 if (showingReply) {
  replyScene(scene)
  return
 }
 caret = null
 serial = 0
 failures = []
 thread.replaceChildren()
 entry.replaceChildren()
 $('pending').hidden = scene !== 'queued'
 $('queued').hidden = false
 $('disclose').setAttribute('aria-expanded','true')
 if (scene === 'references') {
  exchange(['参考',chat,'和',brief,'，再看一下', {label:'stickers',icon:'branch',hint:'Git'},'。'],
    '上次用的是 512 像素的透明底，这次也沿用吗？')
  fill(entry,'让',{label:'清风',icon:'model',hint:'模型'},'核对',{label:'年糕表情包与节日贴纸交付目录及尺寸对照表.md',icon:'file',hint:'引用文件'},
    '，对比',{label:'设计协作',icon:'chip',hint:'集成'},'和',{label:'studio',icon:'terminal',hint:'SSH'},'里的版本。')
 } else if (scene === 'aside') {
  exchange(['上次用的是',temporary,'吗？'],'是临时的。')
  fill(entry,aside,'这段',add(list),'里，哪句话更像年糕？')
 } else if (scene === 'queued') {
  exchange(['按',brief,'试排一下。'])
  fill($('queued'),'用',numbered(think,1),'替换封面，文字见',numbered(list,2),'。')
  fill(entry,'这一张',add(wave),'也留一份。')
 } else if (scene === 'failed') {
  exchange(['先看看',numbered(wave,1),'。'],'右上角可以多留一点空间。')
  const first = add({...work,name:'蓝灰睡衣专心工作第二次修改稿.webp'})
  failures = [add({label:'图片',name:'封面原图.png',icon:'warning',reason:'超过 20 MiB'})]
  fill(entry,'把',first,'的尺寸写进',add({...sheet,name:''}),'。')
 } else {
  exchange(['把',numbered(wave,1),'和',numbered(work,2),'做成贴纸，配文见',numbered(sheet,3),'。'],
    '挥手这张配「嗨」，敲键盘那张配「忙着呢」。')
  if (scene !== 'empty') fill(entry,'再加一张',add(think),'，按照',add(sheet),'排版，用',key,'里的字体。')
 }
 refresh()
 shelf.scrollLeft = 0
 shelf.querySelector('.failed')?.scrollIntoView({block:'nearest',inline:'center'})
 thread.scrollTop = thread.scrollHeight
 if (inWorkspace) parent.postMessage({type:'playback',state:scene},'*')
}
function remember() {
 const selection = getSelection()
 if (selection.rangeCount && entry.contains(selection.anchorNode) && entry.contains(selection.focusNode))
  caret = selection.getRangeAt(0).cloneRange()
}
function restore() {
 const previous = caret
 entry.focus({preventScroll:true})
 if (previous && entry.contains(previous.commonAncestorContainer)) {
  const selection = getSelection()
  selection.removeAllRanges()
  selection.addRange(previous)
 } else {
  getSelection().collapse(entry,entry.childNodes.length)
 }
 remember()
}
function insert(item) {
 $('samples').hidePopover()
 restore()
 const tag = token(add(item))
 caret.deleteContents()
 caret.insertNode(tag)
 caret.setStartAfter(tag)
 caret.collapse(true)
 getSelection().removeAllRanges()
 getSelection().addRange(caret)
 remember()
 refresh()
 shelf.scrollLeft = shelf.scrollWidth
}
function send() {
 if ($('send').hidden) return
 const bubble = element('div','ask')
 entry.querySelector('.token.code')?.remove()
 while (entry.firstChild) bubble.append(entry.firstChild)
 if (bubble.textContent.trim()) display(bubble)
 failures = []
 serial = 0
 caret = null
 refresh()
 restore()
 thread.scrollTop = thread.scrollHeight
 $('announcement').textContent = '已更新本地预览'
}
for (const item of samples) {
 const button = element('button','')
 button.append(thumbnail(item),item.name)
 button.onclick = () => insert(item)
 $('choices').append(button)
}
$('samples').addEventListener('toggle',event => {
 const open = event.newState === 'open'
 $('plus').setAttribute('aria-expanded',open)
 if (open) $('choices').firstChild.focus({preventScroll:true})
})
document.addEventListener('keydown',event => {
 if (event.key === 'Escape' && $('samples').matches(':popover-open')) {
  event.preventDefault()
  $('samples').hidePopover()
  restore()
 }
})
$('dismiss').onclick = () => $('inspect').close()
$('clearFailed').onclick = () => {failures = []; refresh(); restore()}
$('disclose').onclick = () => {
 $('queued').hidden = !$('queued').hidden
 $('disclose').setAttribute('aria-expanded',!$('queued').hidden)
}
$('send').onclick = send
$('tray').onclick = event => {
 if (event.target === $('tray') || event.target === shelf) restore()
}
entry.oninput = refresh
entry.ondrop = entry.onpaste = event => {
 event.preventDefault()
 $('announcement').textContent = '预览中请使用加号添加示例'
}
entry.onkeydown = event => {
 if (event.target === entry && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
  event.preventDefault()
  send()
 }
}
document.addEventListener('selectionchange',remember)
function highlight(target) {
 const item = parts.get(target?.closest?.('.token,.photo,.attachment'))
 for (const node of document.querySelectorAll('.token,.photo,.attachment')) {
  node.classList.toggle('related',Boolean(item && item.number && !item.reason && item === parts.get(node)))
 }
}
document.onpointerover = event => highlight(event.target)
document.onpointerout = event => highlight(event.relatedTarget)
document.onfocusin = event => highlight(event.target)
document.onfocusout = event => highlight(event.relatedTarget)
if (inWorkspace) {
 window.addEventListener('message',event => {
  if (event.source !== parent || event.data?.type !== 'example') return
  const {action,mode,accent,font,reduce,state} = event.data
  if (action === 'leave') {
   if (showingReply && replay) endReplay()
   if (showingReply) clearInterval(ticker)
   return
  }
  if (action === 'show' || action === 'appearance') {
   root.dataset.mode = mode
   root.dataset.accent = accent
   root.dataset.type = font
   root.classList.toggle('reduce',reduce)
   if (showingReply) {
    paintCharacter()
    if (action === 'show' && !currentFrame.finished && !pausedAt) {
     clearInterval(ticker)
     ticker = setInterval(clockText,1000)
    }
   }
  }
  if (action === 'state' && states.includes(state)) loadScene(state)
  if (action === 'focus') restore()
  if (action === 'replay') {
   if (showingReply) playExample()
   else loadScene(scene)
  }
 })
}
if (window === window.top) {
 // Bookmarks from the design review now open the same B workspace as the catalog.
 const full = new URL('index.html',location.href)
 full.searchParams.set('scene',section)
 for (const key of ['state','mode','accent','reduce']) {
  if (params.has(key)) full.searchParams.set(key,params.get(key))
 }
 location.replace(full)
} else {
 root.classList.toggle('reduce',params.get('reduce') === '1')
 root.dataset.mode = params.get('mode') === 'dark' ? 'dark' : 'light'
 if (showingReply) {
  serial = 0
  failures = []
  setupReply()
 }
 loadScene(states.includes(params.get('state')) ? params.get('state') : states[0])
}
