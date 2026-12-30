"use strict";
let picker=null;
let caret=[0,0];
const overlayEl=()=>$('#popover');
const listFocus=()=>$('#popover .pointer-row.active');
const onMac=/(Mac|iPhone|iPad)/.test(navigator.platform);
const qty=(n,s='')=>n==null?'—':Number(n.toFixed(3)).toLocaleString('en-US',{maximumFractionDigits:3})+s;
const unitPrice=m=>m.cost?'$'+qty(m.cost.input)+'<span class="punc"> · </span>'+qty(m.cost.output):'—';
const roleCaption=id=>Object.hasOwn(roleNames,id)?roleNames[id]:id;
const nameOf=m=>m.label||m.title;
const normal=v=>(v||'').toLowerCase().trim();
const roleMatches=(id,text)=>normal(id+' '+roleCaption(id)).includes(normal(text));
function focusDraft(){
 const field=$('#draft');
 if(!field||V.page!=='home'||dialog)return;
 field.focus({preventScroll:true});
 field.setSelectionRange(...caret.map(n=>Math.min(n,field.value.length)));
}
function makePicker(type,extra={}){
 if((!picker||picker.type==='command')&&$('#draft'))caret=[$('#draft').selectionStart,$('#draft').selectionEnd];
 if(type!=='command')$('.mascot-frame')?.removeAttribute('style');
 if(type==='group'&&extra.mode==='switch'&&!S.presets.length&&!S.preset)extra.mode='empty';
 picker={type,needle:'',provider:'',focus:'',scope:'session',sessionScope:'session',touched:null,level:S.effort,...extra};
 renderPopup(true);
}
// In the session picker, cancelling a new candidate leaves the active model untouched.
// The SDK's onKeepThinking retains an explicit adjustment on the active model only.
function dismissPicker(focus=true){
 if(picker?.type==='models'&&picker.scope==='session'&&!isRoles()&&picker.touched===S.model&&picker.focus===S.model&&!readOnly){
   const level=projectedLevel(highlighted()?.model);
   if(level&&level!==S.effort&&available(modelBy(S.model))){
     S.effort=level;V.working.effort=level;store();
     closePicker(false);render();
     if(focus)focusDraft();
     return;
   }
 }
 closePicker(focus);
}
function closePicker(focus=true){
 endEffort();picker=null;overlayEl().innerHTML='';
 popupResize.disconnect();popupResize.observe($('#window'));
 $('#window').classList.remove('picking');$('.mascot-frame')?.removeAttribute('style');
 $('#draft')?.removeAttribute('aria-activedescendant');
 if(typeof studioDock==='function'&&V.page==='home'&&!dialog)$('#review').innerHTML=studioDock();
 if(focus)focusDraft();
}
function restorePopover(transition){
 if(V.page!=='home'){closePicker(false);return}
 if(!picker){overlayEl().innerHTML='';return}
 overlayEl().inert=!!dialog;
 if(!dialog)renderPopup(false);
}
function openQuick(scope='session',search=''){
 if(!S.accounts.length){move('login');return}
 const c=scope==='once'?liveChoice():{id:S.model,effort:S.effort};
 makePicker('models',{scope,sessionScope:scope,needle:search,focus:c.id,level:c.effort});
}
function showContextWarning(model,accept){
 confirmBox('当前内容超过新模型的窗口','已用 '+numText(S.used)+' 个 token，'+esc(nameOf(model))+' 最多容纳 '+numText(model.capacity)+' 个。下次发送前需要压缩上下文。','继续切换',accept);
}
function pickInScope(model,level,scope='session',role=null){
 if(readOnly){toast('只读窗口无法更改模型');return}
 if(!model||!available(model)){toast('该模型现在不可用，未改变选择');return}
 const effort=model.efforts.includes(level)?level:(model.efforts.includes(S.effort)?S.effort:model.effort);
 const apply=()=>{
   if(!available(model)){toast('授权发生变化，原选择已保留');return}
   if(scope==='once')oneTurn={id:model.id,effort};
   else if(scope==='task')S.taskModel=model.id;
   else {
    chooseForSession(model.id,effort);
    S.lastRole=role||null;
    S.history=[model.id,...S.history.filter(id=>id!==model.id)].slice(0,4);
   }
   V.working=clone(S);store();closePicker(false);render();focusDraft();
   const title=scope==='task'?'任务模型':scope==='once'?'仅本轮':role?'当前会话 · '+roleCaption(role):'当前会话';
   recordDemo(title+'  ·  '+model.title);
   toast(title+'  ·  '+nameOf(model)+(scope!=='task'&&effort?'  ·  '+showLevel(effort):''));
 };
 if(scope!=='task'&&contextOver(model))showContextWarning(model,apply);else apply();
}
const pickerModels=()=>staticModels.filter(m=>m.kind==='chat'&&available(m));
const pickerProviders=()=>[...new Set(pickerModels().map(m=>m.provider))].sort();
const isRoles=()=>picker?.type==='models'&&picker.scope!=='task'&&picker.needle.startsWith('@');
function pickerItems(){
 const q=normal(picker.needle);
 if(picker.type==='command')return commandRows();
 if(picker.type==='group'){
  if(!['switch','list','delete'].includes(picker.mode))return [];
  const matches=groupOrder(S).filter(p=>normal(p.name).includes(q)).map(p=>({id:p.name,p}));
  if(S.preset&&picker.mode==='switch'&&(!q||'不使用预设 恢复配置 clear'.includes(q)))
    matches.push({id:'~',p:null});
  return matches;
 }
 if(isRoles())return quickRoles().filter(r=>roleMatches(r.id,q.slice(1)));
 const all=pickerModels().filter(m=>!picker.provider||m.provider===picker.provider);
 const query=q.split(':')[0];
 const {items,recent}=centerOrder(all,S);
 const find=items.filter(m=>normal(m.title+' '+m.provider+' '+m.code+' '+m.selector).includes(query));
 return find.map((m,i)=>({id:m.id,model:m,recent:!q&&i<recent}));
}
function highlighted(items=pickerItems()){
 return items.find(e=>e.id===picker.focus)||items[0];
}
function projectedLevel(m){
 if(!m?.efforts.length)return null;
 return m.efforts.includes(picker.level)?picker.level:m.clamped[picker.level]||m.effort||m.efforts[0];
}
function keyboardHint(keys){return '<kbd>'+esc(keys)+'</kbd>'}
function pickSearch(hint){
 return '<label class="pick-search">'+icon('search',17)+'<input id="pick-search" placeholder="'+esc(hint)+'" aria-label="'+esc(hint)+'" role="combobox" aria-controls="pick-list" aria-expanded="true" spellcheck="false" autocomplete="off" maxlength="128" value="'+esc(picker.needle)+'">'+
 (picker.needle?ib('pick:clear','close','清除搜索'):'')+'</label>';
}
function pickButton(e,label,cls='',title='',disabled=false){
 return button('pickrow:'+e.id,label,'pointer-row '+cls+(picker.focus===e.id?' active':''),disabled,title,
 'data-entry="'+esc(e.id)+'" id="pick-'+esc(e.id)+'" role="option" aria-selected="'+(picker.focus===e.id)+'" tabindex="-1"');
}
function slimHead(){
 const controls=picker.scope==='task'?'搜索任务模型…':picker.scope==='once'?'仅本轮 · 搜索模型，@ 查角色…':'搜索模型，@ 查角色…';
 return '<div class="pick-columns">'+pickSearch(controls)+
 '<span title="智能评分">智能</span><span title="每秒输出 token">t/s</span><span title="每百万 token 输入与输出价格">$/百万</span><i></i></div>';
}
function leftRail(){
 const task=picker.scope==='task';
 return '<div class="pick-rail">'+
 button('pick:task',icon('users',19),'rail-icon '+(task?'chosen':''),false,task?'回到主会话 · ⌥P':'切换任务模型 · ⌥P','aria-pressed="'+task+'"')+
 pickerProviders().map((p,i)=>button('providerPick:'+i,logo(getProvider(p),19),'rail-icon '+(p===picker.provider?'chosen':''),false,p+' · 再点显示全部','aria-pressed="'+(p===picker.provider)+'"')).join('')+
 '<div class="spacer"></div>'+(task?'':button('pick:effort',icon('memory',18),'rail-icon bottom-brain',false,'思考档位 · ← →'))+'</div>';
}
function modelLines(items){
 const active=picker.scope==='task'?(S.taskModel||S.model):picker.scope==='once'?oneTurn?.id||S.model:S.model;
 const hasRecent=items.filter(e=>e.recent).length;
 const section=(t,n)=>'<div class="pick-section"><span>'+esc(t)+'</span> <span>'+n+'</span></div>';
 return items.map((e,i)=>{
   const m=e.model;
   const recent=e.recent;
   const head=picker.needle?'':i===0&&recent?section('最近使用',hasRecent):i===hasRecent?section(picker.provider||'全部模型',items.length-hasRecent):'';
   const roles=allRoles(S).filter(r=>resolveRole(r,S)?.id===m.id).slice(0,2);
   const badge=roles.map(r=>'<span class="role-dash">'+esc(roleCaption(r))+'</span>').join('');
   return head+pickButton(e,'<span class="pick-name">'+logo(getProvider(m.provider),17)+'<b>'+esc(nameOf(m))+'</b>'+badge+'</span>'+
    '<span class="int">'+qty(m.intelligence)+'</span><span class="speed">'+(m.speed?'~'+qty(m.speed):'—')+'</span><span class="cost">'+unitPrice(m)+'</span>'+
    '<span class="now">'+(m.id===active?icon('tick',15):'')+'</span>','pick-grid'+(active===m.id?' live':''),m.selector+' · '+numText(m.capacity)+' token'+(active===m.id?' · 当前选择':''));
 }).join('');
}
function effortTrack(model){
 if(!model)return '';
 const level=projectedLevel(model);
 if(!level)return '<div class="effort-none">'+icon('line',16)+'该模型不提供思考档位<span>'+esc(model.selector)+'</span></div>';
 return '<div class="effort-shell"><div class="effort-track" role="slider" aria-label="思考强度" aria-orientation="horizontal" aria-valuemin="1" aria-valuemax="'+model.efforts.length+'" tabindex="0">'+
  '<div class="energy"><canvas aria-hidden="true"></canvas></div><div class="track-center">'+effortGlyph()+'<b></b><i>·</i><span>'+esc(model.selector)+'</span></div></div></div>';
}
function roleLines(items){
 return items.map(r=>pickButton(r,'<span class="role-alias">@'+esc(r.id)+'</span><span class="pick-name">'+logo(getProvider(r.model.provider),16)+'<b>'+esc(r.model.selector)+'</b></span>'+
 '<span class="shortcap">'+short(r.model.capacity)+'</span><span class="cost">'+unitPrice(r.model)+'</span>','quick-role',roleCaption(r.id)+' · '+r.model.title)).join('');
}

function frontierChart(selected){
 const candidates=pickerModels().filter(m=>m.frontier&&m.intelligence!=null&&(!picker.provider||picker.provider===m.provider));
 if(!candidates.length)return '';
 const providers=[...new Set(candidates.map(m=>m.provider))];
 const lx=n=>Math.log2(n);
 const int=Number.isFinite(selected?.intelligence)?selected.intelligence:null;
 const mx=candidates.map(m=>m.frontier.price),my=candidates.map(m=>m.intelligence);
 const xMin=Math.floor(lx(Math.min(...mx)))-.5,xMax=Math.ceil(lx(Math.max(...mx)))+.7;
 const mid=Math.round((Math.min(...my)+Math.max(...my))/2),size=Math.max(3,Math.ceil((Math.max(...my)-mid)*1.2));
 const py=n=>100*(.5-(n-mid)/(2*size)),px=x=>100*(lx(x)-xMin)/(xMax-xMin);
 const axis=[-1,0,1].map(k=>mid+k*Math.max(2,Math.round(size*.6)));
 const xTicks=Array.from({length:Math.ceil(xMax)-Math.ceil(xMin)},(_,i)=>2**(i+Math.ceil(xMin)));
 const grid=axis.map(n=>'<i class="tick-h" style="top:'+py(n)+'%"><span>'+n+'</span></i>').join('')+
 xTicks.map(n=>'<i class="tick-v" style="left:'+px(n)+'%"><span>$'+qty(n)+'</span></i>').join('');
 const marks=candidates.map((m,i)=>{
   const x=px(m.frontier.price),y=py(m.intelligence),live=m.id===selected?.id;
   return button('pickrow:'+m.id,'<i></i><span>'+esc(m.frontier.label)+'</span>','frontier-dot '+(live?'match ':'')+(x>68?'west ':'')+(y>62?'above':''),false,
    nameOf(m)+' · 智能 '+m.intelligence+' · 每百万 $'+qty(m.frontier.price),'data-entry="'+m.id+'" style="left:'+x+'%;top:'+y+'%" tabindex="-1"');
 }).join('');
 const hint=int!=null&&selected.frontier?'智能 '+int+'  ·  $'+qty(selected.frontier.price):'当前模型无评分';
 return '<aside class="pick-glass chart-card" aria-label="模型价格与智能评分"><div class="chart-heading"><strong>模型前沿</strong><span>'+hint+'</span></div>'+
  '<div class="graph-region" role="group" aria-label="横轴为每百万 token 的加权价格，纵轴为智能评分"><div class="chart-plot"><b>智能</b>'+
  grid+marks+'</div></div><div class="chart-foot">'+providers.map(p=>'<span><i></i>'+esc(p)+'</span>').join('')+'<div class="spacer"></div><span title="目录按输入与输出加权的价格，非实测开销">$/百万 token</span></div></aside>';
}
function quickPane(items){
 const roles=isRoles(),task=picker.scope==='task',m=highlighted(items)?.model;
 const noMatch=!pickerModels().length?'没有可用的会话模型':roles?'没有匹配的轮换角色':'没有匹配的模型';
 const lines=items.length?(roles?roleLines(items):modelLines(items)):
 '<div class="pick-empty">'+icon('search',23)+'<b>'+noMatch+'</b><span>'+(roles?'仅显示已指定模型的可用轮换角色':!pickerModels().length?'请先检查供应商授权':'试试模型名或供应商')+'</span>'+
 (!pickerModels().length?quiet('show:accounts','管理账号'):roles?quiet('studio:roles','管理角色'):quiet('pick:clear','清除搜索'))+'</div>';
 const main='<section class="pick-glass quick-card '+(roles?'alias-mode':'')+'" aria-label="'+(task?'任务模型':roles?'轮换角色':'快速选模')+'">'+(roles?'':leftRail())+
 '<div class="pick-main">'+(roles?'<div class="alias-head">'+pickSearch('@ 查找轮换角色')+'<span>上下文</span><span>$/百万</span></div>':slimHead())+
 '<div class="pick-items" id="pick-list" role="listbox" aria-label="选择结果">'+lines+'</div>'+
 (task?'<div class="task-note">'+icon('users',15)+'仅影响本会话后续子任务 <span>⌥P 返回主会话</span></div>':roles?'':effortTrack(m))+'</div></section>';
 return main+(roles||!items.length?'':frontierChart(m));
}
function groupPreview(p){
 const roles=p?.roles||S.baseRoles,levels=p?.roleLevels||{};
 const changed=r=>(S.roles[r]||'')!==(roles[r]||'')||(S.roleLevels[r]||'')!==(levels[r]||'');
 const all=[...new Set(['default',...Object.keys(roles),...Object.keys(S.roles)])];
 const diffs=all.filter(changed);
 const ids=['default',...all.filter(k=>k!=='default'&&changed(k)),...all.filter(k=>k!=='default'&&!changed(k))];
 const status=groupModelStatus(S,p);
 const rows=ids.map(id=>{
  const m=byModel(roles[id]);
  const old=byModel(S.roles[id]);
  const level=m?.efforts.length?showLevel(levels[id],'继承'):'—';
  const title=(changed(id)?'原来 '+(old?.title||'自动')+' · '+showLevel(S.roleLevels[id])+' → ':'')+(m?.title||'自动')+' · '+level;
  return '<div class="gp-row '+(changed(id)?'changed':'')+'" title="'+esc(title)+'"><span>'+esc(roleCaption(id))+'</span><b>'+(m?logo(getProvider(m.provider),14)+esc(nameOf(m)):'自动选择')+'</b><span>'+esc(level)+'</span></div>';
 }).join('');
 return '<aside class="pick-glass group-detail">'+button('pick:preview',icon('back',14)+'预设列表','gp-return',false,'返回预设列表')+
 '<div class="gp-head"><strong>'+esc(p?.name||'配置中的角色')+'</strong><span>'+(!p?'恢复配置':p.readOnly?'工作区 · 只读':'个人预设')+'</span></div>'+
 '<div class="gp-sub">默认思考 · '+showLevel(p?.effort||value('defaultThinkingLevel'),'默认')+
 '<div class="spacer"></div><span>'+(diffs.length?diffs.length+' 项变化':'与当前角色一致')+'</span></div>'+
 '<div class="gp-rows">'+rows+'</div><div class="gp-foot '+(status.error?'warn':'')+'">'+icon(status.error?'warning':'info',14)+(status.error||'轮换顺序与备用链保持不变')+'</div></aside>';
}
function groupForm(){
 const save=picker.mode==='save';
 const same=S.presets.find(p=>p.name===picker.name),valid=groupNameOK(picker.name);
 const info=same?.readOnly?'工作区预设只读，请使用其他名称':same?'已有同名预设，保存前将请你确认覆盖':!valid&&picker.name?'以英文字母开头，仅限字母、数字、- 和 _':'保存当前角色模型和默认思考档位，不含备用链。';
 const panel=save?'<label class="save-label">预设名称<input id="group-name" autocomplete="off" spellcheck="false" placeholder="例如 Focus" maxlength="64" value="'+esc(picker.name)+'"></label>'+
 '<p class="save-hint '+(same?.readOnly||!valid&&picker.name?'warn':'')+'">'+esc(info)+'</p>':
 '<div class="pick-empty">'+icon('layers',26)+'<b>还没有模型预设</b><span>先保存常用的角色组合，之后可以一键切换。</span><code>/modelpreset save &lt;name&gt;</code></div>';
 return '<section class="pick-glass gp-form"><div class="gp-title">'+icon('layers',17)+'<strong>'+(save?'保存模型预设':'模型预设')+'</strong><div class="spacer"></div>'+ib('pick:close','close','关闭')+'</div>'+panel+
 '<div class="gp-actions">'+quiet('pick:back',save?'取消':'关闭')+'<div class="spacer"></div>'+
 (save?b('pick:save',same?'覆盖预设…':'保存预设',readOnly||!!same?.readOnly||!valid):b('pick:create','保存当前组合',readOnly))+'</div></section>';
}
function groupPane(items){
 if(['save','empty'].includes(picker.mode))return groupForm();
 const e=highlighted(items),p=e?.p;
 const remove=picker.mode==='delete',list=picker.mode==='list';
 const locked=remove&&(!p||p.readOnly);
 const rows=items.length?items.map(e=>{
  const p=e.p,m=byModel((p?.roles||S.baseRoles).default),active=p?p.name===groupCurrent(S):!S.preset;
  return pickButton(e,'<span class="group-glyph">'+icon(p?'layers':'reset',18)+'</span><span class="grp-desc"><b>'+esc(groupLabel(p?.name))+'</b><small>'+
   esc(m?.title||'自动选择')+(p?' · '+Object.keys(p.roles).length+' 个角色':' · 恢复配置')+'</small></span><div class="spacer"></div>'+
   (p?.readOnly?icon('lock',13):'')+(active?'<span class="now">'+icon('tick',16)+'</span>':''),'grp-row',p?.name||'恢复配置');
 }).join(''):'<div class="pick-empty">'+icon('search',20)+'<b>没有匹配的预设</b>'+quiet('pick:clear','清除搜索')+'</div>';
 return '<section class="pick-glass group-main"><div class="gp-title">'+icon('layers',17)+'<strong>'+(remove?'删除预设':list?'已保存的预设':'切换模型预设')+'</strong><div class="spacer"></div>'+
 '<code>/modelpreset</code>'+ib('pick:close','close','关闭')+'</div><div class="gp-query">'+pickSearch('按名称搜索…')+'</div>'+
 '<div class="pick-items" id="pick-list" role="listbox" aria-label="预设列表">'+rows+'</div><div class="gp-actions">'+
 (remove?quiet('pick:back','取消'):button('pick:create',icon('plus',14)+'另存为','tiny',readOnly,'保存当前角色组合')+button('pick:remove',icon('trash',15),'round',readOnly||!p||p.readOnly,p?.readOnly?'工作区预设为只读':'删除所选预设'))+
 '<div class="spacer"></div>'+button('pick:preview',icon('eye',16),'gp-detail-button',!e,'检查角色差异')+b('pick:apply',remove?'删除…':!p&&e?'恢复配置':'切换',!e||readOnly||locked||(!remove&&!!groupModelStatus(S,p).error))+'</div></section>'+
 (e?groupPreview(p):'');
}

function positionPopup(){
 const pop=$('.anchored');
 if(!pop||!picker)return;
 const bounds=$('#window').getBoundingClientRect(),compose=$('.composer').getBoundingClientRect();
 const anchor=$(picker.type==='group'?'.presetTrigger':picker.type==='models'?'.composebar .model':'#draft')||$('.composer');
 const chart=!!$('.chart-card'),group=picker.type==='group',detail=!!$('.group-detail'),cmd=picker.type==='command';
 const room=bounds.width-24;
 const primary=Math.min(room,group?(detail?344:369):cmd?Math.round(compose.width):isRoles()?493:536);
 const target=anchor.getBoundingClientRect();
 const desired=chart?419:detail?363:0,minimum=detail?257:298;
 const align=cmd?compose.left:group?target.left:Math.min(target.left,compose.left+1);
 const sidemax=bounds.right-18-align-primary-10;
 const side=desired&&room-primary>=minimum+10?Math.max(minimum,Math.min(desired,sidemax)):0;
 const w=primary+(side?side+10:0);
 const left=cmd?compose.left-bounds.left:Math.max(12,Math.min(align-bounds.left,room+8-w));
 const gap=cmd?6:8;
 const below=bounds.bottom-compose.bottom-52,above=compose.top-bounds.top-(cmd?52:18);
 const height=group?(detail?350:picker.mode==='empty'?253:215):cmd?Math.min(214,16+pickerItems().length*32):isRoles()?Math.min(311,Math.max(134,60+pickerItems().length*37)):343;
 const upper=cmd||(!$('.welcome')&&above>below)||(below<144&&above>below&&above>158);
 const availableY=upper?above:below;
 let h=Math.min(height,Math.max(cmd?47:118,availableY));
 if(cmd){
  const logo=$('.mascot-frame')?Math.min(76,Math.max(0,above-49)):0;
  h=Math.min(height,16+Math.max(1,Math.floor((above-logo-16)/32))*32);
 }
 if(!group&&!cmd&&!isRoles()&&h<330&&h>260&&pickerItems().length>3)pop.style.setProperty('--row-h',Math.floor((h-150)/5)+'px');
 else pop.style.removeProperty('--row-h');
 if(group&&detail&&picker.preview&&!side)pop.classList.add('previewing');
 else pop.classList.remove('previewing');
 Object.assign(pop.style,{left:left+'px',width:w+'px',height:h+'px',top:(upper?compose.top-bounds.top-gap-h:compose.bottom-bounds.top+gap)+'px'});
 pop.style.setProperty('--main-w',primary+'px');
 pop.classList.toggle('above',upper);pop.classList.toggle('no-side',!side);
 if(cmd&&$('.mascot-frame')){
   const space=Math.max(0,compose.top-bounds.top-h-61);
   const frame=$('.mascot-frame');
   frame.style.setProperty('--room',space+'px');
   const clearance=compose.top-frame.getBoundingClientRect().bottom;
   frame.style.setProperty('--raise',Math.max(0,h+13-clearance)+'px');
 }
 pop.classList.toggle('compressed',h<256);pop.classList.toggle('very-low',h<198);
 pop.classList.toggle('small',primary<485);pop.classList.toggle('mini',primary<394);
}
function ariaFocus(){
 const input=$('#pick-search')||(picker?.type==='command'&&$('#draft'));
 const row=listFocus();
 if(input&&row)input.setAttribute('aria-activedescendant',row.id);
 else if(input)input.removeAttribute('aria-activedescendant');
}
function renderPopup(fresh=false,keep=false){
 if(!picker||dialog)return;
 if(fresh)$('#review').innerHTML=studioDock();
 const items=pickerItems(),selected=highlighted(items);
 const host=overlayEl(),prior=document.activeElement;
 const pos=prior?.tagName==='INPUT'?[prior.selectionStart,prior.selectionEnd]:null;
 const top=keep?$('#pick-list')?.scrollTop||0:0;
 picker.focus=selected?.id||'';
 const html=picker.type==='models'?quickPane(items):picker.type==='group'?groupPane(items):commandPane(items);
 $('#window').classList.add('picking');
 $('#window').dataset.popup=picker.type;
 host.inert=false;
 popupResize.disconnect();popupResize.observe($('#window'));popupResize.observe($('.composer'));
 host.innerHTML='<div class="anchored '+(fresh?'reveal':'')+'" role="dialog" aria-label="'+({models:'快速切换模型',group:'模型预设',command:'本地命令'})[picker.type]+'">'+html+'</div>';
 positionPopup();
 if($('#pick-list'))$('#pick-list').scrollTop=top;
 const control=$('#pick-search')||$('#group-name');
 if(picker.type!=='models')endEffort();
 if(picker.type==='models'){
   for(const node of host.querySelectorAll('[title]'))node.removeAttribute('title');
   bindEffort();
 }
 if(control){
   control.focus({preventScroll:true});
   if(!fresh&&pos&&prior.id===control.id)control.setSelectionRange(...pos);else control.setSelectionRange(control.value.length,control.value.length);
 }else if(picker.type!=='command')$('#popover button.primary')?.focus({preventScroll:true});
 ariaFocus();
 if(!keep)listFocus()?.scrollIntoView({block:'nearest'});
}
function focusCandidate(id,scroll=false){
 if(!picker||id===picker.focus||!id)return;
 const items=pickerItems(),next=items.find(e=>e.id===id);
 if(!next)return;
 picker.focus=id;
 $$('#popover .pointer-row').forEach(e=>{
  e.classList.toggle('active',e.dataset.entry===id);
  e.setAttribute('aria-selected',String(e.dataset.entry===id));
 });
 if(picker.type==='models'&&!isRoles()){
   const slot=$('.effort-shell,.effort-none');
   if(slot){slot.outerHTML=effortTrack(next.model);bindEffort()}
   $$('.chart-card .frontier-dot').forEach(e=>e.classList.toggle('match',e.dataset.entry===id));
   const label=$('.chart-heading span');
   if(label)label.textContent=next.model.frontier?'智能 '+next.model.intelligence+'  ·  $'+qty(next.model.frontier.price):'当前模型无评分';
 }else if(picker.type==='group'){
  const panel=$('.group-detail');
  if(panel){panel.outerHTML=groupPreview(next.p);if(picker.preview)$('.gp-return')?.focus({preventScroll:true})}
  const buttons=$('.group-main .gp-actions');
  const off=picker.mode==='delete'?!!next.p?.readOnly:!!groupModelStatus(S,next.p).error;
  if(buttons){
   const del=$('[data-act="pick:remove"]',buttons);
   if(del){del.disabled=readOnly||!next.p||!!next.p.readOnly;del.title=next.p?.readOnly?'工作区预设为只读':'删除所选预设'}
   const primary=$('.primary',buttons);
   primary.disabled=readOnly||off;
   primary.textContent=picker.mode==='delete'?'删除…':next.p?'切换':'恢复配置';
  }
 }
 ariaFocus();
 if(scroll)listFocus()?.scrollIntoView({block:'nearest'});
}
function setProvider(provider){
 picker.provider=provider||'';
 picker.focus=(picker.scope==='task'?S.taskModel:picker.scope==='once'?liveChoice().id:S.model)||'';
 renderPopup();
}
function flipTask(){
 if(!picker||picker.type!=='models')return;
 picker.scope=picker.scope==='task'?picker.sessionScope:'task';
 picker.needle='';picker.provider='';picker.focus=picker.scope==='task'?(S.taskModel||S.model):picker.scope==='once'?liveChoice().id:S.model;
 renderPopup();
}
function setEffort(index){
 const m=highlighted()?.model;
 if(!m?.efforts.length||picker.scope==='task'||isRoles())return;
 const level=m.efforts[Math.min(Math.max(0,index),m.efforts.length-1)];
 if(level===projectedLevel(m))return;
 picker.level=level;
 picker.touched=m.id;
 refreshEffort(m);
}
function acceptPick(id=picker?.focus){
 if(!picker)return;
 if(picker.type==='group'&&picker.mode==='save')return requestSave(picker.name);
 const entry=pickerItems().find(r=>r.id===id);
 if(!entry)return;
 if(picker.type==='command')return acceptCommand(entry);
 if(picker.type==='models'){
  const roles=isRoles();
  return pickInScope(entry.model,roles?entry.level:projectedLevel(entry.model),picker.scope,roles?entry.id:null);
 }
 if(picker.mode==='delete')return requestDelete(entry.p?.name);
 return useGroup(entry.p?.name||'');
}
function pickAction(id,key){
 if(id==='quick'||id==='groups'){
   if(picker?.type===(id==='quick'?'models':'group'))dismissPicker();
   else if(id==='quick')openQuick();else showGroupPicker();
   return true;
 }
 if(!picker)return false;
 if(id==='pickrow'){
   if(picker.type==='models'&&picker.focus!==key){
     focusCandidate(key,true);
     $('#pick-search')?.focus({preventScroll:true});
   }else acceptPick(key);
   return true;
 }
 if(id==='providerPick'){const p=pickerProviders()[+key];setProvider(picker.provider===p?'':p);return true}
 if(id!=='pick')return false;
 switch(key){
 case 'clear':picker.needle='';picker.focus='';renderPopup();break;
 case 'close':dismissPicker();break;
 case 'task':flipTask();break;
 case 'effort':{const m=highlighted()?.model;const len=m?.efforts.length;if(len)setEffort((m.efforts.indexOf(projectedLevel(m))+1)%len);break}
 case 'preview':picker.preview=!picker.preview;positionPopup();if(picker.preview)$('.gp-return')?.focus({preventScroll:true});else $('#pick-search')?.focus({preventScroll:true});break;
 case 'apply':case 'save':acceptPick();break;
 case 'create':showGroupPicker('save');break;
 case 'back':if(picker.mode==='delete'||picker.mode==='save')showGroupPicker();else closePicker();break;
 case 'remove':if(highlighted()?.p)requestDelete(highlighted().p.name);break;
 }
 return true;
}
function pickerKey(e){
 if(!picker)return false;
 const key=e.key;
 if(effortDragging())return true;
 if(key==='Escape'){
  if(picker.preview){picker.preview=false;positionPopup();$('#pick-search')?.focus({preventScroll:true});return true}
  if(picker.needle&&picker.type!=='command'){
   picker.needle='';
   if(picker.type==='group')picker.focus=S.preset;
   else if(!pickerItems().some(item=>item.id===picker.focus))picker.focus=S.model;
   renderPopup();
  }
  else if(picker.type==='command')closePicker(false);
  else dismissPicker();
  return true;
 }
 if(e.ctrlKey||e.altKey||e.metaKey)return false;
 if(key==='Enter'&&!e.shiftKey){
   if(e.target.tagName==='BUTTON'&&e.target.closest('#popover'))return false;
   if(!e.repeat){
     if(picker.preview){picker.preview=false;positionPopup();$('#pick-search')?.focus({preventScroll:true});return true}
     if(picker.type==='command'&&!picker.keyboard){
      if(!runLocalCommand()&&highlighted())acceptPick();
     }else acceptPick();
   }
   return true;
 }
 if(key==='Tab'){
   if(picker.type==='models'&&!isRoles()){
    const p=['',...pickerProviders()];setProvider(p[(p.indexOf(picker.provider)+(e.shiftKey?-1:1)+p.length)%p.length]);return true;
   }
   if(picker.type==='command'){completeCommand();return true}
 }
 if(['ArrowUp','ArrowDown','PageUp','PageDown'].includes(key)){
   const items=pickerItems(),index=items.findIndex(e=>e.id===picker.focus),delta=key.endsWith('Up')?-1:1;
   const i=(index+delta*(key.startsWith('Page')?Math.min(5,items.length-1):1)+items.length)%items.length;
   if(items[i]){
    picker.keyboard=true;
    focusCandidate(items[i].id,true);
   }
   return true;
 }
 if(['ArrowLeft','ArrowRight'].includes(key)&&picker.type==='models'&&picker.scope!=='task'&&!isRoles()){
  const m=highlighted()?.model;if(!m?.efforts.length)return false;
  setEffort(m.efforts.indexOf(projectedLevel(m))+(key==='ArrowLeft'?-1:1));return true;
 }
 return false;
}
function pickerInput(e){
 if(!picker||e.isComposing)return;
 if(e.target.id==='pick-search'){
  picker.needle=e.target.value;
  picker.focus='';renderPopup();
 }
 if(e.target.id==='group-name'){picker.name=e.target.value;renderPopup()}
}
document.addEventListener('input',pickerInput);
document.addEventListener('compositionend',e=>{
 if(e.target.id==='draft'){draft=e.target.value;slashDraft()}else pickerInput(e);
});
document.addEventListener('pointermove',e=>{
 if(!picker||picker.type==='models'||dialog||picker.preview||e.pointerType==='touch'||e.buttons)return;
 const r=e.target.closest('#popover [data-entry]');
 if(r)focusCandidate(r.dataset.entry);
});
document.addEventListener('pointerdown',e=>{
 if(picker&&!dialog&&!e.target.closest('#popover,#alerts,#review,#cases,.model,.presetTrigger')&&!(picker.type==='command'&&e.target.id==='draft'))dismissPicker(false);
});
window.addEventListener('resize',positionPopup);
const popupResize=new ResizeObserver(()=>positionPopup());
popupResize.observe($('#window'));
$('#shell').addEventListener('transitionend',e=>{if(e.propertyName==='grid-template-columns')positionPopup()});
