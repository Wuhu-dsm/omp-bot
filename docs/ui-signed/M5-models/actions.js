"use strict";
function openReview(p){
 if(p==='walk'){
 confirmBox('从首次配置开始完整体验？','会清除本地示例账号、设置和用量，随后按步骤体验 F15。','开始体验',()=>{S=seed();flow=true;readOnly=false;incident='ok';draft='';pending=null;oneTurn=null;proof=[];imageAttached=false;store();move('setup')});return;
 }
 if(V.page==='prefs'&&p==='models'){pushSheet('models','all');return}
 if(V.page==='prefs'&&p==='login'){pushSheet('login');return}
 if(p==='prefs'&&sheets.at(-1)?.page==='prefs'){leave(closePage);return}
 leave(()=>move(p));
}
function restart(){
 leave(()=>{S=loadState();if(flow&&S.walk.cancelled)S.walk.reopened=true;store();oneTurn=null;draft='';imageAttached=false;promptBefore='';sheets.length=0;if(S.boot==='guide'&&!flow)move('setup');else{if(S.boot==='new'&&!flow)S.last=null;closePage()}toast('已从本地示例记录重开')})
}
function resetAll(){confirmBox('还原离线示例？','将清除这套原型保存的账号、偏好和记录，重新进入首次设置。','还原',()=>{S=seed();flow=false;draft='';imageAttached=false;oneTurn=null;proof=[];pending=null;incident='ok';readOnly=false;store();move('setup')},true)}
function toggleAppearance(key='dark'){
 const change=l=>toggleConfigAppearance(l,key);
 if(V.page==='prefs'){change(V.working.look)}else{change(S.look);V.working.look=clone(S.look);store()}
 render();
}
function act(action){
 const [id,k,x]=action.split(':'),w=V.working;
 if(dialog&&id!=='okDialog'&&id!=='cancelDialog')return;
 if(typeof studioAction==='function'&&studioAction(id,k,x,action))return;
 if(typeof configAction==='function'&&configAction(id,k,x))return;
 if(V.page==='models'&&typeof centerAct==='function'&&centerAct(action))return;
 switch(id){
 case 'view':openReview(k);return;
 case 'show':
 if(k==='prefs'&&V.page==='prefs'){leave(closePage);return}
 if(['accounts','usage','access'].includes(k)){settingsRoute(k);return}
 if(k==='models'&&V.page==='prefs'){pushSheet('models','all');return}
 leave(()=>move(k));return;
 case 'section':selectPage(k,x);return;
 case 'openHub':pushSheet('models',k);return;
 case 'launchSetup':pushSheet('setup');return;
 case 'omp':selectPage('omp',k);return;
 case 'clearSearch':V.search='';render();$('#settingsSearch')?.focus();return;
 case 'locate':revealSetting(k);return;
 case 'appearanceStyle':if(!readOnly)setTone(k);break;
 case 'nativeReset':if(k==='look'){cfgResetLook(w.look,x)}else w[x]=seed()[x];break;
 case 'peek':return;
 case 'details':leave(()=>move('usage','details'));return;
 case 'goPolicy':selectPage('models','policy');return;
 case 'close':leave(closePage);return;
 case 'cancelDialog':dialog=null;render();if(!picker)focusFirst();return;
 case 'okDialog':{const d=dialog;dialog=null;render();d?.apply();return}
 case 'reset':resetAll();return;
 case 'restart':restart();return;
 case 'hide':document.body.classList.toggle('clean');requestAnimationFrame(positionPopup);if(document.body.classList.contains('clean'))toast('按 F2 恢复审阅栏');return;
 case 'appearance':toggleAppearance();return;
 case 'sceneToggle':toggleAppearance('scenery');return;
 case 'sidebar':narrow=!narrow;break;
 case 'quitFlow':flow=false;break;
 case 'once':leave(()=>{move('home');openQuick('once')});return;
 case 'new':if(readOnly)return;S.last=null;oneTurn=null;draft='';imageAttached=false;{const m=modelBy(S.roles.default),level=value('defaultThinkingLevel');chooseForSession(m.id,m.efforts.includes(level)?level:m.effort)}closePage();return;
 case 'photo':if(!readOnly)imageAttached=!imageAttached;break;
 case 'send':newTurn();return;
 case 'sendPending':if(pending&&!readOnly)dispatch(pending);return;
 case 'cancelPending':if(pending){draft=pending.ask;imageAttached=pending.image;pending=null;toast('已撤回，原会话选择不变')}break;
 case 'skip':leave(()=>V.adding?move('accounts'):closePage());return;
 case 'step':V.step=+k;break;
 case 'wizardAccount':{const a=account(k,w);w.selected=k;w.pins[a.provider]=k;V.selected=staticModels.find(m=>m.provider===a.provider)?.id;break}
 case 'provider':case 'method':case 'loginNext':case 'loginBack':case 'stageKey':case 'authHelp':case 'demoCopy':case 'retryLogin':case 'finishLogin':signAction(id,k);return;
 case 'authorize':finishAuth();return;
 case 'expired':V.auth='error';incident='expired';break;
 case 'setupModel':V.selected=k;w.selected=chosen(modelBy(k).provider,w).id;break;
 case 'finish':finishSetup();return;
 case 'account':V.account=k;break;
 case 'acct':accountAction(k);return;
 case 'addLogin':pushSheet('login');return;
 case 'sub':V.tab=k;V.q='';V.expanded='';V.capture='';V.filter='all';break;
 case 'look':if(k==='dark')toggleAppearance();else w.look[k]=!w.look[k];break;
 case 'capture':V.conflict='';V.capture=V.capture===k?'':k;break;
 case 'resetKeys':w.keys=clone(defaultKeys);V.capture='';break;
 case 'keyReset':setShortcut(k,defaultKeys[k]);return;
 case 'detail':V.expanded=V.expanded===k?'':k;break;
 case 'resetItem':delete w.layer[V.layer][k];break;
 case 'tabReset':confirmBox('恢复此页默认值？','只撤销当前层在此页的覆盖。点「应用」后保存。','恢复默认',()=>{settings.filter(s=>s.tab===V.tab).forEach(s=>delete w.layer[V.layer][s.path]);render()});return;
 case 'bool':put(k,!value(k,w),V.page==='models'?'global':V.layer);break;
 case 'multi':{const v=itemChoices(byPath.get(k))[+x][0],old=value(k,w);put(k,old.includes(v)?old.filter(a=>a!==v):[...old,v]);break}
 case 'savePrefs':saveSettings();return;
 case 'trust':requestPermission('trust');return;
 case 'perm':requestPermission(k);return;
 case 'saveAccess':confirmBox('应用配置与权限更改？','只保存到当前离线示例。撤销的许可不再继续使用。','应用',()=>applySaved('权限已更新'));return;
 case 'saveUsage':applySaved('预算与优先级已更新');return;
 case 'refresh':V.refreshed=true;recordDemo('已刷新本地示例用量');toast('已更新示例快照，未兑换额度');break;
 case 'period':confirmBox('进入下一个配额周期？','历史记录保留。本周期预算从新周期开始重新计算。','继续',()=>{w.period++;render();toast('已预览新周期，应用后生效')});return;
 case 'resetLimits':confirmBox('恢复默认限额？','保留已产生的用量，默认达到限额后暂停。','恢复',()=>{w.limits=seed().limits;render()});return;
 case 'date':V.day=+k;break;
 default:if(V.page==='models'&&!['choose','model','scope','clearOnce'].includes(id))hubAction(id,k,x);else modelAction(id,k,x);return;
 }
 render();
}
function field(e){
 const key=e.dataset.field;if(!key)return;
 const [id,k]=key.split(':'),v=e.value,w=V.working;
 if(typeof configField==='function'&&configField(id,k,v))return;
 switch(id){
 case 'settingsSearch':V.search=v;V.capture='';break;
 case 'usageDomain':V.usageDomain=v;V.refreshed=false;V.tab='overview';break;
 case 'boot':w.boot=v;break;
 case 'sessionLevel':w.effort=v;break;
 case 'q':V.q=v;
 if(V.page==='login'){const list=validProviders();if(list.length&&!list.some(p=>p.title===V.provider)){V.provider=list[0].title;V.method=list[0].methods[0].id}}
 break;
 case 'incident':readOnly=v==='readonly';incident=readOnly?'ok':v;break;
 case 'setupAccount':if(v)w.pins[modelBy(V.selected).provider]=v;else delete w.pins[modelBy(V.selected).provider];w.selected=v||chosen(modelBy(V.selected).provider,w)?.id||'';break;
 case 'filter':V.filter=v;break;
 case 'look':w.look[k]=k==='size'?+v:v;break;
 case 'role':w.roles[k]=v;w.autoRoles=w.autoRoles.filter(id=>id!==k);if(k==='advisor')w.advisorAllowed=false;w.preset='';break;
 case 'fallback':w.fallback=v;w.modelChains[w.model]=[v,...(w.modelChains[w.model]||[]).filter(id=>id!==v)];w.fallbackAllowed=false;break;
 case 'setting':put(k,v,V.page==='models'?'global':V.layer);break;
 case 'layerEdit':if(v==='inherit')delete w.layer[k].defaultThinkingLevel;else writeValue(w,'defaultThinkingLevel',v,k);break;
 case 'reportAccount':V.account=v;break;
 case 'limit':w.limits[k]=k==='action'?v:+v;break;
 case 'priority':case 'reserve':w.accounts.find(a=>a.id===k)[id]=+v;break;
 default:V[id]=v;
 }
 render();
 if(id==='q'||id==='settingsSearch')$$('#sheet .rows,#sheet .loginlist,#configPanel').forEach(el=>el.scrollTop=0)
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-act]');if(b&&!b.disabled)act(b.dataset.act)});
document.addEventListener('input',e=>{
 if(e.target.id==='draft'){draft=e.target.value;if(!e.isComposing&&typeof slashDraft==='function')slashDraft();const b=$('button[data-act=send]');if(b)b.disabled=readOnly||!!pending||!draft.trim()||!available(modelBy(liveChoice().id));return}
 if(e.target.type==='range'&&e.target.closest('.fontslider')){
  if(readOnly||e.target.disabled)return;
  V.working.look.size=Number(e.target.value);$('.fontslider output').textContent=e.target.value+' 磅';wallpaper();return;
 }
 if(['q','settingsSearch'].includes(e.target.id)&&!e.isComposing)field(e.target);
});
document.addEventListener('compositionend',e=>{if(['q','settingsSearch'].includes(e.target.id))field(e.target)});
document.addEventListener('change',e=>{if(e.target.tagName==='SELECT'||e.target.type==='range')field(e.target)});
document.addEventListener('pointerover',e=>{const d=e.target.closest('[data-day]');if(d&&$('#dayHint'))$('#dayHint').textContent=d.title});
document.addEventListener('pointerout',e=>{const d=e.target.closest('[data-day]');if(d&&$('#dayHint'))$('#dayHint').textContent=$('[data-day="'+V.day+'"]')?.title||''});
function combo(e){return (e.ctrlKey?'⌃':'')+(e.altKey?'⌥':'')+(e.metaKey?'⌘':'')+(e.shiftKey?'⇧':'')+(e.altKey&&/^(?:Key[A-Z]|Digit[0-9]|Comma)$/.test(e.code)?(e.code==='Comma'?',':e.code.slice(-1)):e.key.toUpperCase())}
function peekDocument(on){peek=on;$('#sheet').classList.toggle('peeking',on)}
document.addEventListener('pointerdown',e=>{
 const control=e.target.closest('[data-act="peek"]');if(!control||e.button!==0)return;
 control.setPointerCapture(e.pointerId);peekDocument(true)
});
for(const event of ['pointerup','pointercancel','blur'])window.addEventListener(event,()=>{if(peek)peekDocument(false)});
document.addEventListener('keyup',e=>{if(peek&&[' ','Enter'].includes(e.key))peekDocument(false)});
document.addEventListener('dblclick',e=>{
 if(e.target.closest('.loginlist .listrow'))act('loginNext');

});
function focusSearch(){
 const field=$('#settingsSearch')||$('#sheet input[type=search]');
 if(field){field.focus();field.select()}
}
function handleSelection(key){
 const selector=V.page==='login'?'.loginlist .listrow':V.page==='models'?V.view==='roles'?'.roleline':'.metricrow':'.categories .sectionlink';
 const rows=$$(selector);if(!rows.length)return;
 const chosen=rows.findIndex(r=>r.matches('.selected,.current,.marked'));
 const next=rows[(chosen+(key==='ArrowDown'?1:-1)+rows.length)%rows.length];
 const action=next.dataset.act;act(action);
 const item=$$(selector).find(r=>r.dataset.act===action);item?.scrollIntoView({block:'nearest'});
 if(item&&!$('#sheet input[type=search]:focus'))item.focus({preventScroll:true});
}
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229)return;
 const key=e.key,stop=()=>e.preventDefault(),typing=e.target.matches('input,textarea,select');
 if(!dialog&&typeof studioKey==='function'&&studioKey(e))return;
 if(!dialog&&V.page==='models'&&typeof centerKey==='function'&&centerKey(e))return;
 if(key==='F2'){stop();act('hide');return}
 if(key==='Escape'){
  stop();if(dialog)act('cancelDialog');else if(V.capture){V.capture='';render()}

  else if(V.search)act('clearSearch');
  else if(V.q&&V.mode!=='method'&&V.mode!=='authorize'){V.q='';render()}
  else if(V.page==='login'&&V.mode!=='directory'&&V.auth!=='done')act('loginBack');
  else if(V.page!=='home')act('close');else if(oneTurn)act('clearOnce');return;
 }
 if(dialog)return;
 if(e.target.closest('[data-act="peek"]')&&[' ','Enter'].includes(key)){stop();peekDocument(true);return}
 if(V.capture){stop();if(!e.repeat&&typeof recordConfigKey==='function')recordConfigKey(e);return}
 if(e.metaKey||e.ctrlKey){
  if(e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&key.toLowerCase()==='f'&&V.page!=='home'){stop();focusSearch();return}
  const which=Object.keys(S.keys).find(k=>S.keys[k]===combo(e));
  if(which){stop();if(e.repeat)return;if(which==='cycle'){if(V.page==='home')cycleChoice();return}
   if(which==='sidebar'||which==='once')act(which);else act('show:'+which);return}
 }
 if(key==='Enter'&&e.target.id==='draft'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&e.metaKey===(S.look.submit!=='return')){
  stop();if(!e.repeat&&!pending)newTurn();return
 }
 if(e.target.dataset.day&&key.startsWith('Arrow')){stop();const next=V.day+({ArrowLeft:-7,ArrowRight:7,ArrowDown:1,ArrowUp:-1}[key]||0);if(next>=0&&next<$$('[data-day]').length){act('date:'+next);$('[data-day="'+next+'"]').focus()}return}
 if(key==='ArrowDown'||key==='ArrowUp'){
  if(e.target.tagName==='SELECT'||e.target.type==='range')return;
  if(V.page==='login'||e.target.closest('.categories')){stop();handleSelection(key);return}
 }
 if(key==='Enter'){
  if(V.page==='prefs'&&e.target.id==='settingsSearch'){stop();$('#configPanel .listrow')?.click();return}
  if(V.page==='login'&&(e.target.id==='q'||e.target.closest('.loginlist'))){stop();$('#sheet [data-act=loginNext]')?.click();return}
 }
});
function start(){
 const hash=location.hash.slice(1)||new URLSearchParams(location.search).get('scene')||'';switchPage('home');
 enterStudio(hash);
}
window.addEventListener('hashchange',start);
start();
