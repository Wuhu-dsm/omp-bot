"use strict";
const cfgWords={
 'always-ask':'逐次确认', 'always-ask-cached':'询问并记住', 'one-at-a-time':'逐个处理', 'after-gap':'间隔后重复',
 always:'始终',never:'从不',on:'开启',none:'无',true:'开启',false:'关闭',manual:'手动',local:'本机',all:'全部',
 inherit:'继承',enabled:'启用',disabled:'关闭',steer:'插话',aside:'侧问',discard:'丢弃',keep:'保留',once:'仅一次',
 unset:'未指定',yolo:'无需确认',write:'写入时询问',notify:'通知',assistant:'助手',idle:'空闲时',inline:'行内',default:'默认',
 global:'全局',fallback:'备用',capped:'受限',blob:'数据块',catalog:'目录',branches:'分支',centered:'居中',classic:'经典',
 collapsed:'折叠',detailed:'详细',embedded:'内嵌',fork:'分支',full:'完整',generic:'通用',handoff:'交接',immediate:'立即',
 lite:'精简',mechanical:'机械',med:'中',mid:'中',patch:'补丁',prompt:'询问',raster:'位图',rebuild:'重建',
 repo:'仓库',rewind:'回退',session:'会话',sloppy:'宽松',stable:'稳定',standard:'标准',summary:'摘要',any:'任意',
 '5m':'5 分钟', 'powerline-thin':'细分隔线', 'nf+emoji':'图标与表情'
};
function friendly(x){return x===undefined?'未公开':String(cfgWords[x]??levels[x]??terms[x]??x)}
function cfgText(s,v){
 if(v===undefined)return '未公开';
 if(s.sdk.kind==='number'){
  if(v===-1)return '默认';
  if(s.path==='compaction.thresholdPercent')return v+'%';
  if(s.path==='compaction.thresholdTokens')return nf(v)+' 词元';
 }
 return friendly(v);
}
function itemChoices(s){
 const {choices=[],kind}=s.sdk;
 return choices.map(raw=>[raw,raw==='default'?'默认':cfgText(s,kind==='number'?Number(raw):raw)]);
}
function cfgSectionName(record){
 if(record.reason==='terminal-only')return '仅终端';
 return cfgRoutes[record.access];
}
function cfgExplanation(m){
 if(m.access==='policy')return '上层策略决定实际结果，本机不能放宽。';
 if(m.access==='dedicated')return '只能在相应的专用入口管理。这里不显示凭据。';
 if(m.access==='file')return '通过配置文件管理，此处只显示标识和来源。';
 if(m.reason==='terminal-only')return '仅适用于终端，不改变 macOS 窗口。';
 if(m.reason==='not-authorized')return '当前桌面环境未启用此项。';
 return m.access==='setting'?'仅在本机当前配置中覆盖，不改写项目和用户配置。':'只能查看当前设置。';
}
function cfgJump(id){
 if(id.startsWith('tools.approval'))return button('section:access:trust','查看工具权限 '+icon('right',13),'tiny ghost');
 if(['modelRoles','modelPreset','modelPresets','cycleOrder'].includes(id))return button('openHub:roles','角色与预设 '+icon('right',13),'tiny ghost');
 if(id==='secrets.enabled')return button('section:access:secret','命名密钥 '+icon('right',13),'tiny ghost');
 if(id==='auth.accountPolicies'||id==='auth.unpausedProviders')return button('section:accounts','查看账号 '+icon('right',13),'tiny ghost');
 if(id==='retry.fallbackChains')return button('section:models:policy','查看备用方案 '+icon('right',13),'tiny ghost');
 return '';
}
function cfgDetail(s,m){
 const p=s.path,live=cfgProjection(s,S),pending=cfgChanged(p);
 const pairs=[['设置标识','<code>'+esc(p)+'</code>'],['配置来源',esc(cfgNames[live.source])]];
 if(live.initial!==undefined)pairs.push(['默认值',esc(cfgText(s,live.initial))]);
 if(live.configured!==undefined)pairs.push(['已配置',esc(cfgText(s,live.configured))]);
 if(live.effective!==undefined)pairs.push(['实际生效',esc(cfgText(s,live.effective))]);
 if(pending)pairs.push(['待应用',esc(cfgText(s,m.effective))+' · '+cfgNames[m.source]]);
 if(m.reload==='next')pairs.push(['生效时间',m.consumer==='aside'?'下次发送时':p==='defaultThinkingLevel'?'新会话未指定档位时':'下次使用时']);
 return '<div class="details cfgDetail"><dl>'+pairs.map(([label,v])=>'<div><dt>'+label+'</dt><dd>'+v+'</dd></div>').join('')+
 '</dl><div class="cfgWhy">'+cfgExplanation(m)+cfgJump(p)+'</div></div>';
}
function itemRow(s){
 const w=V.working,p=s.path,m=cfgProjection(s,w),editable=m.access==='setting';
 const open=V.expanded===p,changed=cfgChanged(p),v=m.configured,stored=cfgStored(w,p);
 let control='';
 if(editable){
  const val=m.kind==='number'&&v===-1&&m.choices?.includes('default')?'default':v;
  control=(m.kind==='boolean'?toggle('bool:'+p,v,s.title,readOnly):select('setting:'+p,itemChoices(s),val,s.title,readOnly))+
   resetButton('resetItem:'+p,stored,'移除此项本机覆盖');
 }else{
  const state=m.effective===undefined?'':'<span class="cfgLive">'+esc(cfgText(s,m.effective))+'</span>';
  control=state+tag(cfgSectionName(m));
 }
 const marker=changed?tag('待应用','warm'):stored?tag('本机覆盖','accent'):m.source==='project'?tag('项目配置'):'';
 const label=button('detail:'+p,text(esc(s.title)+(marker?' '+marker:''),esc(s.hint)),'itemlabel',false,'','aria-expanded="'+open+'"');
 return '<div class="item cfgItem" data-path="'+esc(p)+'"><div class="row">'+label+'<div class="cfgControl">'+control+
 ib('detail:'+p,open?'up':'info',open?'收起详情':'查看来源与生效时间')+'</div></div>'+(open?cfgDetail(s,m):'')+'</div>';
}
function cfgTrust(){
 const w=V.working,applied=cfgAllRules(w),live=cfgAllRules(S);
 const personal=configSnapshot.personal.map(id=>'「'+esc(byPath.get(id).title)+'」').join('、');
 const controls=configSnapshot.rules.map(({tool,effective})=>{
  const inherited=w.restrictions?.[tool]||'inherit',changed=inherited!==(cfgBase().restrictions?.[tool]||'inherit');
  const limited=(tool==='grep'||tool==='glob')&&applied.read!=='inherit';
  const explanation=effective==='deny'?'上层已拒绝，无法在本机开启。':effective==='prompt'?'上层要求逐次确认。':
   limited?'还要遵守读取文件的限制。':'沿用项目的审批要求。';
  const opts=[['inherit','继承'],...(effective==='inherit'?[['prompt','逐次确认']]:[]),['deny','拒绝']];
  const control=effective==='deny'?tag('策略锁定'):select('cfgRule:'+tool,opts,inherited,cfgTools[tool]+'的本机限制',readOnly)+
   resetButton('cfgRuleReset:'+tool,inherited!=='inherit','移除此项本机限制');
  const label=rule=>rule==='inherit'?'按项目审批':cfgRules[rule];
  const outcome=label(live[tool])+(live[tool]!==applied[tool]?' → '+label(applied[tool])+'（待应用）':'');
  return row(cfgTools[tool]+(changed?' '+tag('待应用','warm'):''),'<div class="cfgControl">'+control+'</div>',
   '<code>'+esc(tool)+'</code> · '+explanation+'<br>实际限制 · '+esc(outcome),'cfgRule');
 }).join('');
 return heading('小岛手记',tag('仅限已授权项目'))+
 block(row('工具审批',tag('逐次确认','accent'),'每次按当前会话和具体调用确认。不能在这里授予目录、网络或额外工具权限。'))+
 heading('工具限制','项目授权与本机限制共同生效')+block(controls)+
 note('移除本机限制会恢复项目原有规则。读取限制同时适用于文件名和内容搜索。','','shield')+
 heading('其他环境')+block(row('个人对话',tag('工具关闭'),'不使用项目授权。个人模式下，运行设置只能调整'+personal+'。'));
}
function cfgLayers(){
 const m=cfgProjection(byPath.get('defaultThinkingLevel'));
 const owned=settings.filter(s=>s.sdk.access==='setting'&&(cfgStored(V.working,s.path)||cfgChanged(s.path)));
 return heading('配置来源',tag('只读'))+block(
 row('本机覆盖',tag(owned.length+' 项'),'保存在当前隔离配置中。还原时重新采用下层提供的值。')+
 row('项目配置',tag('项目内'),'只有获准的设置可以生效，不能写入用户配置或授权新工具。')+
 row('用户配置',tag('当前用户'),'由本机授权方提供。这里不显示文件路径或凭据。')+
 row('SDK 默认值',tag('内置'),'没有覆盖时使用的默认值。'))+
 heading('本机覆盖')+(owned.length?block(owned.map(s=>gate(s)
  ?card('locate:'+s.path,esc(s.title),esc(s.path),icon('sliders'),tag(cfgText(s,cfgProjection(s).configured))+icon('right',14))
  :row(esc(s.title),tag('条件未满足'),'将「默认思考档位」设为自动后可查看和还原。')).join('')):block(row('未设置本机覆盖',quiet('section:omp','查看设置…'),'更改运行设置后可在这里逐项检查。')))+
 heading('会话中的思考档位')+block(row('当前会话',tag(effortText(V.working.effort)),'模型选择与会话档位由模型中心管理。')+
 card('locate:defaultThinkingLevel','默认思考档位','新会话优先使用模型自己的默认档位。',icon('chip'),tag(cfgNames[m.source]+' · '+friendly(m.configured))+icon('right',14)))+
 note('上层授权始终有效。设置详情中会分别列出已配置的值和实际生效的值。');
}
function cfgPaths(){
 const map={dedicated:'专用入口',policy:'策略控制',file:'配置文件',readonly:'只读状态'};
 const list=privatePaths.filter(p=>match(p.id,map[p.access])&&(V.filter==='all'||p.access===V.filter));
 return '<div class="pathsearch cfgFind">'+search('搜索配置标识',V.q)+select('filter',[['all','全部方式'],...Object.entries(map)],V.filter,'管理方式')+'</div>'+
 heading('内部配置',list.length+' / '+privatePaths.length)+
 (list.length?block(list.map(p=>row('<code>'+esc(p.id)+'</code>',cfgJump(p.id)||tag(map[p.access]),p.secret?'敏感值始终隐藏。':cfgNames[p.source]+' · '+map[p.access],'cfgPath')).join('')):empty('没有匹配的配置','试试其他标识或管理方式。'))+
 note('这里只列出内部标识，不显示配置文件内容或存储位置。','','lock');
}
function cfgSecrets(){
 const list=cfgAliases.map(a=>{
  const has=cfgHas(a),changed=has!==cfgHas(a,cfgBase()),stored=cfgHas(a,S);
  const controls=a.manage?button('cfgSecret:'+a.title+':'+(has?'remove':'add'),has?'移除':'添加','tiny quiet',readOnly||!has&&!a.available):'';
  const delegate=a.delegate?button('cfgSecret:'+a.title+':delegate','委托…','tiny quiet',readOnly||!has||!stored):'';
  const label=changed?(has?'待添加':'待移除'):has?'已添加':'未添加';
  const scope=a.delegate?(a.manage?'可管理和委托':'仅可委托'):'仅可管理';
  return row('<code>'+esc(a.title)+'</code> '+tag(label,changed?'warm':''),'<div class="cfgControl">'+controls+delegate+'</div>',scope+
   (has&&!stored&&a.delegate?' · 应用后可委托':'')+(V.delegated===a.title?' · 正在预览会话引用':''),'cfgPath');
 }).join('');
 return heading('已批准的名称',tag('离线示例'))+block(list)+
 note('管理和委托分别授权。只能添加已批准来源中的名称。委托需单独确认，仅演示当前会话引用，不读取或存储密钥。','','lock')+
 (V.delegated?heading('引用预览')+block(row('已保护的输入',tag('仅占位符'),'显式插入后，模型只能看到占位符。切换会话、撤销权限或断线会使委托失效。')):'')+
 heading('登录凭据')+block(card('section:accounts','供应商与账号','登录身份独立管理，不向项目委托账号凭据。',icon('users'),icon('right',14)));
}
function accessContent(){
 const tabs=[['trust','工具权限'],['layers','配置来源'],['paths','内部标识'],['secret','命名密钥']];
 return '<div class="toolsline compact cfgTabs">'+seg('sub',tabs,V.tab)+'</div>'+
 ({layers:cfgLayers,paths:cfgPaths,secret:cfgSecrets,trust:cfgTrust}[V.tab]||cfgTrust)();
}
function lookEditor(){
 const l=V.working.look,on=(k,n)=>toggle('look:'+k,l[k],n,readOnly);
 const style='<div class="segments">'+[['system','跟随系统'],['light','浅色'],['dark','深色']].map(([id,n])=>
  button('appearanceStyle:'+id,n,id===l.style?'chosen':'',readOnly,'','aria-pressed="'+(id===l.style)+'"')).join('')+'</div>';
 const samples='<div class="scenes" data-scroll="scenery">'+themes.map(([id,n,mode])=>button('scene:'+id,'<img alt="" src="../../../assets/desktop/previews/'+id+'.webp"><span>'+n+'</span>'+(sceneId(l)===id?icon('checkCircle',17):''),sceneId(l)===id?'scene picked':'scene',readOnly,n+' · '+(mode==='dark'?'深色':'浅色'),'aria-pressed="'+(sceneId(l)===id)+'"')).join('')+'</div>';
 return heading('窗口')+block(
 nativeRow('外观模式','更改后即时预览主窗口。',style,'style')+
 nativeRow('风景背景','关闭后使用纯色背景，重新开启时保留选择。',on('scenery','风景背景'),'scenery')+
 (l.scenery?samples:'')+
 nativeRow('界面动效','关闭后减少窗口中的过渡和场景动画。',on('motion','界面动效'),'motion')+
 nativeRow('降低透明度','用实色替代窗口和面板的玻璃材质。',on('opaque','降低透明度'),'opaque'))+
 heading('字体与字号')+block(
 nativeRow('聊天字体','用于消息正文和输入框。',select('look:font',[['system','系统字体'],['geist','Geist'],['mono','Ioskeley Mono']],l.font,'聊天字体',readOnly),'font')+
 nativeRow('字号','13 至 19 磅，拖动滑块实时预览。','<div class="fontslider"><input type="range" min="13" max="19" step="1" value="'+l.size+'" data-field="look:size" aria-label="字号" '+(readOnly?'disabled':'')+'><output>'+l.size+' 磅</output></div>','size')+
 '<div class="fontsample">今天想做点什么？<br>catboy · ABC 012345</div>')+
 heading('底部状态栏')+block(nativeRow('上下文窗口','在输入框发送键旁显示上下文用量。',on('meter','上下文窗口'),'meter')+nativeRow('内存用量','分别显示客户端和宿主的内存用量。',on('memory','内存用量'),'memory'));
}
function shortcuts(){
 const w=V.working,changed=Object.keys(w.keys).filter(k=>w.keys[k]!==defaultKeys[k]);
 const list=Object.entries(w.keys).filter(([k])=>Object.hasOwn(defaultKeys,k)).filter(([k])=>V.tab!=='changed'||changed.includes(k));
 return heading('输入框')+block(nativeRow('发送按键','Shift ↩ 始终换行。',select('look:submit',[['return','回车 ↩'],['cmd','⌘ ↩']],w.look.submit,'发送按键',readOnly),'submit'))+
 heading('快捷键',button('resetKeys','还原全部','ghost tiny',readOnly||!changed.length))+
 '<div class="line keyopts">'+seg('sub',[['all','全部'],['changed','已修改 '+changed.length]],V.tab)+'<span class="spacer"></span><small>点击按键组合进行录制，Esc 取消</small></div>'+
 block(list.map(([k,v])=>row(keyNames[k]+(changed.includes(k)?' '+tag('已修改','accent'):''),button('capture:'+k,'<kbd>'+(V.capture===k?'等待按键…':esc(v))+'</kbd>',V.capture===k?'chosen':'',readOnly)+resetButton('keyReset:'+k,changed.includes(k)),V.capture===k?(V.conflict?'<span class="bad">'+esc(V.conflict)+'</span>':'按住 ⌘ 或 ⌃，再按字母、数字或逗号。'):'')).join('')||empty('没有修改的快捷键','在「全部」中重新录制。','keyboard'))+
 note('系统和应用保留的组合无法录制。⌥ P 打开快捷选择。使用默认轮换键时，⌃ ⇧ P 可反向轮换。');
}
function ompSettings(){
 const tab=tabList.find(t=>t[0]===V.tab)||tabList[0],p=tab[0];
 const visible=settings.filter(s=>s.tab===p&&gate(s)),groups=new Map();
 const writable=visible.filter(s=>s.sdk.access==='setting');
 const list=V.filter==='setting'?writable:visible;
 for(const s of list){
  const label=headings[s.group]||s.group||'通用';
  if(!groups.has(label))groups.set(label,[]);
  groups.get(label).push(s);
 }
 const menu='<div class="omptabs">'+tabList.map(([id,n,i])=>button('omp:'+id,icon(i,15)+n,id===p?'chosen':'',false,'','aria-pressed="'+(id===p)+'"')).join('')+'</div>';
 const filters='<div class="line layerbar cfgFilters">'+(writable.length
  ?seg('cfgOnly',[['all','全部 '+visible.length],['setting','可调整 '+writable.length]],V.filter)
  :tag(visible.length+' 项 · 仅查看'))+'<span class="spacer"></span>'+button('section:access:layers','配置来源 '+icon('right',12),'tiny ghost')+'</div>';
 const intro=readOnly?'当前项目为只读。':p==='appearance'?'终端主题与本机外观分开管理。':writable.length?
  '应用后仅覆盖本机当前配置。':'此页仅显示当前环境中的配置。';
 const link=p==='appearance'?button('section:appearance','本机外观 '+icon('right',12),'tiny ghost'):'';
 const cards=[...groups].map(([label,items])=>heading(label,items.length+' 项')+block(items.map(itemRow).join(''))).join('');
 return menu+filters+'<div class="cfgIntro">'+intro+link+'</div>'+cards;
}
function revealSetting(path){
 const s=byPath.get(path);
 if(!gate(s))return;
 selectPage('omp',s.tab,false);V.expanded=path;render();
 const hit=$$('[data-path]').find(e=>e.dataset.path===path);
 if(hit){hit.scrollIntoView({block:'center'});$('.itemlabel',hit)?.focus({preventScroll:true})}
}
// 按明暗分别记住风景。同一明暗下切景不改变跟随系统。
function cfgTone(l,next){
 if(!['system','dark','light'].includes(next))return;
 l.style=next;l.dark=next==='system'?systemDark.matches:next==='dark';
}
function cfgSelectScene(l,id){
 const scene=themes.find(([key])=>key===id);
 if(!scene)return;
 const mode=scene[2];
 if(l.dark!==(mode==='dark'))cfgTone(l,mode);
 l[mode+'Scene']=id;
 l.scenery=true;
}
function cfgResetLook(l,key){
 if(!Object.hasOwn(initialLook,key))return;
 if(key==='style')cfgTone(l,initialLook.style);
 else l[key]=initialLook[key];
 if(key==='scenery')l.lightScene=l.darkScene=null;
}
function toggleConfigAppearance(l,key){
 if(readOnly)return;
 if(key==='dark')cfgTone(l,l.dark?'light':'dark');
 else if(['scenery','motion','opaque'].includes(key))l[key]=!l[key];
}
function setTone(next){cfgTone(V.working.look,next)}
systemDark.addEventListener('change',()=>{
 if(S.look.style==='system'){cfgTone(S.look,'system');store()}
 for(const panel of [...sheets,V])if(panel.working?.look?.style==='system')cfgTone(panel.working.look,'system');
 if(mounted)render()
});
