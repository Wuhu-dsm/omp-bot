"use strict";
// Offline projection of the SDK model browser. Keep catalog selectors, role
// eligibility and reported measurements separate from the labels on screen.
const dimensions=[
 ['all','全部','grid'],['chat','对话','chat'],['tiny','小模型','bolt'],['image','图像生成','picture'],
 ['tts','朗读','audio'],['stt','听写','microphone'],['search','搜索','search'],['judge','评审','balance'],
 ['embedding','嵌入','embedding'],['rerank','重排','rank'],['video','视频','video']
];
const kinds={image:'image',web:'search',speech:'tts',dictation:'stt',judge:'judge'};
const eligibleModels=(w=V.working)=>staticModels.filter(m=>available(m,w));
const modelKind=m=>m.kind||'chat';
const kindLabel=m=>dimensions.find(x=>x[0]===modelKind(m))?.[1]||modelKind(m);
const roleTitle=id=>Object.hasOwn(roleNames,id)?roleNames[id]:id;
const allRoles=(w=V.working)=>[...new Set([...Object.keys(roleNames),...(w.extraRoles||[])])];
const centerModel=id=>staticModels.find(m=>m.id===id);
const centerName=m=>m?.selector||m?.code||'未指定';
const centerEffort=level=>!level||level==='inherit'?'继承':effortText(level);
const centerAuto=(id,w=V.working)=>!w.roles[id]||w.autoRoles.includes(id);
function fitsRole(m,id){
 if(!m)return false;
 return Object.hasOwn(roleNames,id)?m.accepted?.includes(id):modelKind(m)==='chat';
}
function resolveRole(id,w=V.working){
 const choices=eligibleModels(w).filter(m=>fitsRole(m,id));
 if(!centerAuto(id,w))return choices.find(m=>m.id===w.roles[id]);
 return choices.find(m=>m.automatic?.includes(id))||choices.find(m=>m.id===w.baseRoles?.[id]);
}
const centerProvider=key=>key.endsWith('/*')?key.slice(0,-2):centerModel(key)?.provider;
const centerChainName=key=>key.endsWith('/*')?(staticModels.find(m=>m.provider===centerProvider(key))?.selector?.split('/')[0]||centerProvider(key))+'/*':centerName(centerModel(key));
const centerChain=(entry,w=V.working)=>(entry.model?w.modelChains:w.roleChains)[entry.key]||[];
const centerOrigin=(entry,w=V.working)=>entry.model?centerModel(entry.key):resolveRole(entry.key,w);
const centerSelector=(entry,w=V.working)=>entry.model?centerChainName(entry.key):roleTitle(entry.key);
const centerRowID=({key,model,index})=>(model?'model/':'role/')+key+(index==null?'':'#'+index);
function prepareHub(tab){
 Object.assign(V,{view:tab==='roles'?'roles':'all',role:'default',row:'role/default',kind:'all',q:'',
  roleFilter:'all',filter:'all',selected:V.working.model,infoOpen:false,target:null,strip:null,restoreAt:null,
  savedPane:null,pane:'list',compactNote:false,warning:''});
 ensureSelection();
}
function centerRows(){
 const w=V.working,rows=[];
 const add=(key,model,section)=>{
  const owner={key,section,model};
  rows.push({...owner,type:model?'chain':'role'});
  centerChain(owner).forEach((item,index)=>rows.push({...owner,type:'backup',item,index}));
 };
 const ids=allRoles();
 if(V.roleFilter!=='kind')for(const id of ids)if(!kinds[id])add(id,false,'chat');
 if(V.roleFilter!=='chat')for(const id of ids)if(kinds[id])add(id,false,'kind');
 rows.push({type:'newRole',key:'+role',section:V.roleFilter==='chat'?'chat':'kind'});
 Object.keys(w.modelChains).filter(key=>w.modelChains[key].length)
  .sort((a,b)=>centerChainName(a).localeCompare(centerChainName(b))).forEach(key=>add(key,true,'chains'));
 rows.push({type:'newChain',key:'+chain',section:'chains'});
 return rows;
}
function centerEntry(){
 const rows=centerRows();return rows.find(r=>centerRowID(r)===V.row)||rows[0];
}
function centerRoleModel(entry){
 if(entry.type==='backup')return centerModel(entry.item.id);
 if(entry.type==='role'||entry.type==='chain')return centerOrigin(entry);
}
function centerCandidates(){
 const t=V.target;
 return eligibleModels().filter(m=>{
  if(!t)return true;
  if(t.type==='assign')return fitsRole(m,t.key);
  if(t.type==='protect')return modelKind(m)==='chat';
  const source=centerOrigin(t);
  const provider=t.model?centerProvider(t.key):source?.provider;
  return provider===m.provider&&source?.id!==m.id&&(t.model?modelKind(m)==='chat':fitsRole(m,t.key));
 });
}
function centerMatches(m){
 const q=V.q.trim().toLowerCase();
 const aliases=allRoles().filter(r=>resolveRole(r)?.id===m.id).flatMap(r=>[r,roleTitle(r)]);
 const match=!q||[m.title,m.code,m.label,m.selector,m.provider,...aliases].some(s=>s?.toLowerCase().includes(q));
 return match&&(V.kind==='all'||modelKind(m)===V.kind)&&
  (V.filter==='all'||V.filter==='vision'&&m.image===true||V.filter==='tools'&&m.tools===true||
   V.filter==='reason'&&m.efforts.length>0||V.filter==='text'&&m.image===false);
}
// Both entry points use the SDK browser's leading MRU-or-role block. Registry
// order is the tie break for models from one provider in this offline fixture.
function centerOrder(models,w=V.working){
 const held=new Map(allRoles(w).map(id=>[id,resolveRole(id,w)?.id]));
 const rank=['default','smol','slow','plan'].map(id=>held.get(id));
 const recentIds=new Set([...held.values(),...w.history]);
 const pos=(id,list)=>{const i=list.indexOf(id);return i===-1?list.length:i};
 const items=[...models].sort((a,b)=>pos(a.id,rank)-pos(b.id,rank)||
  pos(a.id,w.history)-pos(b.id,w.history)||a.provider.localeCompare(b.provider)||
  staticModels.indexOf(a)-staticModels.indexOf(b));
 const end=items.findIndex(m=>!recentIds.has(m.id));
 return {items,recent:Math.max(0,end)};
}
function centerGroups(){
 const models=centerCandidates().filter(m=>(V.view==='all'||m.provider===V.view)&&centerMatches(m));
 if(V.q.trim())return [{title:'搜索结果',items:models}];
 const {items,recent}=centerOrder(models),groups=[];
 if(recent)groups.push({title:'最近使用',items:items.slice(0,recent)});
 for(const m of items.slice(recent)){
  if(groups.at(-1)?.title!==m.provider)groups.push({title:m.provider,items:[]});
  groups.at(-1).items.push(m);
 }
 return groups;
}
const filteredModels=()=>centerGroups().flatMap(g=>g.items);
const centerSelected=()=>filteredModels().find(m=>m.id===V.selected);
function ensureSelection(){
 if(V.view==='roles'){
  const entry=centerEntry();V.row=centerRowID(entry);
  if(!entry.model&&entry.type!=='newRole'&&entry.type!=='newChain')V.role=entry.key;
  return;
 }
 const list=filteredModels();
 if(!list.some(m=>m.id===V.selected))V.selected=list.find(m=>m.id===V.working.model)?.id||list[0]?.id;
}
function centerProviders(){
 const found=centerCandidates().filter(centerMatches),w=V.working;
 const names=[...new Set([...staticModels.map(m=>m.provider),...providers.map(p=>p.title)])];
 return names.map(name=>({name,count:found.filter(m=>m.provider===name).length,
  signed:w.accounts.some(a=>a.provider===name&&a.state==='ready'),permitted:staticModels.some(m=>m.provider===name)}));
}
function centerScopes(){
 const list=centerProviders(),models=centerCandidates().filter(centerMatches);
 return [...(V.target?[]:[{name:'roles',title:'角色',symbol:'sparkle',count:allRoles().length}]),
  {name:'all',title:'全部模型',symbol:'list',count:models.length},
  ...list.filter(p=>p.signed),...list.filter(p=>!p.signed)];
}
function centerRail(scopes){
 let section='';
 const result=scopes.map((p,index)=>{
  const label=p.symbol?'':p.signed?'供应商':'未登录';
  const heading=section!==label?'<h4>'+label+'</h4>':'';
  section=label;
  const current=V.view===p.name;
  const hint=p.symbol?p.title:p.name+(p.signed?' · '+p.count+' 个模型':p.permitted?' · 未登录':' · 当前工作区未授权');
  return heading+button('mc:scope:'+index,(p.symbol?icon(p.symbol,17):logo(getProvider(p.name),17))+
   '<span>'+esc(p.title||p.name)+'</span>'+(p.symbol?'':'<i class="mc-dot '+(p.signed?'ready':'')+'"></i>')+
   (p.symbol||p.signed?'<small>'+p.count+'</small>':''),'mc-nav '+(current?'current ':'')+(p.symbol||p.signed?'':'muted'),
   false,hint,'aria-pressed="'+current+'"');
 }).join('');
 return scroll(result,'mc-rail','mc-rail');
}
function centerHeader(scopes){
 const w=V.working,roles=V.view==='roles';
 const options=scopes.map((x,i)=>'<option '+(V.view===x.name?'selected ':'')+'value="'+i+'">'+esc(x.title||x.name)+'　'+(x.symbol||x.signed?x.count:'未登录')+'</option>').join('');
 const select='<label class="select mc-select"><select id="mcScope" aria-label="选择模型范围">'+options+'</select>'+icon('down',13)+'</label>';
 const text=roles?'<span class="mc-sub">'+(w.preset?'预设 '+esc(w.preset)+(w.presetDirty?' · 已修改':''):'自定义配置')+'　·　角色修改仅在当前会话生效</span>':
  '<label class="search mc-search">'+icon('search',16)+'<input id="mcSearch" type="search" data-field="mcSearch" spellcheck="false" autocomplete="off" aria-label="搜索模型或供应商" placeholder="搜索模型或供应商" value="'+esc(V.q)+'"></label>';
 return '<header class="mc-header">'+(V.target?ib('mc:back','back','返回上一步'):icon('chip',19))+
  '<h2>模型中心</h2>'+select+text+'<span class="spacer"></span>'+
  (readOnly?tag('只读','warm'):dirty()?tag('未应用','accent'):'')+
  '<small>'+(roles?allRoles().length:filteredModels().length)+'</small>'+
  ib('mc:info',V.infoOpen?'list':'info',V.infoOpen?'返回列表':'查看详情','mc-info')+ib('mc:close','close','关闭模型中心')+'</header>';
}
function centerTabs(){
 if(V.view==='roles'){
  const ids=allRoles(),n=ids.filter(id=>!kinds[id]).length;
  const tabs=[['all','全部 '+ids.length],['chat','对话 '+n],['kind','类型 '+(ids.length-n)]];
  return '<div class="mc-tabs">'+seg('mc:section',tabs,V.roleFilter)+'<span class="spacer"></span>'+
   button('mc:groups',icon('star',15)+'<span>'+esc(V.working.preset||'切换预设')+'</span>'+icon('down',13),'tiny mc-groups',readOnly,'管理模型预设')+'</div>';
 }
 const pool=centerCandidates().filter(m=>V.view==='all'||m.provider===V.view);
 const abilities=[['all','全部能力'],['vision','可看图'],['reason','可思考'],['tools','可用工具'],['text','仅文本']];
 return '<div class="mc-tabs"><div class="mc-kinds">'+dimensions.map(([key,title,symbol])=>{
  const count=key==='all'?pool.length:pool.filter(m=>modelKind(m)===key).length;
  return button('mc:kind:'+key,icon(symbol,16)+(key==='all'?title:''),'mc-kind '+(V.kind===key?'current':''),false,title+' · '+count+' 个模型','aria-pressed="'+(V.kind===key)+'"');
 }).join('')+'</div><span class="spacer"></span><label class="select mc-ability"><select id="mcFilter" aria-label="按能力筛选">'+options(abilities,V.filter)+'</select>'+icon('down',13)+'</label></div>';
}
function centerHeading(name,n,extra=''){
 return '<div class="mc-group"><h4>'+esc(name)+'</h4><small>'+n+'</small><span class="spacer"></span>'+extra+'</div>';
}
function centerTitle(t){
 if(t.type==='assign')return '为「'+esc(roleTitle(t.key))+'」选择模型';
 if(t.type==='protect')return '先选择需要备用链的主模型';
 return '为「'+esc(centerSelector(t))+'」'+(t.index==null?'添加备用模型':'替换第 '+(t.index+1)+' 个备用模型');
}
function centerModelRows(){
 const t=V.target,list=filteredModels();
 const head=t?'<div class="mc-purpose">'+icon(t.type==='assign'?'sparkle':'swap',16)+centerTitle(t)+'</div>':'';
 const unsigned=centerProviders().find(x=>x.name===V.view&&!x.signed);
 if(unsigned)return head+empty(esc(unsigned.name),unsigned.permitted?'登录后即可查看这个供应商的模型。':'当前工作区未授权此供应商。仅可浏览目录。','lock')+
  '<div class="mc-center">'+quiet('mc:connect','登录供应商',readOnly||!unsigned.permitted)+'</div>';
 if(!list.length)return head+empty('没有可用模型',t?.type==='backup'?'仅可选择同一供应商中可用的其他模型。':eligibleModels().length?'试试其他用途，或清除筛选条件。':'请先登录获准的供应商。','search')+
  '<div class="mc-center">'+(V.q||V.kind!=='all'||V.filter!=='all'?quiet('mc:filterReset','清除筛选'):eligibleModels().length?'':quiet('mc:login','浏览供应商',readOnly))+'</div>';
 const w=V.working;
 const rows=centerGroups().map((g,i)=>centerHeading(g.title,g.items.length,i?'':'<small class="mc-unit">智能度</small><small class="mc-unit">t/s</small>')+
  g.items.map(m=>{
   const active=m.id===V.selected;
   const chips=allRoles().filter(id=>resolveRole(id)?.id===m.id).slice(0,2).map(id=>'<em class="'+(centerAuto(id)?'auto':'')+'">'+esc(roleTitle(id))+'</em>').join('');
   const duplicate=t?.type==='backup'&&centerBackupError(t,m);
   const body=logo(getProvider(m.provider),18)+'<span class="mc-ident"><span>'+esc(m.provider)+' / </span><strong>'+esc(m.code)+'</strong></span><span class="mc-tags">'+(duplicate?'<em class="auto">已在链中</em>':chips)+'</span>'+
    '<span class="spacer"></span><span class="mc-unit">'+(m.intelligence??'—')+'</span><span class="mc-unit">'+(m.speed?'~'+m.speed:'—')+'</span>'+
    '<span class="mc-this">'+(w.model===m.id?icon('tick',15):'')+'</span>';
   return button('mc:model:'+m.id,body,'mc-model '+(active?'current':''),false,duplicate||centerName(m)+(w.model===m.id?' · 当前会话':''),'aria-pressed="'+active+'"');
  }).join('')).join('');
 return head+rows;
}

function centerRoleRows(){
 const rows=centerRows(),w=V.working;
 let section='';
 return rows.map((r,i)=>{
  let head='';
  if(section!==r.section){
   section=r.section;
   const count=rows.filter(x=>x.section===section&&['role','chain'].includes(x.type)).length;
   const names={chat:'对话角色',kind:'类型角色',chains:'模型备用链'};
   if(count||section==='chains')head=centerHeading(names[section],count,section==='chains'?'':'<small>模型</small><small class="mc-level">思考</small>');
  }
  const m=centerRoleModel(r),level=r.type==='backup'?r.item.effort:w.roleLevels[r.key],pos=w.rotation.indexOf(r.key);
  const active=centerRowID(r)===V.row;
  const model=m?(r.type==='role'&&centerAuto(r.key)?'自动 → ':'')+esc(m.code):'—';
  let label='',detail='';
  switch(r.type){
   case 'role':
    label='<strong>'+esc(roleTitle(r.key))+'</strong>'+(pos<0?'':'<span class="mc-cycle">轮换 '+(pos+1)+'</span>')+
     (r.key===roleTitle(r.key)?'':'<span class="mc-id">'+esc(r.key)+'</span>')+
     '<span class="spacer"></span><span class="mc-destination">'+model+'</span>';
    detail=roleTitle(r.key)+' · '+centerName(m);
    break;
   case 'backup':
    label='<span class="mc-indent"></span>'+icon('mcReturn',14)+'<span class="mc-ordinal">备用 '+(r.index+1)+'</span>'+
     (m?logo(getProvider(m.provider),15):icon('warning',16))+'<strong>'+esc(centerName(m))+'</strong><span class="spacer"></span>';
    detail='备用 '+(r.index+1)+' · '+centerName(m);break;
   case 'chain':
    label=icon('mcBranch',17)+'<strong>'+esc(centerChainName(r.key))+'</strong><span class="spacer"></span><small>'+centerChain(r).length+' 个备用</small>';
    detail='备用链 · '+centerChainName(r.key);break;
   default:
    detail=r.type==='newRole'?'新建角色…':'新建模型备用链…';
    label=icon('plus',16)+detail;
  }
  if(r.type==='role'||r.type==='backup')label+='<span class="mc-level">'+(m?.efforts?.length?centerEffort(level):'—')+'</span>';
  return head+button('mc:row:'+i,label,'mc-role mc-'+r.type+(active?' current':''),false,detail,'aria-pressed="'+active+'"');
 }).join('');
}
function centerChart(m){
 const points=eligibleModels().filter(p=>p.frontier?.price>0&&Number.isFinite(p.intelligence));
 if(!points.length)return '';
 const xy=(price,int)=>[21+Math.log2(price*2)*21,(52-int)*4];
 return '<figure class="mc-chart"><figcaption>智能度</figcaption><div class="mc-plot">'+
  [.5,1,2,4].map(price=>'<span class="mc-x" style="left:'+xy(price,0)[0]+'%">$'+price+'</span>').join('')+
  [30,40,50].map(score=>'<span class="mc-y" style="top:'+xy(1,score)[1]+'%">'+score+'</span>').join('')+
  points.map(p=>{
   const [x,y]=xy(p.frontier.price,p.intelligence),current=m?.id===p.id,label=p.frontier.label||p.label||p.title;
   return button('mc:point:'+p.id,current?'<strong>'+esc(label)+'</strong>':'','mc-point '+(current?'current ':'')+(x>51?'reverse':''),
    false,label+' · 智能度 '+p.intelligence+' · $'+Number(p.frontier.price.toPrecision(6))+'/M','style="left:'+x+'%;top:'+y+'%"');
  }).join('')+'</div><small>$/M</small><div class="mc-legend"><span><i></i>'+[...new Set(points.map(p=>esc(p.provider)))].join(' / ')+'</span><span>每百万综合价格 · 输入与输出 3∶1</span></div></figure>';
}
function centerFacts(m){
 if(!m)return '';
 const yes=v=>v==null?'未上报':v?'支持':'不支持';
 const fact=(name,value)=>'<div><dt>'+name+'</dt><dd>'+value+'</dd></div>';
 const amount=n=>n==null?'未上报':'$'+n;
 const c=m.cost,input={text:'文字',image:'图片',audio:'音频',video:'视频'};
 const price=c?amount(c.input)+' 输入 · '+amount(c.output)+' 输出'+
 (c.cacheRead==null?'':' · '+amount(c.cacheRead)+' 缓存'):'未上报';
 const roles=allRoles().filter(r=>fitsRole(m,r));
 const chips=roles.map(id=>{
  const held=resolveRole(id)?.id===m.id;
  return button('mc:inspect:'+id,esc(roleTitle(id)),'mc-pill '+(held?centerAuto(id)?'auto':'held':''),!!V.target,roleTitle(id)+(held?centerAuto(id)?' · 自动选择':' · 已指定':' · 可分配'));
 }).join('');
 return '<div class="mc-product">'+logo(getProvider(m.provider),20)+'<h2>'+esc(m.title)+'</h2></div>'+
  '<p class="mc-selector">'+esc(centerName(m))+'</p><div class="mc-badges">'+
  [kindLabel(m),m.efforts.length?'推理':'',m.image?'视觉':'',m.tools?'工具':''].filter(Boolean).map(t=>tag(t)).join('')+'</div>'+
  '<dl class="mc-facts">'+fact('上下文',m.capacity?nf(m.capacity):'未上报')+fact('压缩点',m.compact?nf(m.compact):'未上报')+
   fact('最大输出',m.maximum?nf(m.maximum):'未上报')+fact('价格 / 百万',price)+fact('速度',m.speed?'约 '+m.speed+' tokens/s':'未上报')+
   fact('智能度',m.intelligence??'未上报')+fact('输入',m.input?.map(id=>input[id]||esc(id)).join(' · ')||'未上报')+
   fact('原生工具',yes(m.tools))+fact('思考档位',m.efforts.map(effortText).join(' · ')||'不可调')+'</dl>'+
  (typeof contextOver==='function'&&contextOver(m)?note('当前上下文超出窗口，下一次发送前需先压缩。','warn','warning'):'')+
  (roles.length?heading('可分配角色')+'<div class="mc-assignments">'+chips+'</div>':'')+
  (m.desc?'<p class="mc-modelDesc">'+esc(m.desc)+'</p>':'');
}
const centerPolicy=w=>!!w.fallbackGrant&&!!w.enabledFallbacks&&!!value('retry.modelFallback',w);
function centerChainList(entry){
 const w=V.working,chain=centerChain(entry);
 const line=(item,i)=>{
  const m=centerModel(item.id),active=entry.index===i;
  const problem=centerBackupError({...entry,index:i},m,item.effort);
  return '<div class="mc-slot '+(active?'current':'')+'">'+
   button('mc:slot:'+i,'<span class="mc-number">'+(i+1)+'</span><span>'+esc(m?.label||m?.code||'不可用')+'</span><small>'+(problem?'已跳过':m?.efforts.length?centerEffort(item.effort):'')+'</small>','mc-slotLabel',false,'第 '+(i+1)+' 个备用 · '+centerName(m)+(problem?' · '+problem:''))+
   centerArrows('slotMove:'+i, i,chain.length)+button('mc:slotDelete:'+i,icon('line',14),'round',readOnly,'移除备用 '+(i+1))+'</div>';
 };
 return heading(entry.model?'模型备用链':'角色备用链',button('mc:add',icon('plus',13)+'添加','tiny ghost',readOnly||!centerCanAdd(entry)))+
  (chain.length?chain.map(line).join(''):'<small>还没有备用模型。</small>')+
  '<div class="mc-policy">'+toggle('mc:enable',centerPolicy(w),'允许按顺序回退',readOnly||!w.fallbackGrant)+'<span>允许按顺序回退</span></div>'+
  '<small>'+(!w.fallbackGrant?'当前工作区未授权回退。仅可查看或调整顺序。':centerPolicy(w)?'授权范围内依次尝试，跳过原模型及不可用项。':'已保留顺序，发生错误时不会切换。')+'</small>'+
  (entry.model?'<small class="mc-order">匹配顺序　指定模型 → 供应商 → 角色 → 默认</small>':'');
}
function centerArrows(action,index,n){
 const one=(direction,symbol,label,off)=>button('mc:'+action+':'+direction,icon(symbol,14),'round',off||readOnly,label);
 return one(-1,'up','上移',index<=0)+one(1,'down','下移',index<0||index===n-1);
}
function centerRolePreview(entry){
 const w=V.working,r=entry,m=centerRoleModel(r);
 if(r.type==='newRole'||r.type==='newChain'){
  return r.type==='newRole'?empty('新建角色','命名后选择用于该角色的对话模型。','sparkle'):empty('新建模型备用链','先选主模型，再选择保护范围和备用项。','mcBranch');
 }
 const name=r.type==='backup'?'备用 '+(r.index+1):r.model?centerChainName(r.key):roleTitle(r.key);
 const active=r.type==='role',auto=active&&centerAuto(r.key);
 const hint=active?'@'+esc(r.key)+'　·　'+(kinds[r.key]?'类型角色':'对话角色'):r.type==='backup'?esc(centerSelector(r))+' 的备用模型':r.key.endsWith('/*')?'供应商下的模型共用这条备用链':'仅适用于指定模型';
 const badge=r.type==='backup'?'备用':auto?'自动选择':'已指定';
 const option=m?'<div class="mc-target">'+logo(getProvider(m.provider),20)+text(esc(m.title),esc(m.selector||m.code)+' · '+badge)+'</div>':'';
 const controls=active?
  row('自动选择',toggle('mc:auto',auto,'自动选择',readOnly),auto?'由系统选择适用模型。':'取消指定后恢复自动选择。'):'';
 const problem=r.type==='backup'&&centerBackupError(r,m,r.item.effort);
 const level=m?.efforts?.length?row('思考档位',button('mc:thinking',centerEffort(active?w.roleLevels[r.key]:r.item?.effort)+icon('down',13),'tiny quiet',readOnly||!centerCanThink(r))):'';
 const cycle=active&&!kinds[r.key]?heading('角色轮换',button('mc:cycle',w.rotation.includes(r.key)?'退出':'加入','tiny ghost',readOnly))+
  (w.rotation.map((id,i)=>'<div class="mc-slot '+(r.key===id?'current':'')+'">'+button('mc:inspect:'+id,'<span class="mc-number">'+(i+1)+'</span><span>'+esc(roleTitle(id))+'</span>','mc-slotLabel')+centerArrows('cycleMove:'+i,i,w.rotation.length)+'</div>').join('')||'<small>暂无参与轮换的角色。</small>'):'';
 return '<h2>'+esc(name)+'</h2><p class="mc-selector">'+hint+'</p>'+
  (r.type==='chain'?'':option||note('没有可用模型，检查角色用途或供应商授权。','warn'))+
  (problem?note(esc(problem)+'，回退时将跳过此项。','warn','warning'):'')+
  (r.type!=='chain'?level+controls:'')+centerChainList(r)+cycle+
  (m?heading('模型规格')+centerFacts(m):'');
}
function centerDetails(){
 const m=centerSelected(),role=V.view==='roles';
 const content=role?centerRolePreview(centerEntry()):
  (m&&V.view==='all'&&!V.target?centerChart(m):'')+(m?centerFacts(m):empty('暂无规格','选择一个可用模型以查看详情。','chip'));
 requestAnimationFrame(centerPreviewOverflow);
 return '<div class="mc-frame">'+scroll(content,'mc-preview-'+(role?V.row:V.selected),'mc-preview')+
  '<div class="mc-scrollHint">'+button('mc:more','查看更多'+icon('down',13),'tiny',false,'向下滚动查看详情')+'</div></div>';
}
function modelCenter(){
 const scopes=centerScopes(),roles=V.view==='roles';
 const body=roles?centerRoleRows():centerModelRows();
 const main='<div class="mc-middle">'+centerTabs()+scroll(body,'mc-list-'+(roles?V.roleFilter:V.view+'-'+V.kind+'-'+(V.target?.type||'')),'mc-rows')+'</div>';
 return centerHeader(scopes)+'<div class="mc-body '+(V.infoOpen?'inspect ':'')+(roles?'roles':'catalog')+'">'+
  centerRail(scopes)+main+centerDetails()+'</div>'+centerFooter()+centerOverlay();
}
Object.assign(paths,{
 mcBranch:'M6 7v10M18 7v3q0 4-4 4h-3q-5 0-5 4M3 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M3 19a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
 mcReturn:'M5 4v7q0 5 5 5h9m-4-4 4 4-4 4',
 mcArrow:'M4 12h15m-6-6 6 6-6 6'
});
