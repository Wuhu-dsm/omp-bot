"use strict";
const sections=[
 ['general','常规','settings','应用','首次配置与当前工作区'],
 ['appearance','外观','paint','应用','窗口风景、字体和状态栏'],
 ['keys','键盘','keyboard','应用','发送按键和自定义快捷键'],
 ['agent','智能体','sparkle','智能体','当前智能体与运行设置'],
 ['accounts','供应商与账号','users','智能体','连接服务、切换或固定身份'],
 ['models','模型','chip','智能体','默认角色、本轮选择与回退'],
 ['usage','用量与额度','chart','智能体','查看余额、预算和请求明细'],
 ['access','权限与信任','shield','工作区','查看项目授权、收紧工具权限和管理命名密钥'],
 ['omp','omp 设置','sliders','工作区','检查运行设置及其生效范围'],
 ['config','配置来源','file','工作区','核对本机偏好、会话选择与项目配置']
];
const sheets=[];
const scopeNames={general:'本机偏好',appearance:'本机',keys:'本机',agent:'工作区',accounts:'专用入口',models:'会话',usage:'账号',access:'工作区',omp:'运行设置',config:'只读'};
const catIcon='<img alt="" class="catIcon" src="../../../assets/desktop/catboy-tray-48.png">';
let lastSection='general',lastTab='appearance',lastFocus='',peek=false;
function selectPage(section,tab,redraw=true){
 V.section=section;V.search='';V.delegated='';V.conflict='';V.q='';V.capture='';V.expanded='';V.filter='all';
 V.tab=tab||({access:'trust',usage:'overview',omp:lastTab,models:'selection',keys:'all'})[section]||'';
 if(section==='omp')lastTab=V.tab;
 lastSection=section;
 if(redraw){render();$('#configPanel')?.focus({preventScroll:true})}
}
function navigate(page,tab){
 sheets.length=0;
 if(page==='prefs'||['accounts','access','usage','config','appearance','keys','agent','omp','general'].includes(page)){
  switchPage('prefs');selectPage(page==='prefs'?lastSection:page,tab,false);
 }else if(page==='models'){switchPage('models');prepareHub(tab)}
 else if(page==='login'){switchPage('login');prepareSignIn()}
 else switchPage(page,tab);
 render();focusFirst();
}
function pushSheet(page,mode){
 const parent=V;parent.focusBefore=document.activeElement?.dataset?.act;parent.restore=Object.fromEntries($$('[data-scroll]').map(e=>[e.dataset.scroll,e.scrollTop]));
 sheets.push(parent);switchPage(page);V.working=clone(parent.working);V.selected=V.working.model;V.effort=V.working.effort;V.account=V.working.selected;
 if(page==='login')prepareSignIn(mode);
 if(page==='models')prepareHub(mode);
 if(page==='prefs')selectPage(mode||'general',null,false);
 render();focusFirst();
}
function popSheet(commit=false){
 const child=V,parent=sheets.pop();
 if(!parent){closePage();return}
 V=parent;dialog=null;
 if(commit){
  V.working=child.working;if(child.resetOnce){V.resetOnce=true;V.proposed=null}if(child.proposed){V.proposed=child.proposed;V.resetOnce=false}
  if(child.added){V.account=child.added;V.added=child.added;V.selected=child.selected;if(V.page==='setup')V.working.selected=child.added}
  if(V.page==='models'&&child.page==='login'){V.view=child.provider;V.effort=modelBy(V.selected).effort;ensureSelection()}
 }
 render();
 $$('[data-scroll]').forEach(e=>{e.scrollTop=V.restore?.[e.dataset.scroll]||0});
 const focused=$$('#sheet [data-act]').find(e=>e.dataset.act===V.focusBefore);
 if(focused)focused.focus({preventScroll:true});else focusFirst();
}
function settingsRoute(to,tab){
 if(V.page==='prefs')selectPage(to,tab);
 else if(V.page==='models')pushSheet('prefs',to);
 else {switchPage('prefs');selectPage(to,tab,false);render();focusFirst()}
}
function settingsNav(){
 let current='',list='';
 for(const [id,title,symbol,group,hint] of sections){
  if(group!==current){list+='<h4>'+group+'</h4>';current=group}
  const selected=V.section===id&&!V.search;
  list+=button('section:'+id,icon(symbol,17)+'<span>'+title+'</span>'+(selected?'<i></i>':''),'sectionlink '+(selected?'marked':''),false,'','title="'+hint+'" aria-current="'+(selected?'page':'false')+'"');
 }
 const top='<div class="prefname">'+catIcon+'<h2>设置</h2></div><div class="findsettings">'+search('搜索设置',V.search,'settingsSearch')+(V.search?ib('clearSearch','close','清除搜索'):'<kbd>⌘ F</kbd>')+'</div>';
 const bottom=button('section:config',icon('file',15)+'查看配置'+icon('launch',13),'configOpen')+'<div class="version">catboy　5.0 · 离线预览</div>';
 return '<aside class="prefnav">'+top+scroll(list,'prefnav','categories')+'<div class="prefbottom">'+bottom+'</div></aside>';
}
function settingTop(id){
 const [,title,,group,hint]=sections.find(s=>s[0]===id);
 return '<div class="pageintro"><h1>'+(V.search?'搜索结果':title)+'</h1><p>'+(V.search?'查找设置名称、说明或内部标识。':hint+'。')+'</p></div>';
}
function resetButton(action,modified,title='恢复默认值'){
 return button(action,icon('reset',15),'round resetOne '+(modified?'altered':''),readOnly||!modified,title);
}
function nativeRow(name,help,control,key,scope='look'){
 const w=V.working,initial=scope==='look'?initialLook:seed();
 const changed=(scope==='look'?w.look:w)[key]!==initial[key]||
  (key==='scenery'&&Boolean(w.look.lightScene||w.look.darkScene));
 return row(name,control+resetButton('nativeReset:'+scope+':'+key,changed),help,'native');
}
function generalContent(){
 const w=V.working,m=modelBy(w.model),a=chosen(m.provider,w);
 return heading('本机')+block(card('section:appearance','外观','主题、风景背景、字体和底部状态栏。',icon('paint'),icon('right',14))+
 card('section:keys','键盘','发送按键和自定义快捷键。',icon('keyboard'),icon('right',14))+
 row('首次设置向导',quiet('launchSetup','打开向导…',readOnly),'连接供应商，选择并确认默认模型。'))+
 heading('当前工作区')+block(card('section:agent','智能体','omp · '+esc(m.title),catIcon,icon('right',14))+
 card('section:accounts','供应商与账号',w.accounts.length?esc(a?.name||'尚未选择账号')+' · '+w.accounts.length+' 个账号':'尚未连接供应商',icon('users'),icon('right',14))+
 card('section:access','小岛手记','工具调用逐次确认，只在已授权的范围内执行。',icon('folder'),icon('right',14)))+
 heading('配置')+block(card('section:config','配置来源与允许范围','检查项目配置、运行设置和本机偏好。',icon('layers'),icon('right',14)));
}
function agentContent(){
 const w=V.working,a=chosen(modelBy(w.model).provider,w);
 return heading('默认智能体')+block('<div class="row agentID"><span class="brandicon">'+catIcon+'</span>'+text('omp','通过本机服务处理消息和项目任务。')+tag('当前使用','ok')+'</div>'+
 card('section:omp','omp 设置','按外观、模型、交互等十个页签浏览。',icon('sliders'),icon('right',14)))+
 heading('运行配置')+block(card('section:accounts','当前身份',a?esc(a.name)+' · '+esc(a.provider)+' · '+statusText[a.state]:'尚未连接供应商',a?logo(getProvider(a.provider),18):icon('user'),icon('right',14))+
 card('openHub:all','模型中心',modelBy(w.model).title+' · '+effortText(w.effort),icon('chip'),icon('launch',14))+
 card('openHub:roles','角色与预设',esc(w.preset||'自定义')+' · '+w.rotation.length+' 个轮换角色',icon('sparkle'),icon('launch',14))+
 card('section:access','工具与操作权限','查看授权范围与工具审批，按需要收紧限制。',icon('shield'),icon('right',14)))+
 heading('请求')+block(card('section:usage','用量与额度','核对主请求、顾问调用和预算。',icon('chart'),icon('right',14)));
}
function modelSettings(){
 const w=V.working,m=modelBy(w.model);
 return '<div class="toolsline compact">'+seg('sub',[['selection','当前选择'],['roles','预设与采样'],['cycle','轮换'],['policy','备用与顾问']],V.tab)+'</div>'+
 (V.tab==='policy'?policyEditor():V.tab==='cycle'?cycleEditor():V.tab==='roles'?roleEditor():
 heading('会话')+block('<div class="row agentID"><span class="brandicon">'+logo(getProvider(m.provider),25)+'</span>'+text(m.title,esc(m.provider)+' · '+esc(m.code)+' · '+short(m.capacity)+' 上下文')+quiet('openHub:all','模型中心…')+'</div>'+
 row('思考档位',m.efforts.length?select('sessionLevel',m.efforts.map(id=>[id,effortText(id)]),w.effort,'会话档位',readOnly):tag('不支持'),'只改变当前会话的后续请求。')+
 row('仅本轮覆盖',tag(!V.resetOnce&&(V.proposed||oneTurn)?esc(modelBy((V.proposed||oneTurn).id).title):'未设置'),'在主窗口按 '+esc(w.keys.once)+' 选择本轮模型。下一轮恢复会话选择。'))+
 heading('角色')+block(card('openHub:roles','角色与轮换','按用途选择模型、设置回退链和轮换顺序。',icon('sparkle'),icon('launch',14))+
 card('sub:roles','预设与采样',esc(w.preset||'自定义')+' · 默认角色 '+modelBy(w.roles.default).title,icon('star'),icon('right',14))+
 card('sub:policy','备用模型与顾问','单独授权、单独计量，关闭后不再调用。',icon('swap'),icon('right',14)))+
 heading('服务')+block(card('section:accounts','管理供应商与账号','连接新服务，或更改当前会话的固定身份。',icon('users'),icon('right',14))));
}
function configurationContent(){
 const w=V.working,m=modelBy(w.model),a=chosen(m.provider,w);
 return heading('当前项目',tag('仅查看'))+
 block(row('小岛手记',tag('隔离项目'),'项目不能改写用户配置，也不能给自己授予权限。')+
 row('模型与档位',tag('会话'),esc(m.provider)+' / '+esc(m.code)+' · '+esc(effortText(w.effort)))+
 row('登录身份',tag(a?'已选择':'未选择'),a?esc(a.name)+' · '+statusText[a.state]:'尚未连接供应商。'))+
 heading('作用范围')+block(row('本机偏好',tag('本机'),'窗口外观、字体、发送按键、状态栏与快捷键。')+
 row('会话选择',tag('会话'),'当前会话的模型、思考档位和账号。单轮覆盖不会更改会话选择。')+
 row('运行设置',tag('隔离配置'),'本机覆盖仅作用于当前配置。项目配置和用户配置只读。')+
 row('工具与命名密钥',tag('授权限制'),'只允许在授权范围内收紧工具限制。密钥管理和委托需要分别授权。'))+
 heading('查看详情')+block(card('section:access:layers','配置层级','逐项检查本机覆盖和实际生效的值。',icon('layers'),icon('right',14))+
 card('section:access:paths','内部配置标识','查看专用入口、只读状态、文件配置与策略。',icon('file'),icon('right',14)))+
 note('离线预览只使用合成数据，不读取本机文件、钥匙串或登录凭据。','','lock');
}
function searchResults(){
 const q=V.search.trim().toLocaleLowerCase(),found=(...a)=>a.join(' ').toLocaleLowerCase().includes(q);
 const words={appearance:'字号 透明度 动效 字体 壁纸 背景 深色 主题 跟随系统 风景 内存 上下文 状态栏',
  keys:'快捷键 发送键 冲突 录制 还原 '+Object.values(keyNames).join(' ')+' '+Object.values(V.working.keys).join(' '),
  accounts:'密钥 登录 API 授权',agent:'助手',models:'备用 回退 顾问 思考 轮换 链 预设 速度 采样',
  access:'信任 范围 权限 审批 规则 读取 文件名 运行命令 逐次确认',usage:'预算 余额 限额 热力图 优先级',general:'首次启动 向导'};
 const pages=sections.filter(([id,n,i,g,h])=>found(id,n,h,g,words[id]));
 const hits=settings.filter(s=>gate(s)&&found(s.path,s.title,s.hint,s.label,headings[s.group],cfgSectionName(s.sdk),...(s.sdk.choices||[]).map(friendly)));
 const hidden=privatePaths.filter(p=>found(p.id,cfgRoutes[p.access]));
 const extra=[['secret','命名密钥','委托 保护 已批准 管理'],['layers','配置层级','配置来源 本机覆盖'],['paths','内部标识','配置文件 专用入口 只读状态']].filter(([,label,description])=>found(label,description));
 const nav=pages.map(([id,n,i,g,h])=>card('section:'+id,n,h,icon(i),icon('right',14))).join('')+
  extra.map(([id,n])=>card('section:access:'+id,n,'权限与信任',icon('shield'),icon('right',14))).join('');
 return (nav?heading('设置页面',pages.length+extra.length+' 项')+block(nav):'')+
 (hits.length?heading('omp 设置',hits.length+' 项')+block(hits.map(s=>{
  const [,label,symbol]=tabList.find(t=>t[0]===s.tab);
  return card('locate:'+s.path,esc(s.title),label+' · <code>'+esc(s.path)+'</code>',icon(symbol),tag(cfgSectionName(s.sdk))+icon('right',13));
 }).join(''),'cfgResults'):'')+
 (hidden.length?heading('内部标识',hidden.length+' 项')+block(hidden.map(p=>card('cfgInternal:'+p.id,'<code>'+esc(p.id)+'</code>',cfgRoutes[p.access],icon('file'),icon('right',13))).join(''),'cfgResults'):'')+
 (!nav&&!hits.length&&!hidden.length?empty('没有找到设置','试试「模型」「主题」或「键盘」。'):'');
}
function prefContent(){
 if(V.search.trim())return searchResults();
 switch(V.section){
  case 'appearance':return lookEditor();
  case 'keys':return shortcuts();
  case 'agent':return agentContent();
  case 'accounts':return accountSettings();
  case 'models':return modelSettings();
  case 'access':return accessContent();
  case 'usage':return usageContent();
  case 'omp':return ompSettings();
  case 'config':return configurationContent();
  default:return generalContent();
 }
}
function prefsPage(){
 const tools='<div class="settingsTools">'+(readOnly?tag('只读','warm'):'')+ib('peek','eye','按住查看窗口后方')+ib('close','close','关闭设置 (Esc)')+'</div>';
 const footerHint=dirty()?tag('有未应用的更改','warm'):scopeNames[V.section];
 const controls=footer(footerHint,dirty()?quiet('close','取消')+b('savePrefs',sheets.length?'保留更改':'应用更改',readOnly||!!V.capture):quiet('close','完成'));
 const key=V.search?'results':V.section+'-'+V.tab;
 return settingsNav()+'<section class="prefmain">'+tools+'<div id="configPanel" tabindex="-1" class="scroll scroller" data-scroll="'+key+'">'+settingTop(V.section)+prefContent()+'</div>'+controls+'</section>';
}
function saveSettings(){
 if(readOnly||V.capture||!dirty())return;
 const base=cfgBase(),w=V.working;
 const rules=canonicalState(base.restrictions)!==canonicalState(w.restrictions);
 const names=canonicalState(base.namedSecrets)!==canonicalState(w.namedSecrets);
 const save=()=>{if(!readOnly&&V.working===w)applySaved('已应用设置')};
 if(rules||names){
  const summary=[rules?'本机工具限制将按当前选择生效，上层授权不变。':'',names?'仅更新示例中的命名密钥状态，不读取真实密钥。':''].join('');
  confirmBox('确认应用权限更改？',summary,'应用',save);
 }else save();
}
