'use strict'
// Fictional, display-ready examples for this conversation. No SDK data or tool-name lookup.
const guide = {
 symbol:'book', title:'已阅读插画规范', target:'插画规范.md',
 detail:'插画使用暖色背景和圆润的线条，动画需要无缝循环。'
}
const wheels = {
 symbol:'search', title:'已找到车轮和脚踏板', target:'2 处匹配',
 detail:'在车架图层中找到了车轮和脚踏板，两个部件都可以单独转动。'
}
const animation = {
 symbol:'pencil', title:'已编写骑行动画', target:'ride.css',
 detail:'脚踏板带着脚蹼交替升降，车轮和踏板保持同一节奏。'
}
const pageFile = {
 symbol:'code', title:'已保存网页', target:'index.html',
 detail:'页面已载入插画和动画样式，可以在浏览器里预览。'
}
const tested = {
 symbol:'desktop', title:'已检查动画循环', target:'预览通过',
 detail:'播放了两轮，画面首尾衔接，鹈鹕和自行车都在可视区域内。'
}
const prepared = [guide,wheels]
const composed = [...prepared,animation]
const written = [...composed,pageFile]
const frames = {
 waiting: {status:'等待模型响应', calls:[]},
 reading: {status:'正在阅读插画规范', calls:[
  {...guide, title:'正在阅读插画规范', detail:'查看配色、线条和动画节奏的要求。',running:true}
 ]},
 searching: {status:'正在查找骑行部件', calls:[guide,
  {...wheels, title:'正在查找车轮和脚踏板', target:'骑车插画.svg', detail:'在插画图层中查找需要转动的部件。',running:true}
 ]},
 summary: {summary:'正在调整鹈鹕的骑行姿势', note:'让脚蹼跟随踏板转动，翅膀始终搭在车把上。', calls:prepared},
 full: {publicText:'画面里，鹈鹕的长嘴朝前，翅膀搭在车把上。两只脚随踏板交替升降，车轮匀速滚动。车身轻轻起伏，背景向后滑动，形成一段连续的骑行动画。', calls:prepared},
 tool: {status:'正在给鹈鹕加上骑行动画', calls:[...prepared,
  {...animation, title:'正在编写动画样式', detail:'正在同步车轮转动和脚蹼踩踏的节奏。',running:true}
 ]},
 saving: {status:'正在组装网页', calls:[...composed,
  {...pageFile, title:'正在保存网页', detail:'将插画和动画样式放到同一个页面里。',running:true}
 ]},
 testing: {status:'正在预览骑行效果', calls:[...written,
  {...tested, title:'正在检查动画循环', target:'浏览器预览', detail:'连续播放两轮，检查车轮是否会在交接处跳动。',running:true}
 ]},
 done: {status:'已完成', calls:[...written,tested], finished:true},
 error: {status:'网页未能保存', calls:[...composed,
  {...pageFile, title:'无法保存网页', detail:'目标文件夹只读，页面没有写入。', failed:true}
 ], finished:true, failed:true}
}
let replay, started, ticker, currentFrame, pausedAt, sequence = []

function paintCharacter() {
 const pose = currentFrame.calls.some(call => call.running) ? 'work' : currentFrame.finished ? 'idle' : 'think'
 const animated = !currentFrame.finished && !pausedAt && !motion.matches && !root.classList.contains('reduce')
 const file = (animated ? '../../../assets/desktop/niangao/' : 'portraits/') + 'blue-' + pose + '.webp'
 if ($('character').getAttribute('src') !== file) $('character').src = file
}
function pinned() {
 return thread.scrollHeight - thread.clientHeight - thread.scrollTop < 3
}
function scrollEnd() {
 thread.dataset.follow = 'on'
 thread.scrollTop = thread.scrollHeight
}
function unfold(open) {
 if ($('statusLine').disabled) return
 $('statusLine').setAttribute('aria-expanded',open)
 $('steps').hidden = !open
 if (open) $('live').scrollIntoView({block:'nearest'})
}
function renderCalls(calls) {
 const list = $('calls')
 while (list.childElementCount > calls.length) list.lastElementChild.remove()
 calls.forEach((call,i) => {
  let row = list.children[i]
  if (!row) {
   row = element('details','call')
   row.append(element('summary',''),element('p',''))
   row.ontoggle = () => {
    if (row.open) row.scrollIntoView({block:'nearest'})
   }
   list.append(row)
  }
  if (row.example === call) return
  row.example = call
  row.classList.toggle('running',!!call.running)
  row.classList.toggle('failed',!!call.failed)
  const symbol = element('i','symbol ' + call.symbol)
  symbol.setAttribute('aria-hidden','true')
  symbol.append(icon(call.failed ? 'pr-alert' : call.symbol))
  const target = element('span','target',call.target)
  target.title = call.target
  row.firstChild.replaceChildren(symbol,element('span','action',call.title),target,icon('right'))
  row.lastChild.textContent = call.detail
  if (call.failed) row.open = true
 })
}
function showThought(frame) {
 const thought = $('thought')
 const text = frame?.note || frame?.summary || frame?.publicText
 thought.replaceChildren()
 thought.hidden = !text
 if (!text) return
 const heading = frame.summary ? '思考摘要' : '思考全文'
 const note = element('p','',text)
 note.id = 'note'
 thought.append(element('h3','',heading),note)
}
function clockText() {
 const seconds = Math.floor((performance.now() - started) / 1000)
 $('elapsed').textContent = Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0')
}
function reportPlayback() {
 if (inWorkspace) parent.postMessage({type:'playback',state:scene,
  playing:!!sequence.length && !pausedAt,paused:!!pausedAt,stopped:!!currentFrame?.stopped},'*')
}
function renderFrame(frame) {
 const atEnd = pinned()
 const label = frame.summary || frame.status || '正在思考中'
 currentFrame = frame
 $('stage').textContent = $('headline').textContent = label
 $('current').title = label
 $('current').setAttribute('aria-label','定位进度，' + label)
 const working = frame.calls.some(call => call.running)
 const finished = !!frame.finished
 // Thoughts belong to the active phase, never to a step in the tool history.
 showThought(finished || working ? null : frame)
 renderCalls(frame.calls)
 const available = !$('thought').hidden || frame.calls.length > 0
 $('statusLine').disabled = !available
 if (!available || (finished && !frame.failed)) $('steps').hidden = true
 if (available) $('statusLine').setAttribute('aria-expanded',!$('steps').hidden)
 else $('statusLine').removeAttribute('aria-expanded')
 const count = frame.calls.length
 $('count').textContent = !count ? '' : working ? '第 ' + count + ' 步' : count + ' 步操作'
 $('result').hidden = frame !== frames.done
 $('workspace').classList.toggle('working',working)
 $('workspace').classList.toggle('settled',finished)
 $('workspace').classList.toggle('stopped',!!frame.stopped)
 $('workspace').classList.toggle('problem',!!frame.failed)
 $('stop').hidden = $('elapsed').hidden = finished
 if (finished) clearInterval(ticker)
 paintCharacter()
 updateSend()
 if (atEnd) scrollEnd()
 reportPlayback()
}
function endReplay() {
 clearTimeout(replay)
 replay = null
 pausedAt = sequence.length ? performance.now() : null
 $('workspace').classList.toggle('paused',!!pausedAt)
 if (pausedAt) {
  clearInterval(ticker)
  paintCharacter()
  reportPlayback()
 }
}
function replyScene(value) {
 sequence = []
 endReplay()
 clearInterval(ticker)
 started = performance.now()
 clockText()
 $('steps').hidden = value !== 'tool' && value !== 'error'
 $('calls').replaceChildren()
 renderFrame(frames[value])
 if (!currentFrame.finished) ticker = setInterval(clockText,1000)
 scrollEnd()
}
function playExample() {
 if (replay) {
  endReplay()
  return
 }
 if (!sequence.length) {
  loadScene('waiting')
  sequence = ['reading','searching','summary','tool','saving','testing','done']
 } else {
  started += performance.now() - pausedAt
  pausedAt = null
  $('workspace').classList.remove('paused')
  paintCharacter()
  ticker = setInterval(clockText,1000)
 }
 reportPlayback()
 function advance() {
  const step = sequence.shift()
  const frame = frames[step]
  scene = frame.calls.some(call => call.running) ? 'tool' : step
  if (step === 'reading') $('steps').hidden = false
  renderFrame(frame)
  if (sequence.length) replay = setTimeout(advance,step === 'summary' || step === 'tool' ? 3400 : 2450)
  else endReplay()
 }
 replay = setTimeout(advance,1800)
}
function setupReply() {
 $('workspace').classList.add('responding')
 $('broadcast').hidden = false
 thread.append($('reply').content.cloneNode(true))
 $('stop').onclick = () => {
  sequence = []
  endReplay()
  const calls = currentFrame.calls.filter(call => !call.running)
  renderFrame({status:'已停止',stopped:true,finished:true,calls})
  restore()
 }
 $('statusLine').onclick = () => unfold($('steps').hidden)
 $('current').onclick = () => {
  $('live').scrollIntoView({block:'nearest'})
  $('statusLine').focus({preventScroll:true})
 }
 document.addEventListener('keydown',event => {
  if (event.defaultPrevented || $('inspect').open || $('samples').matches(':popover-open') || event.isComposing) return
  if (event.ctrlKey && event.key.toLowerCase() === 't') {
   event.preventDefault()
   unfold($('steps').hidden)
  } else if (event.key === 'Escape' && !$('steps').hidden) {
   unfold(false)
   $('statusLine').focus()
  }
 })
 motion.addEventListener('change',paintCharacter)
 const resize = new ResizeObserver(() => {
  if (thread.clientHeight && thread.dataset.follow !== 'off') scrollEnd()
 })
 thread.onscroll = () => {
  thread.classList.toggle('scrolled',thread.scrollTop > 0)
  thread.dataset.follow = pinned() ? 'on' : 'off'
 }
 resize.observe(thread)
}
