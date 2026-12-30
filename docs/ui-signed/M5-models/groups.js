"use strict";
// 离线样例只变更内存中的合成会话。预设不包含登录、临时选模、轮换或备用策略。
const byModel = id => staticModels.find(m=>m.id===id);
const groupLabel = name => name || '不使用预设';
const groupNameOK = name => /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name);
const groupOrder = w => [...w.presets].sort((a,b)=>a.name.localeCompare(b.name,'en'));
const groupCurrent = w => w.presetDirty ? '' : w.preset;
const contextOver = m => !!(m?.capacity>0 && S.used>0 && S.used>m.capacity);
const showLevel = (v,empty='继承') => v ? (levels[v]||v) : empty;
const numText = n => n==null?'—':n.toLocaleString('en-US');
function groupModelStatus(w,p){
 const m=byModel((p?.roles||w.baseRoles).default || p?.model);
 if(!m||!available(m,w))return {error:'默认模型未获授权，原选择已保留'};
 const wanted=p?.roleLevels?.default||p?.effort||value('defaultThinkingLevel',w);
 const level=m.efforts.includes(wanted)?wanted:m.effort;
 return {m,level};
}
function activatePreset(w,name){
 const p=w.presets.find(p=>p.name===name);
 if(name&&!p){toast('找不到这个预设，原选择已保留');return false}
 const {m,level,error}=groupModelStatus(w,p);
 if(error){toast(error);return false}
 w.roles=clone(p?.roles||w.baseRoles);
 w.autoRoles=clone(p?.autoRoles||[]);
 w.roleLevels=clone(p?.roleLevels||{});
 w.defaultEffort=p?.effort||value('defaultThinkingLevel',w)||'high';
 w.extraRoles=Object.keys(w.roles).filter(r=>!Object.hasOwn(roleNames,r));
 w.model=m.id;w.effort=level;w.selected=chosen(m.provider,w).id;
 w.preset=name||'';w.presetDirty=false;w.lastRole='default';
 return true;
}
function saveGroup(w,name,overwrite=false){
 if(readOnly)return false;
 if(!groupNameOK(name)){toast('名称需以英文字母开头，可含数字、短横线和下划线');return false}
 const exists=w.presets.find(p=>p.name===name);
 if(exists?.readOnly){toast('工作区预设为只读，请另存为新名称');return false}
 if(exists&&!overwrite){toast('已有同名预设，请先确认覆盖');return false}
 const record={id:name,name,model:w.roles.default,roles:clone(w.roles),roleLevels:clone(w.roleLevels),
   autoRoles:clone(w.autoRoles),effort:w.defaultEffort||value('defaultThinkingLevel',w)||'high'};
 if(exists)w.presets[w.presets.indexOf(exists)]=record;else w.presets.push(record);
 w.presets=groupOrder(w);w.preset=name;w.presetDirty=false;
 return true;
}
function stepGroup(w,delta){
 if(!w.presets.length){toast('还没有预设，按 S 保存当前角色组');return false}
 const all=groupOrder(w);
 const i=all.findIndex(p=>p.name===w.preset);
 const next=all[i<0?(delta>0?0:all.length-1):(i+delta+all.length)%all.length];
 return activatePreset(w,next.name);
}
function useGroup(name){
 if(readOnly)return toast('只读窗口无法切换预设');
 const p=S.presets.find(p=>p.name===name);
 if(name&&!p)return toast('找不到这个预设');
 const {m,error}=groupModelStatus(S,p);
 if(error)return toast(error);
 function apply(){
  if(!activatePreset(S,name))return;
  V.working=clone(S);
  store();
  closePicker(false);
  render();focusDraft();
  recordDemo(name?'切换预设 '+name:'退出预设');
  toast((name?'已切换到 '+name:'已恢复配置中的角色')+'  ·  '+m.title);
 }
 if(S.presetDirty){
  confirmBox('放弃未保存的角色调整？','切换后，原组中未保存的角色和思考档位将丢失。','切换预设',apply,true);
 }else if(contextOver(m))showContextWarning(m,apply);else apply();
}
function quickRoles(){
 return S.rotation.flatMap((id,index)=>{
   const assigned=!S.autoRoles.includes(id)&&byModel(S.roles[id] || (id==='default'?S.model:null));
   if(!assigned||!available(assigned))return [];
   const level=S.roleLevels[id];
   return [{id,model:assigned,level,index:index+1}];
 });
}
function cycleChoice(delta=1){
 if(readOnly)return toast('只读窗口无法轮换模型');
 const choices=quickRoles();
 if(choices.length<2)return toast('至少需要两个可用的轮换角色');
 let i=choices.findIndex(r=>r.id===S.lastRole&&r.model.id===S.model);
 if(i<0)i=choices.findIndex(r=>r.model.id===S.model);
 const target=choices[(Math.max(0,i)+delta+choices.length)%choices.length];
 pickInScope(target.model,target.level,'session',target.id);
}
function requestDelete(name,w=S){
 const item=w.presets.find(p=>p.name===name);
 if(!item||readOnly||item.readOnly){toast('只能删除自己保存的预设');return}
 confirmBox('删除预设「'+esc(name)+'」？','删除保存的角色分组。轮换顺序、备用链和已发送的消息不受影响。','删除',()=>{
  w.presets=w.presets.filter(p=>p.name!==name);
  if(w.preset===name){w.preset='';w.presetDirty=false}
  if(w===S){store();closePicker(false);V.working=clone(S)}
  render();toast('已删除 '+name);
 },true)
}
function requestSave(name){
 if(readOnly)return;
 if(!groupNameOK(name)){toast('名称以英文字母开头，可含数字、短横线和下划线');return}
 const existing=S.presets.find(p=>p.name===name);
 if(existing?.readOnly){toast('工作区预设为只读，请另存为新名称');return}
 const save=()=>{
   if(!saveGroup(S,name,!!existing))return;
   V.working=clone(S);store();closePicker(false);render();focusDraft();toast('已保存预设 '+name);
 };
 if(existing)confirmBox('覆盖预设「'+esc(name)+'」？','以当前角色和默认思考档位替换已保存的同名分组。','覆盖',save,true);
 else save();
}
function presetTrigger(){
 return button('groups',icon('layers',14)+'<span>'+esc(S.preset||'预设')+(S.presetDirty?' •':'')+'</span>',
   'presetTrigger',false,'切换模型预设 · /modelpreset');
}
function showGroupPicker(mode='switch',name=''){
 if(V.page!=='home')return leave(()=>{move('home');showGroupPicker(mode,name)});
 makePicker('group',{mode,name,focus:S.presetDirty?'':S.preset,needle:''});
}
function fallbackOptions(m,w=S){
 if(!w.fallbackGrant||!w.enabledFallbacks||!value('retry.modelFallback',w))return [];
 const matchingRole=Object.keys(w.roleChains).filter(r=>!Object.hasOwn(kinds,r)&&resolveRole(r,w)?.id===m.id);
 const score=r=>(w.roleLevels[r]&&w.roleLevels[r]!==w.effort?2:0)+(r==='default'?0:1);
 matchingRole.sort((a,b)=>score(a)-score(b));
 const keys=[w.modelChains[m.id],w.modelChains[m.provider+'/*'],w.model===m.id?w.roleChains[w.lastRole]:null,...matchingRole.map(r=>w.roleChains[r]),w.roleChains.default];
 const chain=keys.find(a=>a?.length)||[];
 return chain.flatMap(entry=>{
  const target=byModel(entry.id);
  return target&&target.provider===m.provider&&target.id!==m.id&&available(target,w)?[{...entry,model:target}]:[];
 });
}
