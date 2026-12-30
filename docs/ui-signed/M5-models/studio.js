"use strict";
// 所有命令和账号均作用于独立样例。这里没有真实发送或凭据通道。
const studioCommands=[
 ['model','模型中心 · 管理角色、轮换与备用','chip'],
 ['modelpreset','切换模型预设','layers'],
 ['switch','快选当前会话的模型','swap'],
 ['login','连接供应商','key'],
 ['settings','打开设置','settings'],
 ['usage','查看用量与额度','meter']
];
const groupCommands=[
 ['list','查看全部预设','list'],['save','保存当前角色组','add'],['switch','切换到指定组','swap'],
 ['clear','退出预设，恢复配置','reset'],['delete','删除个人预设','trash']
];
function commandRows(){
 const text=draft.trimStart().slice(1),parts=text.split(/\s+/);
 const name=parts[0],sub=parts[1],arg=parts.slice(2).join(' ');
 if(name==='modelpreset'&&sub!==undefined){
  if(parts.length>2){
   if(sub==='switch'||sub==='delete')return groupOrder(S).filter(p=>normal(p.name).includes(normal(arg))).map(p=>({
    id:p.name,text:'/modelpreset '+sub+' '+p.name,hint:p.readOnly?'工作区 · 只读':modelBy(p.roles.default).title,icon:'layers'
   }));
   return [];
  }
  return groupCommands.filter(g=>g[0].startsWith(normal(sub))).map(([id,hint,icon])=>({id,text:'/modelpreset '+id,hint,icon,argument:['save','switch','delete'].includes(id)}));
 }
 if(parts.length>1)return [];
 return studioCommands.filter(g=>g[0].startsWith(normal(name))).map(([id,hint,icon])=>({id,text:'/'+id,hint,icon}));
}
function commandPane(items){
 return '<div class="pick-glass slash-choices"><div class="pick-items" role="listbox" aria-label="命令补全" id="pick-list">'+items.map(e=>pickButton(e,icon(e.icon,16)+'<code>'+esc(e.text)+'</code><span>'+esc(e.hint)+'</span><div class="spacer"></div>'+keyboardHint('⇥'),'cmd-option')).join('')+'</div></div>';
}
function slashDraft(){
 if(V.page!=='home'||dialog)return;
 if(draft.startsWith('/')&&!draft.includes('\n')&&commandRows().length){
  if(!picker||picker.type!=='command')makePicker('command');
  else{picker.focus='';picker.keyboard=false;renderPopup()}
 }else if(picker?.type==='command')closePicker(false);
}
function setComposer(value){
 draft=value;
 const el=$('#draft');
 if(el){
  el.value=value;caret=[value.length,value.length];focusDraft();
  const send=$('.send');if(send)send.disabled=readOnly||!!pending||!value.trim()||!available(modelBy(liveChoice().id));
 }
}
function completeCommand(){
 const e=highlighted();
 if(!e)return;
 setComposer(e.text+' ');slashDraft();
}
function acceptCommand(e){
 if(e.argument){setComposer(e.text+' ');slashDraft();return}
 setComposer(e.text);runLocalCommand();
}
function runLocalCommand(){
 if(!draft.startsWith('/'))return false;
 const [cmd,sub,...rest]=draft.slice(1).trim().split(/\s+/);
 if(![...studioCommands.map(c=>c[0]),'models'].includes(cmd)){
  if(picker?.type==='command'&&highlighted())return false;
  toast('此离线样例未接入该命令，已保留输入');return true;
 }
 const finish=()=>{closePicker(false);setComposer('')};
 const invalid=msg=>{toast(msg);return true};
 if(cmd==='modelpreset'){
  if(!sub){finish();showGroupPicker();return true}
  const name=rest.join(' ');
  if(!groupCommands.some(c=>c[0]===sub))return invalid('可用操作为 list、save、switch、clear 和 delete');
  if(['list','clear'].includes(sub)&&name)return invalid('这项操作不需要预设名');
  if(['save','switch','delete'].includes(sub)&&!name)return invalid('请在命令后填写预设名');
  if(name&&!groupNameOK(name))return invalid('预设名以英文字母开头，可含数字、短横线和下划线');
  if(['switch','delete'].includes(sub)&&!S.presets.some(p=>p.name===name))return invalid('预设不存在，已保留输入');
  finish();
  if(sub==='save')requestSave(name);
  if(sub==='delete')requestDelete(name);
  if(sub==='clear')useGroup('');
  if(sub==='switch')useGroup(name);
  if(sub==='list')showGroupPicker(S.presets.length?'list':'empty');
  return true;
 }
 if(['model','models','switch'].includes(cmd)){
  if(!sub){finish();if(cmd==='switch')openQuick();else move('models','all');return true}
  const arg=[sub,...rest].join(' ');
  const [selector,effort,...restArgs]=arg.split(':');
  const role=selector.startsWith('@')?selector.slice(1):null;
  const models=pickerModels();
  const exact=models.find(m=>[m.selector,m.id,m.code,m.title].some(x=>normal(x)===normal(selector)));
  const m=role?Object.hasOwn(S.roles,role)&&byModel(S.roles[role]):exact;
  if(!m){
   if(!role&&models.some(m=>normal(m.selector+' '+m.title).includes(normal(selector)))){finish();openQuick('session',arg);return true}
   return invalid('没有匹配的已授权模型，原选择不变');
  }
  if(restArgs.length||effort&&!m.efforts.includes(effort))return invalid('此模型不提供该档位，原选择不变');
  finish();pickInScope(m,effort||S.roleLevels[role]||S.effort,'session',role);return true;
 }
 finish();
 move(({usage:'usage',settings:'prefs',login:'login'})[cmd]);return true;
}
const demoQuestion='请为小岛手记写一段简短的介绍。';
let story='home',caseListOpen=false,caseGroup=0,caseFocus='';
function studioDock(){
 const heading=stories.find(s=>s[0]===story);
 const active=picker?.type==='models'?'quick':picker?.type==='group'?'preset':V.page;
 const link=(p,t,sym)=>button('studio:'+p,icon(sym,15)+'<span>'+t+'</span>','studio-tab '+(active===p?'chosen':''),false,t);
 return '<div class="studio-bar"><div class="studio-tools">'+button('cases',icon('grid',15)+'<b>场景</b><em>'+stories.length+'</em>'+icon('up',12),'studio-cases',false,'浏览全部交互场景')+
 '<i></i>'+link('home','会话','chat')+link('quick','快选','swap')+link('preset','预设','layers')+link('models','模型中心','chip')+link('prefs','设置','settings')+link('login','登录','key')+
 '<i></i>'+button('appearance',icon(lookNow().dark?'sun':'moon',16),'round',false,'切换明暗')+ib('restart','reset','模拟重开')+
 ib('hide','pane','隐藏审阅栏 · F2')+'</div><button class="studio-note" data-act="cases" title="'+esc(heading?.[2]||'点击切换独立场景')+'"><i></i>离线原型<span> / </span>'+esc(heading?.[1]||'会话')+'</button></div>';
}
function paintCases(){
 $('#cases').innerHTML=caseListOpen?'<div class="studio-shade" data-act="cases"></div><div class="studio-browser" role="dialog" aria-modal="true" aria-label="浏览全部原型场景">'+
 '<div class="studio-title">'+icon('grid',18)+'<b>交互场景</b><span>每个场景独立演示，均为离线样例</span><div class="spacer"></div>'+ib('cases','close','关闭场景')+'</div>'+
 '<div class="studio-content"><div class="studio-nav">'+storySections.map(([label,sym,rows],i)=>button('caseNav:'+i,icon(sym,16)+'<b>'+label+'</b><span>'+rows.length+'</span>',caseGroup===i?'on':'')).join('')+'</div>'+
 '<div class="studio-list">'+storySections[caseGroup][2].map(([id,label,hint])=>button('caseOpen:'+id,'<span><b>'+label+'</b><small>'+hint+'</small></span>'+icon(story===id?'tick':'right',15),story===id?'here':'')).join('')+'</div></div></div>':'';
 $('#window').inert=caseListOpen;
 $('#review').inert=caseListOpen||!!dialog;
 if(caseListOpen)$('.studio-nav .on')?.focus({preventScroll:true});
}
function toggleCases(){
 caseListOpen=!caseListOpen;
 if(caseListOpen){caseGroup=Math.max(0,storySections.findIndex(g=>g[2].some(r=>r[0]===story)));caseFocus=document.activeElement?.id||''}
 paintCases();
 if(!caseListOpen)(caseFocus&&document.getElementById(caseFocus)||$('[data-act=cases]'))?.focus({preventScroll:true});
}

function showStory(id){
 story=id;scenarioSession={};
 clearTimeout(toastClock);$('#toast').classList.remove('up');
 closePicker(false);
 caseListOpen=false;paintCases();
 S=seed(!['setup','walk','device','failed','denied'].includes(id));
 flow=id==='walk';readOnly=false;incident='ok';pending=null;draft='';promptBefore='';proof=[];imageAttached=false;oneTurn=null;dialog=null;
 narrow=$('#window').clientWidth<840;
 lastSection='general';lastTab='appearance';mounted=false;
 if(id==='strength'||id==='reduced')S.effort=modelBy(S.model).efforts.at(-1);
 if(id==='reduced')S.look.motion=false;
 if(id==='auto')S.effort='auto';
 if(id==='empty'){S.presets=[];S.preset=''}
 if(id==='edited'){S.presetDirty=true;S.roles.task='pro'}
 if(id==='unready'){S.accounts=S.accounts.filter(a=>a.provider!==byModel(S.presets[0].roles.default)?.provider)}
 if(['once','image','window','rate','quota','queued'].includes(id))draft=demoQuestion;
 if(id==='image')imageAttached=true;
 if(id==='window')S.used=12456;
 if(id==='rate'||id==='queued')incident=id;
 if(id==='quota')S.limits.turns[S.model]=0;
 if(id==='expired'){const a=account();S.pins[a.provider]=a.id;a.state='expired'}
 if(id==='readonly')readOnly=true;
 if(id==='setup'||id==='walk')S.look.scenery=true;
 store();
 move('home');
 if(['home','rate','quota','report-home'].includes(id))return;
 if(id==='queued'){newTurn();return}
 if(id==='followup'){setComposer(demoQuestion);newTurn();setComposer('可以再简短一些吗？')}
 if(['quick','alias','task','once','none','no-thinking','image','window','strength','followup','aim','range','auto','reduced'].includes(id)){
   openQuick(id==='once'?'once':'session',id==='alias'?'@':id==='none'?'找不到的模型':'');
   if(id==='task')flipTask();
   if(id==='aim'||id==='range'){
    const candidate=pickerItems().find(r=>r.id!==S.model&&(id==='aim'?r.model.efforts.at(-1)==='max':r.model.efforts.includes('off')));
    if(candidate){focusCandidate(candidate.id,true);setEffort(id==='aim'?candidate.model.efforts.length-1:candidate.model.efforts.indexOf('off'))}
   }
   const m=pickerModels().find(m=>id==='no-thinking'?!m.efforts.length:id==='image'?m.image===false:id==='window'?contextOver(m):false);
   if(m){focusCandidate(m.id,true);if(id==='window')acceptPick(m.id)}
 }else if(id==='commands'){
   setComposer('/modelpreset ');slashDraft();
 }else if(['preset','empty','edited','save','delete','unready','locked','differences'].includes(id)){
   showGroupPicker(id==='save'?'save':id==='delete'?'delete':'switch',id==='save'?S.preset:'');
   if(id==='unready'||id==='delete'||id==='differences')focusCandidate(groupOrder(S)[0]?.name,true);
   if(id==='locked')focusCandidate(S.presets.find(p=>p.readOnly)?.name,true);
 }else if(['assign','fallback','chain','newChain','groups','newRole','readonly','unavailable'].includes(id)){
   move('models','roles');centerScene(id);
 }else if(id.startsWith('provider-')){
   const branch={'provider-cn':'kimi-code','provider-subscription':'openai-codex','provider-key':'google'};
   const p=providers.find(provider=>provider.methods.some(m=>m.id===branch[id]));
   move('login');prepareSignIn(p?.title);render();
 }else if(['device','failed','denied'].includes(id)){
   move('login');
   const candidates=providers.flatMap(p=>p.methods.map(m=>({p,m})));
   const chosenMethod=candidates.find(({p,m})=>id==='denied'?m.how==='key'&&!!loginOptions(p.title,m).reason:loginOptions(p.title,m).free.length>0&&m.how==='device');
   if(chosenMethod){
    prepareSignIn(chosenMethod.p.title);V.method=chosenMethod.m.id;act('loginNext');
    if(id==='failed'){incident='failed';act('authorize')}
   }
 }else if(id==='modelSettings'||id==='policy'){move('prefs');selectPage('models',id==='policy'?'policy':'selection')}
 else if(id==='secret')move('access','secret');
 else if(id==='expired')move('accounts');
 else if(id==='walk')move('setup');
 else if(id==='limits')move('usage','limits');
 else if(['personal','missing'].includes(id)){
   move('usage');V.usageDomain='personal';
   if(id==='missing')incident='missing';
   render();
 }
 else if(id==='roles')move('models','roles');
 else if(id==='omp')move('omp','model');
 else if(id==='models')move('models','all');
 else if(['prefs','accounts','keys','config','setup','login','appearance','access','report','usage','agent','general'].includes(id))move(id);
 if(location.search.includes('dark=1')&&!lookNow().dark)toggleAppearance();
}
function enterStudio(hash){
 const alias={switch:'quick',role:'roles',modelpreset:'preset',model:'models',settings:'prefs',limit:'quota',cases:'quick'};
 const id=Object.hasOwn(alias,hash)?alias[hash]:hash||'quick';
 if(hash==='cases'){showStory(id);toggleCases();return true}
 if(hash&&(['home','groups','unavailable','agent','general'].includes(id)||stories.some(r=>r[0]===id))){
   showStory(id);return true;
 }
 narrow=$('#window').clientWidth<840;
 story='quick';move('home');
 if(S.accounts.length)openQuick();else move('setup');
 return true;
}
function studioNavigate(page){
 if(picker)closePicker(false);
 story=page;
 if(['quick','preset'].includes(page)){
   leave(()=>{move('home');if(page==='quick')openQuick();else showGroupPicker()});
 }else if(page==='roles')leave(()=>move('models','roles'));
 else openReview(page);
}
function studioAction(id,k,x,action){
 if(id==='cases'){toggleCases();return true}
 if(id==='caseNav'){caseGroup=+k;paintCases();return true}
 if(id==='caseOpen'){
  toggleCases();
  leave(()=>showStory(k));return true;
 }
 if(id==='studio'){studioNavigate(k);return true}
 if(id==='send'&&picker?.type==='command'){if(!runLocalCommand())acceptPick();return true}
 return pickAction(id,k);
}
function studioKey(e){
 if(dialog||V.capture)return false;
 if(caseListOpen){
  if(e.key==='Escape')toggleCases();
  else if(['ArrowLeft','ArrowRight'].includes(e.key)){caseGroup=(caseGroup+storySections.length+(e.key==='ArrowLeft'?-1:1))%storySections.length;paintCases()}
  else return true;
  e.preventDefault();return true;
 }
 if(V.page!=='home')return false;
 if(e.altKey&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&(e.code==='KeyP'||e.key.toLowerCase()==='p')){
  e.preventDefault();
  if(e.repeat)return true;
  if(picker?.type==='models')flipTask();else openQuick();
  return true;
 }
 if(picker&&pickerKey(e)){e.preventDefault();return true}
 if(!e.metaKey&&e.ctrlKey&&!e.altKey&&e.shiftKey&&e.code==='KeyP'){e.preventDefault();if(!e.repeat)cycleChoice(-1);return true}
 return false;
}
