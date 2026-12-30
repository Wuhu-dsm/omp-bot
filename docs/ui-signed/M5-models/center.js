"use strict";
// Model center owns an isolated draft. The chat picker and /modelpreset are
// deliberately separate entry points. Only applySaved commits this sheet.
const centerRolesPage=()=>V.view==='roles';
const centerAllowed=m=>m&&available(m,V.working);
const centerGroupName=()=>V.working.preset||'';
function centerCanAdd(r){
 if(!r||r.type==='newRole')return false;
 if(r.type==='newChain')return eligibleModels().some(m=>modelKind(m)==='chat');
 const source=centerOrigin(r),provider=r.model?centerProvider(r.key):source?.provider;
 return eligibleModels().some(m=>provider===m.provider&&source?.id!==m.id&&
  (r.model?modelKind(m)==='chat':fitsRole(m,r.key)));
}
function centerLevels(m,backup=false){
 if(!m?.efforts.length)return [];
 const set=backup?m.fallbackEfforts||m.efforts.filter(v=>v!=='auto'):m.roleEfforts||m.efforts;
 return [...new Set(['inherit',...set])];
}
function centerCanCycle(r){return r.type==='role'&&!kinds[r.key]}
function centerCanClear(r){
 return r.type==='backup'||r.type==='chain'||r.type==='role'&&!centerAuto(r.key);
}
function centerCanThink(r){
 const m=centerRoleModel(r);
 if(!['role','backup'].includes(r.type)||!centerAllowed(m))return false;
 if(r.type==='backup'&&centerBackupError(r,m,r.item.effort))return false;
 return centerLevels(m,r.type==='backup').length>0;
}
function centerFooter(){
 const roles=centerRolesPage(),w=V.working,t=V.target,entry=roles?centerEntry():null;
 const key=(action,shortcut,title,disabled=false,cls='')=>button('mc:'+action,'<kbd>'+shortcut+'</kbd>'+title,'mc-tool '+cls,disabled, title+' · '+shortcut);
 const edit=(action,shortcut,title,off=false,cls='')=>key(action,shortcut,title,readOnly||off,cls);
 let tools='',cta='';
 if(roles){
  const r=entry,cycle=w.rotation.includes(r.key),clearName=r.type==='chain'?'删除整条':r.type==='backup'?'移除备用':'恢复自动';
  tools=edit('add','F','添加备用',!centerCanAdd(r))+
   (centerCanCycle(r)?edit('cycle','C',cycle?'退出轮换':'加入轮换'):'')+
   (centerCanThink(r)?edit('thinking','T','思考档位'):'')+
   (centerCanClear(r)?edit('clear','X',clearName):'')+
   edit('new','N','新建角色')+edit('save','S','保存预设')+
   key('help','?','快捷键',false,'mc-toolHelp');
  cta={role:'选择模型',backup:'替换备用',chain:'添加备用',newRole:'新建角色',newChain:'新建备用链'}[r.type];
 }else{
  tools=t?key('back','Esc','返回上一步'):key('roles','⌥ R','管理角色')+key('focus','⌘ F','搜索')+key('help','?','快捷键');
  cta=!t?'分配角色':t.type==='protect'?'选择保护范围':t.type==='assign'?'指定模型':t.index==null?'添加备用':'替换备用';
 }
 const confirm=dirty()&&!t;
 const duplicate=t?.type==='backup'&&centerSelected()&&centerBackupError(t,centerSelected());
 const hint=duplicate||'';
 const go=button('mc:go',(duplicate?'已在备用链':cta+' <kbd>↩</kbd>'),confirm?'quiet':'primary',!!duplicate||readOnly||(!roles?!centerSelected():entry.type==='chain'&&!centerCanAdd(entry)),hint);
 return '<div class="mc-foot"><div class="mc-tools">'+tools+'</div><span class="spacer"></span>'+
  go+(confirm?b('mc:apply',sheets.length?'完成':'应用',readOnly):'')+'</div>';
}
function centerMenu(name,last=''){
 return '<div class="mc-stripHead"><h3>'+name+'</h3><span>'+last+'</span><span class="spacer"></span>'+
   ib('mc:cancel','close','返回 · Esc')+'</div>';
}
function centerChoices(strip){
 const m=centerModel(strip.id),w=V.working;
 const chips=[];
 const push=(kind,id,title,help='',off=false,held=false)=>chips.push({kind,id,title,help,off,held});
 if(strip.type==='effort'){
  centerLevels(m,!!strip.entry).forEach(v=>{
   const conflict=strip.entry&&centerBackupError(strip.entry,m,v==='inherit'?undefined:v);
   push('level',v,centerEffort(v),conflict||(v==='inherit'?'使用默认思考档位':''),!!conflict,strip.current===v);
  });
 }else if(strip.type==='groups'){
  groupOrder(w).forEach(p=>{
   const ok=!groupModelStatus(w,p).error;
   push('preset',p.name,p.name,(p.readOnly?'工作区只读 · ':'')+(ok?centerModel(p.model)?.title||'默认模型未指定':'未授权'),!ok,p.name===w.preset&&!w.presetDirty);
  });
  push('preset','','不使用预设','回到基础角色配置',false,!w.preset&&!w.presetDirty);
 }else if(m){
  if(strip.type==='roles')for(const id of allRoles().filter(r=>fitsRole(m,r))){
   const here=!centerAuto(id)&&resolveRole(id)?.id===m.id;
   push(here?'release':'assign',id,roleTitle(id),(here?'取消指定 · ':'指定给 ')+id,false,here);
  }
  if(modelKind(m)==='chat'){
   const exact={key:m.id,model:true},whole={key:m.provider+'/*',model:true};
   push('backup',m.id,'为 '+m.code+' 设置备用','仅保护此模型',!centerCanAdd(exact));
   push('backup',whole.key,'为 '+centerChainName(whole.key)+' 设置备用','保护此供应商下的模型',!centerCanAdd(whole));
  }
  if(strip.type==='roles'&&fitsRole(m,'default')){
   const message=centerBackupError({key:'default',model:false},m);
   push('append',m.id,'加入默认备用链',message||'排在默认角色已有备用模型之后',!!message);
  }
 }
 return chips;
}
function centerOverlay(){
 const s=V.strip;if(!s)return '';
 let header='',body='',hint='',end='';
 const m=centerModel(s.id),w=V.working;
 const title=esc(m?.title);
 if(s.type==='name'){
  const saving=s.kind==='preset';
  header=centerMenu(saving?'保存模型预设':'新建角色',saving?'保存角色与默认思考档位，不包含轮换和备用链':'命名后选择模型');
  body='<div class="mc-form"><input type="text" id="mcName" data-field="mcName" autocomplete="off" autocorrect="off" spellcheck="false" maxlength="65" placeholder="'+(saving?'预设名，如 Daily':'角色标识，如 reviewer')+'" aria-label="'+(saving?'预设名称':'新角色名称')+'" value="'+esc(s.name)+'">'+quiet('mc:cancel','取消')+b('mc:submit',saving?'保存':'下一步',readOnly)+'</div>';
  hint='<span id="mcError" role="status" class="'+(s.error?'mc-invalid':'')+'">'+esc(s.error||'以英文字母开头，可使用字母、数字、短横线和下划线，最多 64 个字符。')+'</span>';
 }else if(s.type==='help'){
  header=centerMenu('模型中心快捷键','按 Esc 返回');
  const commands=[['Tab ⇧Tab','在范围和列表之间切换'],['⌘ F','搜索模型或供应商'],['⌥ R','角色与模型间切换'],['↑ ↓','选择条目'],['↩','打开或确认选中项'],['← →','在侧栏、列表或选项间移动'],['⌥ ← →','切换用途或角色类别'],['F','添加备用模型'],['T','调整选中项的思考档位'],['[ ]','移动轮换或备用顺序'],['C','加入或退出轮换'],['X','恢复自动、删除备用项或整条链'],['K','查看模型压缩点'],['N','新建角色'],['S','保存模型预设'],['P ⇧P','下一个或上一个预设'],['Esc','返回或取消']];
  body='<div class="mc-commands">'+commands.map(([a,z])=>'<div><kbd>'+a+'</kbd>'+z+'</div>').join('')+'</div>';
 }else if(s.type==='compact'){
  header=centerMenu('压缩点',title);
  body=note(m?.compact?'当前模型的压缩点为 '+nf(m.compact)+' 个词元。暂不支持单模型覆盖，可在「设置 → omp 设置 → 上下文」查看通用压缩规则。':'此模型未上报压缩点。可在「设置 → omp 设置 → 上下文」查看通用规则。');
 }else{
  const group=s.type==='groups',effort=s.type==='effort';
  const choices=centerChoices(s);
  const subtitle=effort?(s.entry?'备用 '+(s.entry.index+1):roleTitle(s.role))+' · '+m.title:group?'调整草稿，应用后生效':m.title;
  header=centerMenu(effort?'思考档位':group?'模型预设':s.type==='protect'?'为谁设置备用？':'分配角色',esc(subtitle));
  if(group&&!w.presets.length)body=note('暂无预设。按 S 保存当前角色组。');
  let lastKind='';
  body+='<div class="mc-choices '+(group?'mc-presetList':'')+'">'+choices.map((ch,i)=>{
   const kind=['backup','append'].includes(ch.kind)?'backup':'option';
   const split=lastKind==='option'&&kind==='backup'?'<hr>':'';
   lastKind=kind;
   const current=s.index===i;
   const label=(ch.held?icon('tick',14):'')+esc(ch.title)+(group?'<small>'+esc(ch.help)+'</small>':'');
   const choice=button('mc:pick:'+i,label,'mc-choice '+(current?'current ':'')+(ch.held?'held':''),readOnly||ch.off,ch.help||ch.title,'aria-pressed="'+current+'"');
   if(!group)return split+choice;
   const preset=w.presets.find(p=>p.name===ch.id);
   return '<div>'+choice+(preset?button('mc:delete:'+i,icon('trash',16),'round',readOnly||preset.readOnly,preset.readOnly?'此预设为工作区只读':'删除 '+preset.name):'')+'</div>';
  }).join('')+'</div>';
  if(group)end=quiet('mc:save','保存当前预设',readOnly);
  hint=group?'P / ⇧P 依次切换　·　Esc 返回':effort?(s.committed?'已加入草稿。继承时使用默认档位，按 Esc 保留当前选择。':'继承默认档位，按 ← → 选择其他档位。'):'← → 选择　·　回车确认　·　Esc 返回'+(s.type==='roles'?'　·　带勾的角色可取消指定':'');
 }
 return '<div class="mc-shade" data-act="mc:cancel"></div><div class="mc-strip" role="dialog" aria-modal="true">'+header+body+
  ((hint||end)?'<div class="mc-hint"><span>'+hint+'</span>'+end+'</div>':'')+'</div>';
}


function centerDraw(scroll=true){
 ensureSelection();
 render();
 if(V.page!=='models'||dialog)return;
 const strip=V.strip;
 if(strip){
  for(const elm of $$('.models > :not(.mc-strip,.mc-shade)'))elm.inert=true;
  if(strip.type==='name'){
   const el=$('#mcName');el.focus();el.select();
  }else{
   const first=$('.mc-choice.current:not(:disabled)')||$('.mc-strip button:not(:disabled)');
   first?.focus({preventScroll:true});
   first?.scrollIntoView({block:'nearest'});
  }
  return;
 }
 if(!scroll)return;
 $('.mc-kinds .current')?.scrollIntoView({block:'nearest',inline:'nearest'});
 const active=$(V.pane==='rail'?'.mc-rail .current':'.mc-rows .current');
 active?.scrollIntoView({block:'nearest'});
 const field=document.activeElement;
 if(!field?.matches('#mcSearch,#mcScope,#mcFilter')&&!field?.closest('.mc-preview,.mc-foot'))active?.focus({preventScroll:true});
}
function centerStrip(s){
 V.strip=s;
 if(!['name','compact','help'].includes(s.type)){
  const choices=centerChoices(s);
  s.index=choices.findIndex(ch=>!ch.off&&(s.type==='groups'||s.type==='effort'?ch.held:true));
  if(s.index<0)s.index=Math.max(0,choices.findIndex(ch=>!ch.off));
 }
 centerDraw(false);
}
function centerSavePane(){
 const {view,q,kind,filter,roleFilter,row,selected,role,infoOpen,target,pane}=V;
 return {view,q,kind,filter,roleFilter,row,selected,role,infoOpen,target,pane,
  offset:$('.mc-rows')?.scrollTop||0,previous:V.savedPane};
}
function centerBrowse(target,selected=null){
 const savedPane=centerSavePane();
 Object.assign(V,{savedPane,target,selected,view:'all',q:'',kind:'all',filter:'all',strip:null,infoOpen:false,pane:'list'});
 centerDraw();
}
function centerReturn(target=null){
 if(!V.savedPane){V.strip=null;centerDraw();return}
 const snapshot=V.savedPane,{offset,previous,...fields}=snapshot;
 Object.assign(V,fields,{savedPane:previous,strip:null});
 if(target){
  if(V.target?.type==='protect'&&V.savedPane)return centerReturn(target);
  if(target.type==='backup'){
   Object.assign(V,{view:'roles',row:centerRowID(target),roleFilter:'all',q:'',infoOpen:false,pane:'list'});
  }else if(target.type==='assign'&&centerRolesPage()){
   V.row=centerRowID(target);
   if(V.roleFilter==='kind'&&!kinds[target.key])V.roleFilter='chat';
  }
 }
 centerDraw(false);
 if($('.mc-rows'))$('.mc-rows').scrollTop=offset;
 const active=$('.mc-rows .current');
 if(target)active?.scrollIntoView({block:'nearest'});
 active?.focus({preventScroll:true});
}
function centerCancel(){
 const strip=V.strip;
 if(strip){
  V.strip=null;
  if(strip.committed&&V.target?.type==='assign')return centerReturn(V.target);
  centerDraw();return;
 }
 if(V.target)return centerReturn();
 leave(closePage);
}
function centerLeave(){
 if(V.strip||V.target)return centerCancel();
 leave(closePage);
}
function centerChooseScope(index,rail=false){
 const item=centerScopes()[index];if(!item)return;
 V.view=item.name;V.pane=rail?'rail':'list';V.infoOpen=false;
 if(V.view==='roles')V.q='';
 centerDraw();
}
function centerShowRole(id){
 Object.assign(V,{view:'roles',q:'',row:centerRowID({key:id}),role:id,roleFilter:'all',pane:'list',infoOpen:false});
 centerDraw();
}
function centerChooseLevel(id,level){
 const w=V.working,m=resolveRole(id,w);
 if(!m)return;
 if(!level||level==='inherit')delete w.roleLevels[id];else w.roleLevels[id]=level;
 if(id==='default'){
  const preferred=w.roleLevels[id]||w.defaultEffort||value('defaultThinkingLevel',w);
  w.effort=m.efforts.includes(preferred)?preferred:m.effort;
  w.model=m.id;w.selected=chosen(m.provider,w).id;w.lastRole='default';
 }
}
function centerAssign(id,m,editLevel=true){
 if(!centerAllowed(m)||!fitsRole(m,id))return toast('该模型不可分配给此角色');
 const w=V.working,levels=centerLevels(m);
 const old=w.roleLevels[id],level=!centerAuto(id)&&levels.includes(old)?old:'inherit';
 if(!Object.hasOwn(roleNames,id)&&!w.extraRoles.includes(id))w.extraRoles.push(id);
 if(w.roles[id]!==m.id||centerAuto(id)||old!==(level==='inherit'?undefined:level))w.presetDirty=true;
 w.roles[id]=m.id;w.autoRoles=w.autoRoles.filter(r=>r!==id);
 centerChooseLevel(id,level);
 V.strip=null;
 if(levels.length&&editLevel)return centerStrip({type:'effort',role:id,id:m.id,current:level,committed:true});
 if(V.target?.type==='assign')return centerReturn(V.target);
 centerDraw();
}
function centerUnassign(id,confirmed=false){
 const w=V.working;if(centerAuto(id))return;
 if(id==='default'&&!centerAllowed(centerModel(w.baseRoles?.default)))return toast('默认模型不可用，请先连接对应供应商');
 if(w.extraRoles.includes(id)&&w.roleChains[id]?.length&&!confirmed){
  return confirmBox('移除自定义角色？','同时移除「'+esc(roleTitle(id))+'」的备用链。其他角色和已保存的预设不受影响。','移除',()=>centerUnassign(id,true),true);
 }
 if(w.baseRoles[id])w.roles[id]=w.baseRoles[id];else delete w.roles[id];
 if(!w.autoRoles.includes(id))w.autoRoles.push(id);
 delete w.roleLevels[id];
 if(id==='default')centerChooseLevel(id);
 if(w.extraRoles.includes(id)){
  w.extraRoles=w.extraRoles.filter(r=>r!==id);
  w.autoRoles=w.autoRoles.filter(r=>r!==id);
  w.rotation=w.rotation.filter(r=>r!==id);
  delete w.roleChains[id];
 }
 w.presetDirty=true;V.strip=null;centerDraw();
}
function centerThink(r){
 if(!centerCanThink(r))return toast('当前项没有可调整的思考档位');
 const m=centerRoleModel(r),backup=r.type==='backup';
 const current=(backup?r.item.effort:V.working.roleLevels[r.key])||'inherit';
 centerStrip({type:'effort',role:r.key,id:m.id,entry:backup?r:null,current});
}
function centerBackupError(entry,m,effort){
 const origin=centerOrigin(entry),provider=entry.model?centerProvider(entry.key):origin?.provider;
 if(!centerAllowed(m))return '此模型未获授权';
 if(origin?.id===m.id)return '主模型不能作为自己的备用';
 if(provider!==m.provider)return '仅允许同一供应商的备用模型';
 if(!entry.model&&!fitsRole(m,entry.key))return '此模型不适用于该角色';
 if(centerChain(entry).some((item,i)=>entry.index!==i&&item.id===m.id&&item.effort===effort))return '备用链中已有相同模型和档位';
 return '';
}
function centerBackup(entry,m,level){
 const effort=level==='inherit'?undefined:level;
 const reason=centerBackupError(entry,m,effort);
 if(reason)return toast(reason);
 const w=V.working,chain=[...centerChain(entry)],index=entry.index??chain.length;
 if(index<0||index>chain.length)return;
 chain[index]=effort?{id:m.id,effort}:{id:m.id};
 (entry.model?w.modelChains:w.roleChains)[entry.key]=chain;
 V.strip=null;
 const chosen={...entry,type:'backup',index};
 if(V.target?.type==='backup')return centerReturn(chosen);
 V.row=centerRowID(chosen);V.view='roles';V.q='';V.roleFilter='all';V.infoOpen=false;centerDraw();
}
function centerDelete(r,index){
 const w=V.working,chain=[...centerChain(r)];
 if(index!=null&&(index<0||index>=chain.length))return;
 const resource=r.model?w.modelChains:w.roleChains;
 const apply=()=>{
  if(index==null)chain.length=0;else chain.splice(index,1);
  if(chain.length)resource[r.key]=chain;else delete resource[r.key];
  V.row=!chain.length&&r.model?'role/+chain':centerRowID({...r,index:chain.length?Math.min(index,chain.length-1):undefined});
  centerDraw();
 };
 if(index==null)confirmBox('删除整条备用链？','移除「'+esc(centerSelector(r))+'」的 '+chain.length+' 个备用模型。其他备用链保持不变。','删除整条',apply,true);
 else apply();
}
function centerMove(r,index,delta,cycle){
 const array=cycle?V.working.rotation:centerChain(r),next=index+delta;
 if(!Number.isInteger(index)||Math.abs(delta)!==1||index<0||index>=array.length||next<0||next>=array.length)return;
 [array[index],array[next]]=[array[next],array[index]];
 V.row=cycle?centerRowID({key:array[next]}):centerRowID({...r,index:next});
 centerDraw();
}
function centerPick(choice){
 const s=V.strip,option=centerChoices(s)[choice];if(!option||option.off)return;
 const m=centerModel(s.id),id=option.id;
 switch(option.kind){
  case 'assign':return centerAssign(id,m);
  case 'release':return centerUnassign(id);
  case 'append':return centerBackup({key:'default',model:false},m);
  case 'backup':return centerBrowse({type:'backup',key:id,model:true});
  case 'preset':return centerChangeGroup(()=>activatePreset(V.working,id));
  case 'level':
   if(s.entry)return centerBackup(s.entry,m,id);
   if(id!==s.current){
    if(centerAuto(s.role)){
     V.working.roles[s.role]=m.id;
     V.working.autoRoles=V.working.autoRoles.filter(k=>k!==s.role);
    }
    centerChooseLevel(s.role,id);V.working.presetDirty=true;
   }
   return centerCancel();
 }
}
function centerGo(){
 if(V.strip)return centerPick(V.strip.index);
 if(centerRolesPage()){
  const r=centerEntry();
  switch(r.type){
   case 'role':return centerBrowse({type:'assign',key:r.key},centerRoleModel(r)?.id);
   case 'backup':return centerBrowse({type:'backup',key:r.key,model:r.model,index:r.index},r.item.id);
   case 'chain':return centerAdd(r);
   case 'newRole':return centerNameField('role');
   case 'newChain':return centerBrowse({type:'protect'});
  }
 }
 const m=centerSelected();if(!m)return;
 if(V.target?.type==='assign')return centerAssign(V.target.key,m);
 if(V.target?.type==='backup')return centerBackup(V.target,m);
 centerStrip({type:V.target?'protect':'roles',id:m.id});
}
function centerAdd(r){
 if(!centerCanAdd(r))return toast('没有符合条件的同供应商备用模型');
 if(r.type==='newChain')return centerBrowse({type:'protect'});
 centerBrowse({type:'backup',key:r.key,model:!!r.model});
}


function centerNameField(kind){
 const name=kind==='preset'&&V.working.presetDirty?centerGroupName():'';
 centerStrip({type:'name',name,kind});
}
function centerNameSubmit(){
 const s=V.strip,w=V.working,name=s.name;
 const reject=msg=>{s.error=msg;centerDraw(false)};
 if(!groupNameOK(name)||Object.hasOwn(Object.prototype,name))return reject('名称须以英文字母开头，仅允许字母、数字、短横线和下划线，最多 64 个字符。');
 if(s.kind==='role'){
  if(allRoles().includes(name))return reject('已存在同名角色，请使用其他名称。');
  return centerBrowse({type:'assign',key:name});
 }
 const existing=w.presets.find(p=>p.name===name);
 if(existing?.readOnly)return reject('此工作区预设只读，请另存为其他名称。');
 const save=()=>{
  if(!saveGroup(w,name,!!existing))return;
  V.strip=null;centerDraw();
 };
 if(existing)confirmBox('覆盖预设「'+esc(name)+'」？','以当前角色分配和默认思考档位替换此分组。备用链和轮换顺序将保留。','覆盖',save,true);
 else save();
}
function centerChangeGroup(change){
 const apply=()=>{if(!change())return;V.strip=null;centerDraw()};
 if(V.working.presetDirty)confirmBox('放弃未保存的角色调整？','切换后，未保存为预设的角色和思考档位会丢失。','切换预设',apply,true);
 else apply();
}
function centerApply(){
 if(!dirty()||V.strip||V.target||readOnly)return;
 const m=centerModel(V.working.model),source=sheets.at(-1)?.working||S;
 const save=()=>applySaved('模型中心的修改已应用');
 if(m&&m.id!==source.model&&contextOver(m)){
  confirmBox('切换前需先压缩上下文','当前上下文超出 '+esc(m.title)+' 的窗口。此处仅保存选择，下一次发送前需先压缩。','保留选择',save);
 }else save();
}
function hubAction(id){
 if(id==='savePreset'&&!readOnly)centerNameField('preset');
}
function centerAct(action){
 if(V.page!=='models'||dialog||!action.startsWith('mc:'))return false;
 const [,id,arg,more]=action.split(':'),r=centerEntry(),w=V.working;
 const handle=()=>{
  switch(id){
   case 'close':return centerLeave();
   case 'cancel':case 'back':return centerCancel();
   case 'help':return centerStrip({type:'help'});
   case 'focus':
    if(centerRolesPage()){V.view='all';V.infoOpen=false;centerDraw()}
    $('#mcSearch')?.focus();$('#mcSearch')?.select();return;
   case 'roles':
    if(V.target)return;
    V.view=centerRolesPage()?'all':'roles';V.infoOpen=false;V.q='';V.pane='list';return centerDraw();
   case 'info':V.infoOpen=!V.infoOpen;return centerDraw(!V.infoOpen);
   case 'more':{
    const panel=$('.mc-preview');if(panel)panel.scrollBy({top:Math.max(130,panel.clientHeight*.72),behavior:lookNow().motion?'smooth':'instant'});
    return;
   }
   case 'scope':return centerChooseScope(+arg);
   case 'section':V.roleFilter=arg;V.infoOpen=false;return centerDraw();
   case 'kind':V.kind=arg;V.infoOpen=false;return centerDraw();
   case 'filterReset':V.q='';V.filter='all';V.kind='all';return centerDraw();
   case 'model':case 'point':
    if(id==='point'&&!filteredModels().some(m=>m.id===arg)){V.kind='all';V.q='';V.filter='all'}
    if(!filteredModels().some(m=>m.id===arg))return;
    V.selected=arg;V.pane='list';return centerDraw();
   case 'row':{
    const row=centerRows()[+arg];if(!row)return;
    V.row=centerRowID(row);V.pane='list';return centerDraw();
   }
   case 'slot':V.row=centerRowID({...r,index:+arg});return centerDraw();
   case 'inspect':
    if(V.target)return;
    return centerShowRole(arg);
   case 'compact':{
    const m=centerRolesPage()?centerRoleModel(r):centerSelected();
    if(m)return centerStrip({type:'compact',id:m.id});
    return toast('当前项未指定模型');
   }
  }
  if(readOnly){toast('只读窗口仅可查看模型与角色');return}
  switch(id){
   case 'apply':return centerApply();
   case 'login':return pushSheet('login');
   case 'connect':if(centerProviders().some(p=>p.name===V.view&&p.permitted))pushSheet('login',V.view);return;
   case 'go':return centerGo();
   case 'new':return centerNameField('role');
   case 'save':return centerNameField('preset');
   case 'groups':return centerStrip({type:'groups'});
   case 'delete':{
    const p=groupOrder(w)[+arg];if(!p||p.readOnly)return;
    V.strip=null;requestDelete(p.name,w);return;
   }
   case 'preset':
    if(!w.presets.length)return toast('还没有预设，按 S 保存当前角色组');
    return centerChangeGroup(()=>stepGroup(w,+arg));
   case 'submit':return centerNameSubmit();
   case 'pick':return centerPick(+arg);
   case 'add':return centerAdd(r);
   case 'auto':if(centerAuto(r.key))return centerGo();return centerUnassign(r.key);
   case 'clear':
    if(!centerCanClear(r))return;
    if(r.type==='role')return centerUnassign(r.key);
    return centerDelete(r,r.index);
   case 'slotDelete':return centerDelete(r,+arg);
   case 'slotMove':return centerMove(r,+arg,+more,false);
   case 'cycleMove':return centerMove(r,+arg,+more,true);
   case 'move':
    if(r.type==='backup')centerMove(r,r.index,+arg,false);
    else if(centerCanCycle(r))centerMove(r,w.rotation.indexOf(r.key),+arg,true);
    return;
   case 'enable':
    if(!w.fallbackGrant)return;
    w.enabledFallbacks=!centerPolicy(w);
    writeValue(w,'retry.modelFallback',w.enabledFallbacks,'session');
    return centerDraw(false);
   case 'cycle':
    if(!centerCanCycle(r))return;
    if(w.rotation.includes(r.key))w.rotation=w.rotation.filter(k=>k!==r.key);
    else w.rotation.push(r.key);
    return centerDraw();
   case 'thinking':return centerThink(r);
  }
 };
 handle();return true;
}
function centerCursor(delta,edge=''){
 const index=(list,i)=>edge==='start'?0:edge==='end'?list.length-1:Math.min(list.length-1,Math.max(0,i+delta));
 if(V.pane==='rail'){
  const list=centerScopes();return centerChooseScope(index(list,list.findIndex(p=>p.name===V.view)),true);
 }
 if(centerRolesPage()){
  const list=centerRows();
  V.row=centerRowID(list[index(list,list.findIndex(x=>centerRowID(x)===V.row))]);
 }else{
  const list=filteredModels();if(!list.length)return;
  V.selected=list[index(list,list.findIndex(m=>m.id===V.selected))].id;
 }
 centerDraw();
}
function centerStepStrip(delta){
 const s=V.strip,choices=centerChoices(s);
 if(!choices.length)return;
 for(let i=1;i<=choices.length;i++){
  const n=(s.index+delta*i+choices.length)%choices.length;
  if(!choices[n].off){s.index=n;break}
 }
 centerDraw(false);
}
function centerPane(pane){
 V.pane=pane;
 const selected=pane==='rail'?$('.mc-rail')?.clientWidth?$('.mc-rail .current'):$('#mcScope'):$('.mc-rows .current')||$('#mcSearch');
 selected?.focus({preventScroll:true});selected?.scrollIntoView({block:'nearest'});
}
function centerKey(e){
 if(V.page!=='models'||dialog||e.isComposing)return false;
 const k=e.key,a=k.toLowerCase(),s=V.strip,typing=e.target.matches('input,textarea,select'),command=e.metaKey||e.ctrlKey;
 const run=(fn)=>{e.preventDefault();fn();return true};
 const dispatch=key=>run(()=>centerAct('mc:'+key));
 if(e.repeat&&['Enter','p','P','c','x','Backspace','Delete'].includes(k)&&!typing)return run(()=>{});
 if(s){
  if(k==='Escape')return dispatch('cancel');
  if(s.type==='name')return k==='Enter'?dispatch('submit'):true;
  if(s.type==='help'||s.type==='compact')return k==='Enter'?dispatch('cancel'):true;
  if(s.type==='groups'&&a==='p')return dispatch('preset:'+(e.shiftKey?-1:1));
  if(s.type==='groups'&&a==='s')return dispatch('save');
  if(k==='Enter')return dispatch('pick:'+s.index);
  if(['ArrowUp','ArrowLeft','ArrowDown','ArrowRight','Tab'].includes(k))return run(()=>centerStepStrip(k==='ArrowUp'||k==='ArrowLeft'||k==='Tab'&&e.shiftKey?-1:1));
  return true;
 }
 if(k==='Escape')return run(()=>{
  if(V.infoOpen){V.infoOpen=false;centerDraw()}
  else if(!V.target&&V.q){V.q='';centerDraw()}
  else centerCancel();
 });
 if(command&&a==='f')return dispatch('focus');
 if(command&&k==='Enter')return dispatch('apply');
 if(e.altKey&&a==='r'||e.code==='KeyR'&&e.altKey)return dispatch('roles');
 if(k==='Tab')return run(()=>centerPane(V.pane==='list'?'rail':'list'));
 if(e.target.matches('select'))return true;
 const lr=k==='ArrowLeft'||e.altKey&&(a==='b'||e.code==='KeyB')?-1:k==='ArrowRight'||e.altKey&&(a==='f'||e.code==='KeyF')?1:0;
 if(lr&&e.ctrlKey&&centerRolesPage())return dispatch('preset:'+lr);
 if(lr&&e.altKey){
  const roles=centerRolesPage(),ids=roles?['all','chat','kind']:dimensions.map(([id])=>id);
  const at=ids.indexOf(roles?V.roleFilter:V.kind);
  return dispatch((roles?'section:':'kind:')+ids[(at+lr+ids.length)%ids.length]);
 }
 if(command||e.altKey)return false;
 if(k==='F5'||k==='F6'||k==='F7')return run(()=>toast({F5:'离线目录仅展示本机样本，无法刷新在线模型',F6:'当前项目不提供外部账号管理',F7:'当前项目不支持自定义供应商图标'}[k]));
 if(lr&&(!typing||!V.q))return run(()=>centerPane(lr<0?'rail':'list'));
 if(k==='ArrowUp'||k==='ArrowDown'){
  const d=k==='ArrowUp'?-1:1;
  if(e.shiftKey&&centerRolesPage())return dispatch('move:'+d);
  return run(()=>centerCursor(d));
 }
 if(k==='Enter'){
  const unsigned=centerProviders().find(p=>p.name===V.view&&!p.signed);
  if(unsigned)return unsigned.permitted?dispatch('connect'):run(()=>toast('当前工作区未授权此供应商'));
  if(V.pane==='rail')return run(()=>centerPane('list'));
  if(e.target.matches('button[data-act^="mc:"]:not(.mc-model,.mc-role,.mc-nav)')&&e.target.matches(':focus-visible'))return false;
  return dispatch('go');
 }
 if(typing)return false;
 if(k==='?'||k==='/')return dispatch(k==='?'?'help':'focus');
 if(V.pane==='rail'&&k.length===1&&k.trim())return run(()=>{
  V.view='all';V.q=k;V.pane='list';centerDraw();$('#mcSearch')?.focus();
 });
 if(k==='Home'||k==='End')return run(()=>centerCursor(0,k==='Home'?'start':'end'));
 if(centerRolesPage()){
  if(a==='p')return dispatch('preset:'+(e.shiftKey||k==='P'?-1:1));
  const keys={x:'clear',f:'add',c:'cycle','[':'move:-1',']':'move:1',n:'new',t:'thinking',s:'save',k:'compact',delete:'clear',backspace:'clear'};
  if(keys[a])return dispatch(keys[a]);
 }else if(k.length===1&&!/\s/.test(k))return run(()=>{V.q+=k;V.pane='list';centerDraw();$('#mcSearch')?.focus()});
 return false;
}
function centerInput(e){
 if(V.page!=='models'||dialog||e.isComposing)return;
 const field=e.target;
 if(field.id==='mcName'&&V.strip?.type==='name'){
  V.strip.name=field.value;V.strip.error='';
  if($('#mcError')?.classList.contains('mc-invalid'))$('#mcError').textContent='';
 }else if(field.id==='mcSearch'&&!V.strip){
  if(field.value&&centerProviders().some(p=>p.name===V.view&&!p.signed))V.view='all';
  V.q=field.value;V.pane='list';V.infoOpen=false;centerDraw();
 }else return;
 e.stopImmediatePropagation();
}
document.addEventListener('input',centerInput,true);
document.addEventListener('compositionend',centerInput,true);
document.addEventListener('change',e=>{
 if(V.page!=='models'||V.strip||dialog)return;
 if(e.target.id==='mcScope')centerChooseScope(+e.target.value);
 else if(e.target.id==='mcFilter'){V.filter=e.target.value;centerDraw()}
 else return;
 e.stopImmediatePropagation();
},true);
let centerClick=null;
document.addEventListener('click',e=>{
 if(V.page!=='models'||dialog||V.strip||!e.detail)return;
 const row=e.target.closest('.mc-rows button');
 const action=row?.dataset.act;
 const last=centerClick;centerClick=action?{action,x:e.clientX,y:e.clientY,at:e.timeStamp}:null;
 if(!action||last?.action!==action||e.timeStamp-last.at>440||Math.hypot(last.x-e.clientX,last.y-e.clientY)>5)return;
 e.preventDefault();e.stopImmediatePropagation();centerClick=null;
 centerAct('mc:go');
},true);


function centerScene(name){
 if(V.page!=='models')return;
 prepareHub(['assign','unavailable'].includes(name)?'all':'roles');
 if(name==='readonly')readOnly=true;
 if(name==='unavailable')V.kind='video';
 if(name==='fallback')V.row='role/smol';
 if(name==='chain'){
  const first=centerRows().find(x=>x.model&&x.type==='backup');
  V.row=first?centerRowID(first):'role/+chain';
 }
 if(name==='newChain')V.row='role/+chain';
 if(name==='assign')V.selected=eligibleModels().find(m=>m.id!==V.working.model)?.id||V.working.model;
 centerDraw();
 if(name==='chain')$('.mc-rows .current')?.scrollIntoView({block:'center'});
 const action={assign:'go',fallback:'add',newChain:'go',groups:'groups',newRole:'new'}[name];
 if(action)centerAct('mc:'+action);
}


function centerPreviewOverflow(){
 const preview=$('.models .mc-preview');if(!preview)return;
 preview.closest('.mc-frame').classList.toggle('more',preview.clientHeight>0&&preview.scrollTop+preview.clientHeight<preview.scrollHeight-4);
}
document.addEventListener('scroll',e=>{
 if(e.target?.classList?.contains('mc-preview'))centerPreviewOverflow();
},true);
window.addEventListener('resize',()=>{
 if(V.page!=='models')return;
 centerPreviewOverflow();
 $('.models .mc-rows .current')?.scrollIntoView({block:'nearest'});
 $('.models .mc-kinds .current')?.scrollIntoView({block:'nearest',inline:'nearest'});
});
