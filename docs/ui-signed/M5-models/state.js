"use strict";
const views=[['setup','首次引导','M5.1'],['accounts','账号','M5.1'],['models','模型中心','M5.2'],['prefs','设置','M5.3'],['access','权限','M5.4'],['usage','用量','M5.5'],['walk','完整体验','F15']];
const themes=[["toussaint","陶森特","light"],["wulin","庞镇夜雨","dark"],["lujia","陆家村 · 夕照再会","dark"]];
function sceneId(look){
 const mode=look.dark?'dark':'light',key=look[mode+'Scene'];
 return (themes.find(([id,,tone])=>id===key&&tone===mode)||themes.find(([,,tone])=>tone===mode))[0];
}
const levels={default:'默认',auto:'自动',low:'低',medium:'中',high:'高',max:'最高',xhigh:'极高',off:'关闭',persistent:'持续',minimal:'最低'};
const methodNames={oauth:'浏览器授权',device:'设备码登录',key:'API 密钥',native:'原生授权',cli:'本机凭据'};
const defaultKeys={models:'⌘⇧M',once:'⌃M',cycle:'⌃P',prefs:'⌘,',usage:'⌘⇧U',sidebar:'⌘B'};
const keyNames={models:'打开模型中心',once:'仅本轮切换模型',cycle:'轮换会话模型',prefs:'打开设置',usage:'查看用量',sidebar:'收放侧栏'};
const systemDark=matchMedia('(prefers-color-scheme: dark)');
const initialLook={style:'light',dark:false,scenery:false,lightScene:null,darkScene:null,motion:true,opaque:false,font:'system',size:15,submit:'return',meter:true,memory:true};
const byPath=new Map(settings.map(x=>[x.path,x]));
const getProvider=name=>providers.find(p=>p.title===name);
const staticModels=registrySample.items;
const modelBy=id=>staticModels.find(m=>m.id===id)||staticModels[0];
function seed(demo=false){
 const accounts=demo?clone(sampleAccounts):[];
 const daily={default:'flash',smol:'mini',slow:'pro',vision:'flash',plan:'pro',commit:'nano',task:'flash',advisor:'pro'};
 const group=(name,roles,roleLevels,effort,readOnly=false)=>({id:name,name,roles,roleLevels,autoRoles:[],effort,model:roles.default,readOnly});
 const presets=[
  group('Build',{...daily,default:'mini',smol:'nano',task:'mini',commit:'mini'},{default:'high',slow:'max'},'high'),
  group('Daily',daily,{default:'high',smol:'low',slow:'max'},'high'),
  group('Review',{...daily,default:'pro',task:'mini',vision:'mini',advisor:'flash'},{default:'max',slow:'high',smol:'medium',advisor:'low'},'high',true)
 ];
 const defaults={default:'flash',task:'flash'};
 return {demo,accounts,boot:'resume',restore:true,autoRoles:[],roleLevels:demo?clone(presets[1].roleLevels):{},
  fallbackGrant:demo,enabledFallbacks:demo,roleScope:'session',modelChains:demo?{mini:[{id:'nano'},{id:'text'}]}:{},roleChains:demo?{default:[{id:'pro'}]}:{},
  rotation:['smol','default','slow'],extraRoles:[],history:demo?['pro','flash']:[],agent:'omp',selected:demo?'a1':'',pins:{},
  model:'flash',effort:'high',roles:clone(demo?daily:defaults),baseRoles:defaults,defaultEffort:'high',presets:demo?presets:[],preset:demo?'Daily':'',
  presetDirty:false,fallback:'pro',fallbackAllowed:demo,fallbackAccount:demo?'a1':null,advisorAllowed:false,
  look:{...clone(initialLook),scenery:demo},keys:clone(defaultKeys),limits:{turns:{flash:30,pro:10,mini:10,nano:10,text:10}},period:0,ticked:false,
  records:[],layer:{desktop:{},global:{'retry.modelFallback':demo,'retry.enabled':demo,'tools.approvalMode':'always-ask'},project:{'compaction.enabled':true},session:{}},
  walk:{},last:null};
}
const storageKey='catboy.m5.studio.4';
let scenarioSession=null;
function loadState(){if(scenarioSession)return clone(scenarioSession);try{const v=JSON.parse(localStorage.getItem(storageKey));if(v?.accounts&&v?.layer)return v}catch{}return seed(true)}
let S=loadState(), V={}, draft='',imageAttached=false,oneTurn=null,readOnly=false,narrow=false,flow=false,incident='ok',proof=[],dialog=null,pending=null,promptBefore='',activeCard='',drawer=null,temporarySession='';
let mounted=false;
if(S.look.style==='system')S.look.dark=systemDark.matches;
function store(){if(scenarioSession){scenarioSession=clone(S);return}try{localStorage.setItem(storageKey,JSON.stringify(S))}catch{}}
function account(id=S.selected,from=S){return from.accounts.find(a=>a.id===id)}
function chosen(provider,from=S){
 const locked=from.pins[provider];
 if(locked)return from.accounts.find(a=>a.id===locked&&a.provider===provider);
 const usable=from.accounts.filter(a=>a.provider===provider&&a.state==='ready');
 const previous=from.records.findLast(r=>!r.extra&&r.provider===provider)?.account;
 return usable.find(a=>a.id===previous)||usable.sort((a,b)=>b.priority-a.priority)[0];
}
function available(model,from=S){return chosen(model.provider,from)?.state==='ready'}
function liveChoice(){return oneTurn||{id:S.model,effort:S.effort}}
function source(path,from=S){return ['desktop','session','project','global'].find(l=>Object.hasOwn(from.layer[l]||{},path))||'default'}
const layerNames={desktop:'本机覆盖',global:'全局',project:'项目',session:'会话',default:'默认',policy:'策略'};
function value(path,from=S){const l=source(path,from);return l==='default'?byPath.get(path)?.defaultValue:from.layer[l][path]}
function writeValue(obj,path,next,layer='global'){obj.layer[layer][path]=next}
function modelOptions(only=false,w=V.working){return staticModels.filter(m=>(!m.kind||m.kind==='chat'||m.kind==='tiny')&&(!m.id.startsWith('other')||available(m,w))&&(!only||available(m,w))).map(m=>[m.id,m.title+' · '+m.provider,!available(m,w)])}
function short(n){return n==null?'未知':n>=1000000?'1M':Math.round(n/1024)+'K'}
const tabList=[['appearance','外观','paint'],['model','模型','cube'],['interaction','交互','keyboard'],['context','上下文','layers'],['memory','记忆','memory'],['files','文件','folder'],['shell','命令行','shell'],['tools','工具','hammer'],['tasks','任务','tasks'],['providers','供应商','server']];
const lead={appearance:'调整窗口和编辑框，决定如何显示会话。',model:'思考、采样、系统提示和失败后的处理方式。',interaction:'输入、审批、通知与启动行为。',context:'控制模型能看到的内容和压缩时机。',memory:'选择跨会话记忆的内容及保存位置。',files:'阅读、摘要、编辑和语言服务。',shell:'Bash 工具与代码运行环境。',tools:'工具可用性、输出上限与外部集成。',tasks:'工作模式、子代理和隔离方式。',providers:'模型服务、协议、超时和隐私。'};
const statusText={ready:'可用',expired:'已过期',revoked:'已撤销',paused:'已暂停'};
const setupOptions={provider:providers[0].title,step:1,mode:'directory',method:'',layout:'split',endpoint:'default',auth:'idle',sample:false};
function switchPage(page,tab){
 V={page,section:'general',search:'',scopeFilter:'all',kind:'all',role:'default',purpose:'browse',view:'all',tab:tab||({models:'library',prefs:'appearance',access:'trust',usage:'overview',accounts:'accounts'}[page]||''),q:'',filter:'all',scope:'session',layer:'global',selected:S.model,effort:S.effort,working:clone(S),expanded:'',account:S.selected,day:364+(new Date().getDay()+6)%7,...setupOptions};
 dialog=null;drawer=null;activeCard='';
}
const canonicalState=data=>JSON.stringify(data,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
 ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
function dirty(){return ['prefs','models','setup','login'].includes(V.page)&&(V.resetOnce&&oneTurn||V.proposed||canonicalState(V.working)!==canonicalState(sheets.at(-1)?.working||S))}
function confirmBox(title,msg,ok,apply,danger=false,more=''){dialog={title,msg,ok,apply,danger,more};render()}
function leave(fn){if(dirty()){confirmBox('放弃还没应用的修改？','已保存的账号、设置和会话将保持原样。','放弃修改',()=>{if(flow&&V.page==='prefs'&&S.walk.override)S.walk.cancelled=true;store();fn()},true)}else fn()}
function closePage(){if(sheets.length){popSheet();return}switchPage('home');render();$('#draft')?.focus()}
function move(page,tab){navigate(page,tab)}
function showExample(page){if(!S.accounts.length&&!S.hadAccounts&&!S.demo && ['models','usage','accounts','access'].includes(page)&&!flow){const data=seed(true);S={...S,demo:true,accounts:data.accounts,selected:data.selected};store();toast('已载入本机示例，未连接真实账号')}move(page)}
function recordDemo(label){proof.unshift({label,time:new Date().toLocaleTimeString('zh-CN',{hour12:false})});proof=proof.slice(0,12)}
function notify(message){store();render();toast(message)}
function applySaved(msg,stay=false){if(sheets.length){popSheet(true);toast('已加入设置，应用后生效');return}const page=V.page,tab=V.tab;S=clone(V.working);if(V.resetOnce)oneTurn=null;if(V.proposed)oneTurn=V.proposed;store();if(stay)move(page,tab);else closePage();toast(msg)}
function chooseForSession(id,effort){const m=modelBy(id);if(S.model!==id)S.fallbackAllowed=false;S.model=id;S.effort=effort??m.effort;const a=chosen(m.provider);if(a)S.selected=a.id;store()}
function newTurn(){
 const choice=liveChoice(),m=modelBy(choice.id),a=chosen(m.provider);
 if(readOnly||!draft.trim())return;
 if(typeof runLocalCommand==='function'&&runLocalCommand())return;
 if(!a||a.state!=='ready'){toast('当前账号不可用，草稿已保留');return}
 if(imageAttached&&value('images.blockImages')){toast('已禁止发送图片，图片仍在草稿中');return}
 if(imageAttached&&m.image!==true){toast(m.image===false?'此模型仅支持文本，图片仍在草稿中':'图片能力未知，请换用已确认支持图片的模型');return}
 if(!m.capacity){toast('上下文上限尚未确认，已保留草稿');return}
 const item={id:m.id,account:a.id,label:a.name,provider:m.provider,effort:choice.effort,image:imageAttached,ask:draft.slice(0,320),temporary:!!oneTurn};
 if(incident==='queued'&&usageBudget(m.id)?.paused){toast('已达到本轮预算上限，未加入队列');return}
 if(incident==='queued'){pending=item;oneTurn=null;draft='';imageAttached=false;incident='ok';render();toast('已排队。更改默认模型不会改变这一项。');return}
 dispatch(item);
}
function dispatch(item){
 const requested=modelBy(item.id);let m=requested,a=account(item.account),failure='';
 if(!a||a.state!=='ready'||a.provider!==m.provider)failure='原账号失效，未转交其他账号。';
 const limited=incident==='quota'||(typeof usageBudget==='function'&&usageBudget(requested.id)?.paused);
 if(!failure&&limited)failure='已达到当前模型的轮次上限，未发送。';
 if(!failure&&item.image&&value('images.blockImages'))failure='当前设置已禁止发送图片，草稿已保留。';
 let fallback;
 if(!failure&&incident==='rate'){
  fallback=fallbackOptions(m).find(e=>!item.image||e.model.image===true);
  if(!fallback)failure='没有获准的备用目标，未自动换模。';
  else m=fallback.model;
 }
 if(failure){pending=null;draft=item.ask;imageAttached=item.image;incident='ok';notify(failure);return}
 const other=byModel(S.roles.advisor),ca=other&&chosen(other.provider);
 const advisor=!!(value('advisor.enabled')&&S.advisorAllowed&&ca?.state==='ready'&&S.advisorAccount===ca.id&&other.provider===m.provider);
 const wanted=fallback?.effort||item.effort;
 const effort=m.efforts.includes(wanted)?wanted:m.effort;
 const label=fallback?'已使用第一可用备用模型':'已完成';
 const date=new Date().toISOString();
 const turn={model:m.id,original:requested.id,label:a.name,account:a.id,provider:m.provider,requested:item.effort,effort,action:label,temporary:item.temporary,image:item.image,cost:m.sampleCost,advisor,input:183,output:42,period:S.period,date,temperature:value('temperature'),speed:m.tier||'none',endpoint:a.endpoint};
 S.records.push(turn);
 if(advisor)S.records.push({model:other.id,provider:other.provider,label:ca.name,account:ca.id,cost:other.advisorCost,extra:true,input:54,output:17,period:S.period,date});
 S.history=[m.id,...S.history.filter(v=>v!==m.id)].slice(0,4);S.last=turn; if(flow&&item.temporary&&item.id!==S.model)S.walk.override=true;
 promptBefore=item.ask;proof.unshift({label:'本地演示 · '+m.title+' · '+a.name,time:'刚刚'});
 draft='';imageAttached=false;oneTurn=null;pending=null;incident='ok';store();render();
}
