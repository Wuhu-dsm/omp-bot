"use strict";
// 离线清单取自同一隔离项目中的 SDK 设置、个人域只读投影和原生快捷键。
const configSnapshot={"rules":[{"tool":"read","effective":"inherit"},{"tool":"grep","effective":"inherit"},{"tool":"glob","effective":"inherit"},{"tool":"edit","effective":"inherit"},{"tool":"write","effective":"deny"},{"tool":"bash","effective":"prompt"}],"personal":["steeringTarget"],"shortcuts":{"models":{"id":"shift+super+m","key":"m","modifiers":["shift","super"]},"temporary":{"id":"ctrl+m","key":"m","modifiers":["ctrl"]},"cycle":{"id":"ctrl+p","key":"p","modifiers":["ctrl"]},"settings":{"id":"super+,","key":",","modifiers":["super"]},"usage":{"id":"shift+super+u","key":"u","modifiers":["shift","super"]},"sidebar":{"id":"super+b","key":"b","modifiers":["super"]}}};
const cfgNames={default:'SDK 默认',global:'用户配置',project:'项目配置',runtime:'本机覆盖',overlay:'运行配置',env:'环境配置'};
const cfgRoutes={setting:'可调整',readonly:'只读',dedicated:'专用入口',file:'配置文件',policy:'策略控制'};
const cfgTools={read:'读取文件',grep:'查找文件内容',glob:'查找文件名',edit:'编辑已有文件',write:'写入文件',bash:'运行命令'};
const cfgRules={inherit:'继承',prompt:'逐次确认',deny:'拒绝'};
// 只保存离线示例的已添加标志。这里没有密钥、真实凭据、委托句柄或输入框。
const cfgAliases=[
 {title:'demo-note',manage:true,delegate:true,stored:false,available:true},
 {title:'review-key',manage:true,delegate:false,stored:true,available:true},
 {title:'team-review',manage:false,delegate:true,stored:true,available:false}
];
const cfgBase=()=>sheets.at(-1)?.working||S;
const cfgStored=(w,p)=>Object.hasOwn(w.layer.desktop||{},p);
const cfgChoice=(w,p)=>w.layer.desktop?.[p];
function cfgProjection(s,w=V.working){
 const m=s.sdk,p=s.path;
 if(m.fresh&&!w.layer.global?.[p])return {...m,...m.fresh};
 if(p==='retry.modelFallback'&&!w.enabledFallbacks)return {...m,effective:false};
 if(!cfgStored(w,p)||m.access!=='setting')return m;
 const configured=cfgChoice(w,p);
 return {...m,source:'runtime',configured,effective:configured};
}
function gate(s,w=V.working){
 if(!s?.sdk)return false;
 return s.sdk.autoVisible!==undefined&&cfgProjection(byPath.get('defaultThinkingLevel'),w).configured==='auto'
  ?s.sdk.autoVisible:s.sdk.visible;
}
function cfgChanged(p,w=V.working){
 const base=cfgBase();
 return cfgStored(base,p)!==cfgStored(w,p)||cfgChoice(base,p)!==cfgChoice(w,p);
}
function cfgCanEdit(s){return !readOnly&&V.page==='prefs'&&s?.sdk.access==='setting'&&gate(s)}
// 隐藏时丢弃尚未应用的依赖项，已保存的覆盖仍按原值保留。
function cfgRecheck(p){
 if(p!=='defaultThinkingLevel')return;
 const base=cfgBase(),w=V.working;
 for(const s of settings){
  if(s.sdk.autoVisible===undefined||gate(s)||!cfgChanged(s.path))continue;
  if(cfgStored(base,s.path))(w.layer.desktop??={})[s.path]=cfgChoice(base,s.path);
  else if(w.layer.desktop)delete w.layer.desktop[s.path];
 }
}
function cfgReset(p){
 if(cfgCanEdit(byPath.get(p))&&cfgStored(V.working,p)){delete V.working.layer.desktop[p];cfgRecheck(p)}
}
function put(path,next){
 const w=V.working,s=byPath.get(path);
 if(!cfgCanEdit(s))return;
 const {kind,choices}=s.sdk;
 if(kind==='boolean'){
  if(typeof next!=='boolean')return;
 }else{
  if(!choices?.includes(String(next)))return;
  if(kind==='number'){
   if(next==='default')return cfgReset(path);
   next=Number(next);
   if(!Number.isFinite(next))return;
  }
 }
 if(!cfgStored(cfgBase(),path)&&s.sdk.configured===next)return cfgReset(path);
 (w.layer.desktop??={})[path]=next;cfgRecheck(path);
}
function cfgAllRules(w=V.working){
 const applied={};
 for(const {tool,effective} of configSnapshot.rules){
  const local=w.restrictions?.[tool]||'inherit';
  applied[tool]=effective==='deny'||local==='deny'?'deny':effective==='prompt'||local==='prompt'?'prompt':'inherit';
 }
 if(applied.read!=='inherit'){
  for(const tool of ['grep','glob'])if(applied[tool]!=='deny')applied[tool]=applied.read;
 }
 return applied;
}
function cfgTighten(tool,next){
 const rule=configSnapshot.rules.find(r=>r.tool===tool),w=V.working;
 if(readOnly||!rule||!Object.hasOwn(cfgRules,next))return;
 if(next==='inherit'){
  if(w.restrictions)delete w.restrictions[tool];
  if(!Object.keys(w.restrictions||{}).length)delete w.restrictions;
 }else if(rule.effective!=='deny'&&(next==='deny'||rule.effective!=='prompt')){
  (w.restrictions??={})[tool]=next;
 }
}
function cfgHas(alias,w=V.working){return w.namedSecrets?.[alias.title]??alias.stored}
function cfgSecret(title,action){
 const w=V.working,alias=cfgAliases.find(s=>s.title===title);
 if(readOnly||!alias||!['add','remove','delegate'].includes(action))return;
 const has=cfgHas(alias),delegate=action==='delegate';
 if(delegate?(!has||!alias.delegate||!cfgHas(alias,S)):(!alias.manage||(action==='add'?has||!alias.available:!has)))return;
 const label={add:'添加',remove:'移除',delegate:'委托'}[action];
 const msg=delegate?'仅演示为当前会话授予引用。模型只能看到占位符，不会取得密钥。关闭设置后结束预览。':
  action==='add'?'仅从项目批准的来源添加此名称。原型不读取或保存任何密钥。':'本机将停止使用这个名称，并撤销该名称的委托。批准来源保持不变。';
 confirmBox(label+'「'+title+'」？',msg,delegate?'预览委托':'确认'+label,()=>{
  if(w!==V.working||readOnly||cfgHas(alias)!==has)return;
  if(delegate){V.delegated=title}
  else{
   if(V.delegated===title)V.delegated='';
   if(alias.stored===!has){
    delete w.namedSecrets[title];
    if(!Object.keys(w.namedSecrets).length)delete w.namedSecrets;
   }else (w.namedSecrets??={})[title]=!has;
  }
  render();
 },action==='remove');
}
const cfgReserved={'⌘':'ACDFHKMNOPRQSTVWXYZ','⌘⇧':'GHNQVWZ','⌥⌘':'HWM','⌃':'ABDEFHJKNRTWYZ','⌃⌘':'FQ','⌃⇧':'ZP','⌃⌘⇧':'Z','⌥':'P'};
function setShortcut(id,next){
 if(readOnly||!Object.hasOwn(defaultKeys,id)||V.page!=='prefs')return;
 const reserved=cfgReserved[next.slice(0,-1)]?.includes(next.slice(-1))||(/[⌘⌃]/.test(next)&&next.endsWith('V'));
 const old=Object.keys(defaultKeys).find(key=>key!==id&&V.working.keys[key]===next);
 if(old||reserved||!/[⌘⌃]/.test(next)||!/[A-Z0-9,]$/.test(next)){
  V.capture=id;
  V.conflict=old?'已用于「'+keyNames[old]+'」，请换一个组合。':reserved?'这是保留快捷键，请换一个组合。':'请按住 ⌘ 或 ⌃，再按字母、数字或逗号。';
 }else{
  V.working.keys[id]=next;V.capture='';V.conflict='';
 }
 render();
}
function recordConfigKey(e){
 if(readOnly||V.section!=='keys'||!V.capture||e.repeat||e.isComposing||e.keyCode===229||['Shift','Meta','Control','Alt'].includes(e.key))return;
 const letter=/^Key[A-Z]$/.test(e.code)?e.code.slice(-1):/^Digit[0-9]$/.test(e.code)?e.code.slice(-1):e.code==='Comma'?',':/^[A-Za-z0-9,]$/.test(e.key)?e.key.toUpperCase():'';
 setShortcut(V.capture,(e.ctrlKey?'⌃':'')+(e.altKey?'⌥':'')+(e.metaKey?'⌘':'')+(e.shiftKey?'⇧':'')+letter);
}
function configField(id,k,v){
 if(['boot','layer','layerEdit'].includes(id))return true;
 if(id==='setting'){put(k,v);render();return true}
 if(V.page!=='prefs')return false;
 if(id==='cfgRule')cfgTighten(k,v);
 else if(id==='look'){
  const allowed={font:['system','geist','mono'],submit:['return','cmd'],size:['13','14','15','16','17','18','19']};
  if(!readOnly&&Object.hasOwn(allowed,k)&&allowed[k].includes(v))V.working.look[k]=k==='size'?Number(v):v;
 }else return false;
 render();return true;
}
function configAction(id,k,x){
 if(['perm','tabReset','multi'].includes(id))return true;
 if(V.page!=='prefs')return false;
 const w=V.working;
 if(id==='cfgInternal'){
  selectPage('access','paths',false);V.q=k;V.expanded=k;render();return true;
 }
 if(id==='cfgOnly'){
  V.filter=V.filter===k?'all':k;V.expanded='';render();return true;
 }
 if(!['capture','resetKeys','keyReset','nativeReset','look','appearanceStyle','scene','bool','resetItem','cfgRuleReset','cfgSecret'].includes(id))return false;
 if(readOnly)return true;
 switch(id){
 case 'bool':{
  const s=byPath.get(k);
  if(cfgCanEdit(s)&&s.sdk.kind==='boolean')put(k,!cfgProjection(s).configured);
  break;
 }
 case 'resetItem':cfgReset(k);break;
 case 'cfgRuleReset':cfgTighten(k,'inherit');break;
 case 'cfgSecret':cfgSecret(k,x);return true;
 case 'capture':if(Object.hasOwn(defaultKeys,k)){V.conflict='';V.capture=V.capture===k?'':k}break;
 case 'resetKeys':w.keys=clone(defaultKeys);V.capture='';V.conflict='';break;
 case 'keyReset':setShortcut(k,defaultKeys[k]);return true;
 case 'look':if(['scenery','motion','opaque','meter','memory'].includes(k))w.look[k]=!w.look[k];break;
 case 'nativeReset':if(k==='look'&&Object.hasOwn(initialLook,x)){cfgResetLook(w.look,x)}break;
 case 'appearanceStyle':if(['system','light','dark'].includes(k))setTone(k);break;
 case 'scene':if(w.look.scenery)cfgSelectScene(w.look,k);break;
 }
 render();return true;
}
