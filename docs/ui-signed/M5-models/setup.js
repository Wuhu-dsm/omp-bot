"use strict";
// A directory entry describes the SDK's sign-in options. Only the separate
// project fixture can associate one of those options with an approved alias.
// Display snapshot of catalog/src/compat/rules/auth/_order.kdl.
// This ordering and the translated labels never grant an account or a model.
const connectionOrder=`stencil google-ai-ultra google openai-codex openai-codex-device anthropic anthropic-long-lived zai
 zai-coding-plan zhipu-coding-plan kimi-code-global kimi-code moonshot openrouter github-copilot
 cursor devin devin-cli devin-windsurf antigravity-cli xai xai-oauth kiro gitlab-duo gitlab-duo-agent
 alibaba-coding-plan alibaba-token-plan qwen-portal aiand abliteration arkanecloud neuralwatt
 refuseless umans sakana sambanova minimax-code minimax-code-cn xiaomi xiaomi-token-plan-sgp
 xiaomi-token-plan-ams xiaomi-token-plan-cn firepass fireworks fireworks-nexus cline-pass commandcode
 charm-hyper deepseek stepfun muse-code meta inception cerebras chutes baseten helmcode together
 nvidia novita deepinfra huggingface perplexity modal qianfan venice siliconflow siliconflow-cn
 synthetic nanogpt wafer-serverless coreweave vercel-ai-gateway cloudflare-ai-gateway
 cloudflare-workers-ai snowflake litellm bifrost kilo zenmux opencode-zen opencode-go yolo-auto
 tavily kagi exa parallel typesafe liquid nace subq ollama ollama-cloud lm-studio llama.cpp vllm
 gmi-cloud singularityapi-dev singularityapi-tech coralbricks coralbricks-subscription modular
 mistral scaleway otari verda sarvam`.split(/\s+/);
const connectionLabels={
 Google:'Google（Google AI Ultra 套餐或 Gemini API 密钥）',
 OpenAI:'OpenAI（ChatGPT Plus / Pro 订阅）',
 Anthropic:'Anthropic（Claude Pro / Max）',
 'Z.AI':'Z.AI / Zhipu（GLM Coding Plan）',
 Kimi:'Kimi（Kimi Code 或 Moonshot API）',
 Devin:'Devin（登录、命令行凭据或 Windsurf 企业版）',
 xAI:'xAI（API 密钥或 Grok 订阅）',
 'GitLab Duo':'GitLab Duo（标准模式或智能体）',
 Qwen:'Qwen（Alibaba Coding Plan、QwenCloud Token Plan 或 Qwen Portal）',
 MiniMax:'MiniMax Token Plan（国际版或中国版）',
 'Xiaomi MiMo':'Xiaomi MiMo（API 或 Token Plan）',
 Fireworks:'Fireworks（Fire Pass、API 密钥或 Nexus）',
 Meta:'Meta（Muse Code 或 Model API）',
 SiliconFlow:'SiliconFlow（国际版或中国版）',
 Cloudflare:'Cloudflare（AI Gateway 或 Workers AI）',
 OpenCode:'OpenCode（控制台或 Go）',
 Ollama:'Ollama（本机或云端）',
 SingularityAPI:'SingularityAPI（网关或预留通道）',
 CoralBricks:'CoralBricks（API 密钥或订阅）'
};
function connectionRank(p){
 const i=connectionOrder.indexOf(p.methods[0].id);
 return i<0?Infinity:i;
}
const loginRoster=[...providers].sort((a,b)=>connectionRank(a)-connectionRank(b));
const providerTitle=p=>p.methods.length>1&&connectionLabels[p.title]||p.title;
const methodLabels={
 'kimi-code-global':'Kimi Code（国际版）','kimi-code':'Kimi Code（中国版）',
 'moonshot':'Moonshot API（Kimi）','openai-codex':'ChatGPT Plus / Pro（Codex 订阅）',
 'openai-codex-device':'ChatGPT Plus / Pro（Codex 设备码）',
 'anthropic':'Claude Pro / Max','anthropic-long-lived':'Claude Pro / Max（一年期授权）',
 'google-ai-ultra':'使用 Google 登录（AI Ultra）'
};
const labelFor=m=>methodLabels[m.id]||m.name.replace('API key','API 密钥').replace('Local OpenAI-compatible','本机兼容服务')
 .replace('adopt CLI credentials','沿用命令行身份').replace('at your own risk','风险自担')
 .replace('Subscription','订阅').replace('Sign in','登录').replace('(China)','（中国版）')
 .replace('(Global)','（国际版）').replace('(International)','（国际版）').replace('(Singapore)','（新加坡）')
 .replace('(Europe)','（欧洲）').replace('pay-as-you-go','按量付费');
const match=(...words)=>!V.q.trim()||words.join(' ').toLowerCase().includes(V.q.trim().toLowerCase());
const connectionAliases=seed(true).accounts.filter(a=>a.login);
const modelOwner=m=>m.selector.split('/')[0];
const methodType=m=>methodNames[m.how]||'其他授权方式';
function validProviders(){
 return loginRoster.filter(p=>match(p.title,providerTitle(p),...p.methods.flatMap(m=>[m.id,m.name,labelFor(m),methodType(m)])));
}
function activeMethod(){
 const p=getProvider(V.provider);
 return p.methods.find(m=>m.id===V.method)||p.methods[0];
}
function loginModels(provider,method){
 return staticModels.filter(m=>m.provider===provider&&modelOwner(m)===method.target);
}
function loginAliases(provider,method){
 if(method.how!=='device'||!loginModels(provider,method).length)return [];
 return connectionAliases.filter(a=>a.provider===provider&&a.login===method.id);
}
function loginOptions(provider,method,w=V.working){
 const disabled=value('disabledProviders',w)||[];
 const aliases=loginAliases(provider,method);
 const free=aliases.filter(a=>!account(a.id,w));
 let reason='';
 if(!method.available||disabled.includes(method.id)||disabled.includes(method.target))reason='当前配置已停用这种登录方式。';
 else if(!loginModels(provider,method).length){
  const allowed=[...new Set(staticModels.filter(m=>m.provider===provider).map(modelOwner))];
  reason=allowed.length?'这种方式使用 '+method.target+'，当前项目仅授权 '+allowed.join('、')+'。两者不能共用登录身份。':'这个项目未授权 '+provider+' 的模型或服务端点。';
 }else if(!aliases.length)reason='这个项目没有获准使用这种登录方式的账号。';
 else if(!free.length)reason='已登记的账号均已连接或不可用。可在“供应商与账号”里查看状态。';
 else if(readOnly)reason='当前窗口只读，不能添加账号。';
 return {reason,free,aliases};
}
function prepareSignIn(target){
 const p=getProvider(target);
 V.originalSelected=V.working.selected;
 V.mode=p?'method':'directory';V.auth='idle';
 const eligible=loginRoster.find(x=>x.methods.some(m=>!loginOptions(x.title,m).reason));
 V.provider=(p||eligible||loginRoster[0]).title;V.method=activeMethod().id;
 V.grantedAccount='';
}
function signStatus(provider,method){
 const p=getProvider(provider),w=V.working;
 const methods=method?[method]:p.methods;
 const aliases=methods.flatMap(m=>loginAliases(provider,m));
 const linked=aliases.flatMap(a=>account(a.id,w)||[]);
 const active=linked.filter(a=>a.state==='ready');
 if(active.length)return '<span class="ok">已登录</span> · '+(active.length>1?active.length+' 个账号':esc(active[0].name));
 if(linked.length)return esc(statusText[linked[0].state]||'暂不可用');
 if(!method&&w.accounts.some(a=>a.provider===provider&&a.state==='ready'))return '项目预置 · 未登录订阅';
 return '未配置';
}
function loginHeader(title,count,searchBox=false,sub=''){
 return '<header class="loginbar">'+icon('key',18)+text(esc(title),esc(sub))+
  (searchBox?'<i></i>'+search('搜索供应商或登录方式…',V.q):'')+
  '<span class="spacer"></span><small>'+esc(count)+'</small></header>';
}
function loginChoice(action,provider,method,selected){
 const status=signStatus(provider.title,method);
 const mark='<span class="connectionMark '+(status.includes('class="ok"')?'connected':'')+'">'+logo(provider,20)+'</span>';
 const enabled=(method?[method]:provider.methods).some(m=>!loginOptions(provider.title,m).reason);
 const detail=method?methodType(method):'';
 return button(action,mark+text(esc(method?labelFor(method):providerTitle(provider)),status)+
  '<span class="connectionKind">'+(enabled?'<span class="ok">可添加</span>':'')+esc(detail)+'</span>',
  'listrow '+(selected?'selected':''),false,'','aria-pressed="'+selected+'"');
}
function loginPage(){
 const w=V.working,p=getProvider(V.provider),m=activeMethod();
 if(V.mode==='directory'){
  const filtered=validProviders();
  const list=filtered.map(x=>loginChoice('provider:'+providers.indexOf(x),x,null,V.provider===x.title)).join('');
  return loginHeader('登录',filtered.length,true)+
   scroll(list||empty('没有匹配的供应商','检查名称，或试试搜索“设备码”。'),'loginList','loginlist')+
   footer('',quiet('close','关闭')+b('loginNext','下一步',!filtered.length));
 }
 const {reason,free,aliases}=loginOptions(p.title,m);
 if(V.mode==='method'){
  const list=p.methods.map((x,i)=>loginChoice('method:'+i,p,x,m===x)).join('');
  return loginHeader(p.title,p.methods.length,false,'选择登录方式')+scroll(list,'methods','loginlist')+
   footer('',quiet('loginBack','返回')+b('loginNext',reason?'查看详情':'下一步'));
 }
 const top=loginHeader(labelFor(m),methodType(m));
 if(V.auth==='done'){
  const a=account(V.added,w);
  return top+scroll('<div class="success">'+icon('checkCircle',35)+'<h2>已连接示例账号</h2><p>'+
   esc(a.name)+' · '+esc(a.provider)+'</p></div>','authorized','pad')+
   footer(sheets.length?'返回后继续设置':'仅保存在离线示例中',b('finishLogin','完成',readOnly));
 }
 if(reason){
  const disabled=methodType(m);
  const extra=m.how==='key'?'这里不接收密钥。':m.how==='oauth'?'未打开浏览器或启动授权。':m.how==='cli'?'未读取本机凭据。':'没有发起授权请求。';
  const locked='<div class="connectionNotice">'+icon('lock',18)+text('暂时无法登录',esc(reason))+'</div>';
  const info=aliases.length?block(aliases.map(x=>row(esc(x.name),tag(esc(statusText[account(x.id,w)?.state]||'未登录')))).join('')):
   '<div class="connectionDetails">'+text('登录方式',esc(disabled))+text('凭据归属',esc(m.target))+'</div>';
  return top+scroll(locked+info+note(extra),'authBody','pad')+
   footer(quiet('loginBack',icon('back',14)+'返回'),quiet('close','关闭')+b('authorize','登录',true));
 }
 if(V.auth==='error'){
  return top+scroll('<div class="connectionNotice warn">'+icon('warning',20)+text(incident==='expired'?'授权已过期':'未能完成授权','没有新增账号，原有配置保持不变。')+'</div>','authError','pad')+
   footer(quiet('loginBack','返回'),quiet('close','取消')+b('retryLogin','重试',readOnly));
 }
 const selected=free.find(a=>a.id===V.grantedAccount);
 const models=loginModels(p.title,m);
 const input=select('grantedAccount',free.map(a=>[a.id,a.name]),selected?.id,'选择获准账号',readOnly,'wide');
 const confirm=heading('选择获准账号')+input+heading('可使用的模型')+
  block(models.map(x=>row(esc(x.title),tag(esc(x.code)))).join(''));
 return top+scroll(confirm+note('仅演示设备授权完成后的结果。不会打开网页、显示验证码或读取真实凭据。','','lock'),'authBody','pad')+
  footer(quiet('loginBack',icon('back',14)+'返回'),quiet('close','取消')+b('authorize','连接示例账号',!selected||readOnly));
}
function signAction(id,k){
 switch(id){
 case 'provider':V.provider=providers[+k].title;V.method=getProvider(V.provider).methods[0].id;break;
 case 'method':V.method=getProvider(V.provider).methods[+k].id;break;
 case 'loginNext':{
  if(V.mode==='directory'){
   const available=validProviders(),p=available.find(p=>p.title===V.provider)||available[0];
   if(!p)return;
   V.provider=p.title;
   const hit=p.methods.filter(m=>match(m.id,m.name,labelFor(m),methodType(m)));
   const candidates=hit.length?hit:p.methods;
   const first=candidates.find(m=>!loginOptions(p.title,m).reason)||candidates[0];
   V.method=first.id;V.mode='method';
  }else if(V.mode==='method'){
   V.grantedAccount=loginOptions(V.provider,activeMethod()).free[0]?.id||'';
   V.mode='authorize';V.auth='idle';
  }
  break;
 }
 case 'loginBack':V.mode=V.mode==='authorize'?'method':'directory';V.auth='idle';V.grantedAccount='';break;
 case 'retryLogin':V.auth='idle';incident='ok';break;
 case 'finishLogin':
  if(readOnly||V.auth!=='done'||!account(V.added,V.working))return;
  if(sheets.length){popSheet(true);toast(V.page==='setup'?'已添加示例身份':'已加入配置，应用后保存')}
  else applySaved('已连接示例账号');
  return;
 default:return;
 }
 render();
 if(['loginNext','loginBack'].includes(id)){
  focusFirst();
  $('#sheet .loginlist .selected')?.scrollIntoView({block:'nearest'});
 }
}
function finishAuth(){
 if(V.mode!=='authorize'||V.auth!=='idle'||readOnly)return;
 const w=V.working,m=activeMethod(),{reason,free}=loginOptions(V.provider,m,w);
 const a=free.find(row=>row.id===V.grantedAccount);
 if(reason||!a)return;
 if(incident==='failed'||incident==='expired'){V.auth='error';render();return}
 w.accounts.push({...a,method:m.id,label:labelFor(m)});
 w.hadAccounts=true;V.added=a.id;V.selected=loginModels(a.provider,m)[0].id;V.auth='done';
 if(!V.originalSelected&&!w.pins[a.provider])w.selected=a.id;
 render();
}
function connectionMethod(a){
 const method=getProvider(a.provider)?.methods.find(m=>m.id===a.login);
 return method&&loginAliases(a.provider,method).some(x=>x.id===a.id)?method:null;
}
function accountSettings(){
 const w=V.working,a=account(V.account,w)||account(w.selected,w)||w.accounts[0];
 const list=w.accounts.map(x=>{
  const fixed=w.pins[x.provider]===x.id;
  const selected=chosen(x.provider,w)?.id===x.id&&x.provider===modelBy(w.model).provider;
  const suffix=tag(statusText[x.state]||'暂不可用',x.state==='ready'?'ok':'warm')+
   (fixed?icon('pin',15):selected?icon('tick',15):'');
  return card('account:'+x.id,esc(x.name)+' · '+esc(x.provider),esc(x.label),logo(getProvider(x.provider),20),suffix,x===a);
 }).join('');
 const stale=Object.entries(w.pins).filter(([provider,id])=>!w.accounts.some(x=>x.id===id&&x.provider===provider&&x.state==='ready'));
 const blocked=stale.map(([provider])=>row(esc(provider)+' 的固定账号不可用',
  quiet('acct:auto-'+staticModels.findIndex(m=>m.provider===provider),'恢复自动',readOnly),'发送已暂停。可重新连接该账号，或明确恢复自动选择。')).join('');
 let body=empty('还没有连接账号','可浏览所有供应商，只有已授权的方式能添加账号。','user');
 if(a){
  const method=connectionMethod(a),fixed=w.pins[a.provider]===a.id;
  const brand='<div class="brand"><span class="brandicon">'+logo(getProvider(a.provider),26)+'</span>'+
   text(esc(a.name),esc(a.provider)+' · '+esc(method?labelFor(method):a.label))+'</div>';
  const active=chosen(a.provider,w)?.state==='ready'?chosen(a.provider,w):null;
  const state=w.pins[a.provider]?'固定账号':'自动选择';
  const change=fixed?'恢复自动':'固定此账号';
  const binding=row('当前会话',quiet('acct:pin',change,readOnly||a.state!=='ready'),
   esc(a.provider)+' · '+(active?state+' · '+esc(active.name):'已暂停')+(!w.pins[a.provider]&&active?'。实际账号以 SDK 本轮回执为准。':''));
  const status=method?row('仅在本地退出',button('acct:delete','退出','destructive',readOnly),'不撤销远端授权。退出后保留汇总用量。'):
   row('项目预置',tag('只读'),'账号由项目授权提供，无法在此删除或更换凭据。');
  body=heading('账号详情')+brand+block(row('接入方式',tag(esc(method?methodType(method):a.label)))+
   row('服务端点','<code>'+esc(a.endpoint||'未上报')+'</code>')+binding+status)+
   (method?note('当前没有获准的远端撤销入口。','','lock'):'');
 }
 return heading('已连接的账号',quiet('addLogin',icon('plus',14)+'连接供应商…'))+
  (blocked?block(blocked,'blockedBindings'):'')+(list?block(list):'')+body+
  heading('用量管理')+block(card('section:usage','用量与额度','查看轮次余额、请求归属和账号优先级。',icon('chart'),icon('right',14)));
}
function accountAction(op){
 if(readOnly)return;
 const w=V.working,a=account(V.account,w)||account(w.selected,w)||w.accounts[0];
 const restore=op.startsWith('auto-');
 const provider=restore?staticModels[Number(op.slice(5))]?.provider:a?.provider;
 if(!provider||(!restore&&!['pin','delete'].includes(op)))return;
 const remove=op==='delete',automatic=restore||w.pins[provider]===a?.id;
 if(remove&&!connectionMethod(a)||op==='pin'&&a?.state!=='ready')return;
 const title=remove?'仅在本地退出账号？':automatic?'恢复自动选择账号？':'固定到此账号？';
 const detail=remove?'退出 '+a.name+'。远端授权状态不变，已固定的会话不会改用其他账号。':
  (automatic?'以后由 '+provider+' 的账号策略选择。':'当前会话使用 '+a.name+' 访问 '+provider+'。')+'已排队的任务不会更换账号。';
 confirmBox(title,esc(detail),remove?'仅本地退出':automatic?'恢复自动':'固定',()=>{
  if(readOnly)return;
  if(remove){
   w.accounts=w.accounts.filter(x=>x!==a);w.hadAccounts=true;V.account=w.accounts[0]?.id;
  }else if(automatic)delete w.pins[provider];
  else w.pins[provider]=a.id;
  if(provider===modelBy(w.model).provider)w.selected=chosen(provider,w)?.id||'';
  w.fallbackAllowed=false;w.advisorAllowed=false;
  render();toast('应用更改后生效');
 },remove);
}
function setupModels(w){
 return staticModels.filter(m=>m.kind==='chat'&&m.accepted?.includes('default')&&m.capacity>0&&available(m,w));
}
function accountSelect(w,m){
 const list=w.accounts.filter(a=>a.provider===m.provider);
 const items=[['','自动选择'],...list.map(a=>[a.id,a.name+(a.state==='ready'?'':' · '+statusText[a.state]),a.state!=='ready'])];
 return heading('当前会话账号')+select('setupAccount',items,w.pins[m.provider]||'','当前会话账号',readOnly,'wide');
}
function finishSetup(){
 const w=V.working,m=setupModels(w).find(x=>x.id===V.selected);
 if(readOnly||!m||V.step!==3)return;
 w.model=m.id;w.effort=m.effort;w.advisorAllowed=false;w.fallbackAllowed=false;
 w.roles.default=m.id;w.autoRoles=w.autoRoles.filter(id=>id!=='default');
 delete w.roleLevels.default;
 w.preset='';w.selected=chosen(m.provider,w).id;
 if(flow){w.walk.setup=true;draft='请用一句话介绍这个项目。'}
 if(!sheets.length)oneTurn=null;else V.resetOnce=true;
 applySaved('已保存示例账号和默认模型');
}
function setupPage(){
 const w=V.working,step=V.step,models=setupModels(w);
 const intro=(title,detail)=>'<div class="intro"><h1>'+title+'</h1><p>'+detail+'</p></div>';
 const steps=['连接账号','默认模型','确认'].map((x,i)=>'<span class="'+(step>=i+1?'now':'')+'"'+
  (step===i+1?' aria-current="step"':'')+'><i>'+(step>i+1?icon('tick',13):i+1)+'</i>'+x+'</span>').join('<u></u>');
 const mast='<div class="mast">'+catIcon+'<div class="steps">'+steps+'</div><div class="spacer"></div>'+ib('close','close','关闭向导')+'</div>';
 if(step===1){
  const list=w.accounts.map(a=>{
   const selected=a.id===w.selected;
   const active=a.state==='ready';
   const status=active?(w.pins[a.provider]===a.id?'已固定':'可用'):statusText[a.state];
   return card('wizardAccount:'+a.id,esc(a.name)+' · '+esc(a.provider),esc(a.label),logo(getProvider(a.provider),20),
    tag(esc(status),active?'ok':'warm')+(selected?icon('tick',15):''),selected,readOnly||!active);
  }).join('');
  return mast+intro('连接供应商','选择已连接的账号，或添加已获授权的账号。')+
   scroll((list?block(list)+heading('添加账号'):'<div class="welcomeCat">'+cat()+'</div>')+
    block(card('addLogin','登录供应商','搜索 '+providers.length+' 组供应商及其登录方式。',icon('key',21),icon('right')))+
    note('离线预览仅使用示例身份，无需提供凭据。','','lock'),'introLogin','stepbody')+
   footer(quiet('skip','稍后设置'),b('step:2','下一步',!models.length||readOnly));
 }
 const m=models.find(m=>m.id===V.selected);
 const input=x=>x.image===true?'文本与图片':x.image===false?'仅文本':'图片能力未知';
 if(step===2){
  const options=models.map(x=>card('setupModel:'+x.id,esc(x.title),
   esc(x.provider)+' · '+input(x)+' · '+nf(x.capacity)+' 上下文',
   logo(getProvider(x.provider),20),x===m?icon('checkCircle',18):'',x===m,readOnly)).join('');
  return mast+intro('选择默认模型','为新会话选择起始模型，之后可在模型中心调整。')+
   scroll(block(options||empty('暂时没有可用的模型','请回到上一步连接获准账号。','cube'))+
    (m?accountSelect(w,m):''),'setup2','stepbody')+
   footer(quiet('step:1',icon('back',14)+'上一步'),b('step:3','下一步',!m||readOnly));
 }
 const a=m&&chosen(m.provider,w);
 const summary=a?block(row('供应商',tag(esc(m.provider)),esc(a.endpoint))+
  row('当前会话账号',esc(a.name),w.pins[m.provider]?'固定此账号':'自动选择')+
  row('默认模型',esc(m.title),esc(m.selector))+
  row('上下文',nf(m.capacity)+' tokens',input(m))+
  row('思考档位',esc(m.efforts.length?effortText(m.effort):'不支持调整'))):note('账号或模型已不可用，请返回重新选择。','warn','warning');
 return mast+intro('确认配置','这些选择会保存在本机的离线示例中。')+
  scroll(summary+note('完成设置不会发送消息或启动授权。','','lock'),'setup3','stepbody')+
  footer(quiet('step:2',icon('back',14)+'上一步'),b('finish','完成设置',readOnly||!a));
}
