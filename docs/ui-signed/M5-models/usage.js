"use strict";
// The project grant counts admitted primary turns. Provider samples and
// auxiliary requests are activity, not an additional reservation.
function usageBudget(id,w=S,includeQueued=false){
 const limit=w.limits?.turns?.[id];
 if(!Number.isSafeInteger(limit)||limit<0)return;
 const reserved=includeQueued&&pending?.id===id?1:0;
 const used=w.records.filter(r=>!r.extra&&(r.original||r.model)===id).length+reserved;
 const remaining=Math.max(0,limit-used);
 return {limit,used,reserved,remaining,paused:remaining===0};
}
const usageDate=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const usageAmount=n=>Number.isFinite(n)&&n>=0?'$'+n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:8}):'—';
const usageDay=(d,offset)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+offset,12);
const usageCount=n=>Number.isSafeInteger(n)&&n>=0?nf(n):'—';
const usageMetric=(rows,key)=>{
 if(incident==='missing'||rows.some(r=>!Number.isFinite(r[key])||r[key]<0))return;
 return rows.reduce((sum,r)=>sum+r[key],0);
};
function usageOwner(record,w){
 if(record.history||record.extra)return;
 const m=staticModels.find(x=>x.id===record.model);
 return w.accounts.find(a=>a.state==='ready'&&a.id===record.account&&a.provider===m?.provider&&a.provider===record.provider);
}
function usageActivity(w){
 const today=new Date(),end=364+(today.getDay()+6)%7;
 const days=Array.from({length:end+1},(_,i)=>({date:usageDate(usageDay(today,i-end)),requests:0,cost:0}));
 const byDay=new Map(days.map(d=>[d.date,d]));
 const records=[];
 function add(day,r){
  records.push(r);day.requests+=r.count;
  if(Number.isFinite(r.cost)&&r.cost>=0&&incident!=='missing')day.cost+=r.cost;
 }
 // The loaded example has an explicitly separate historical snapshot.
 // Both charts and the table consume these same rows. A fresh setup has none.
 if(w.demo){
  const models=staticModels.filter(m=>m.kind==='chat'&&Number.isFinite(m.sampleCost));
  if(models.length)for(let i=0;i<end;i++){
   const day=days[i],n=Number(day.date.replaceAll('-',''));
   const count=(n*47+n%11*19)%17;
   if(count<6||i%7===6)continue;
   const model=models[n%models.length];
   add(day,{history:true,model:model.id,count,provider:model.provider,date:day.date,
    input:183*count,output:42*count,cacheRead:0,cacheWrite:0,cost:model.sampleCost*count});
  }
 }
 for(const item of w.records){
  const day=byDay.get(usageDate(new Date(item.date)));
  if(!day)continue;
  if(item.original&&item.model!==item.original){
   const requested=staticModels.find(x=>x.id===item.original);
   if(requested)add(day,{model:requested.id,count:1,date:item.date,rejected:true});
  }
  add(day,{...item,count:1});
 }
 const priced=days.some(d=>d.cost>0);
 const metric=d=>priced?d.cost:d.requests;
 let longest=0,active=0,run=0,busiest,total=0;
 for(const d of days){
  total+=d.requests;
  if(!d.requests){run=0;continue}
  active++;longest=Math.max(longest,++run);
  if(!busiest||metric(d)>metric(busiest))busiest=d;
 }
 return {days,records,priced,metric,longest,active,busiest,total};
}
function usageCalendar(activity){
 const {days,metric,active,longest,busiest,priced}=activity;
 const max=busiest?metric(busiest):0;
 const months=[];
 const index=Math.min(V.day,days.length-1);
 const describe=d=>d.date+' · '+nf(d.requests)+' 次请求'+(priced&&d.cost>0?' · '+usageAmount(d.cost):'');
 const cells=days.map((day,i)=>{
  if(i%7===0&&i<357&&(i===0?days[0].date.slice(5,7)===days[14].date.slice(5,7):day.date.slice(5,7)!==days[i-7].date.slice(5,7))){
   months.push('<span style="grid-column:'+(i/7+1)+' / span 3">'+Number(day.date.slice(5,7))+'月</span>');
  }
  const level=max&&metric(day)>0?Math.ceil(Math.sqrt(metric(day)/max)*4):0;
  return button('date:'+i,'','cell l'+level+(index===i?' picked':''),false,describe(day),
   'tabindex="'+(index===i?'0':'-1')+'" data-day="'+i+'" aria-pressed="'+(index===i)+'"');
 }).join('');
 const example='<small>'+(priced?'费用':'请求')+' 少 '+[0,1,2,3,4].map(n=>'<i class="cell l'+n+'"></i>').join('')+' 多</small>';
 return heading('活动热力图',days[0].date+' 至 '+days.at(-1).date)+
  '<div class="calendar"><div class="months">'+months.join('')+'</div><div class="days">'+
  '<div class="week"><span>一</span><span>三</span><span>五</span></div><div class="grid">'+cells+'</div></div></div>'+
  '<div class="legend"><small>活跃 '+active+' 天 · 最长连续 '+longest+' 天</small><small id="dayHint">'+
  describe(days[index])+'</small>'+example+'</div>';
}
function usageOverview(w,activity){
 const {days,total,busiest,priced}=activity;
 const recent=days.slice(-30),peak=Math.max(1,...recent.map(d=>d.requests));
 const count=recent.reduce((n,d)=>n+d.requests,0);
 const costs=usageMetric(activity.records,'cost');
 const tiles=[
  ['请求记录',nf(total),'近 53 周'],
  ['近 30 天',nf(count),'次请求'],
  ['已报费用',total?usageAmount(costs):'—',costs==null||!total?'暂无完整金额':'美元'],
  [priced?'单日费用最高':'单日请求最多',busiest?priced?usageAmount(busiest.cost):nf(busiest.requests)+' 次':'—',busiest?.date||'暂无记录']
 ];
 const summary='<div class="tiles">'+tiles.map(([label,val,sub],i)=>
  '<div><small>'+label+'</small><strong>'+val+'</strong><small>'+sub+'</small>'+
  (i===1&&count?'<div class="miniChart">'+recent.map(d=>'<i style="height:'+Math.round(20*d.requests/peak)+'px"></i>').join('')+'</div>':'')+'</div>').join('')+'</div>';
 const m=staticModels.find(x=>x.id===w.model),budget=m&&usageBudget(m.id,w,true);
 const remaining=budget?nf(budget.remaining)+' / '+nf(budget.limit)+' 轮':'上限未上报';
 const forecast=budget?bar(100*budget.remaining/Math.max(1,budget.limit),budget.paused?'low':''):'';
 return summary+usageCalendar(activity)+
  heading('当前项目',quiet('sub:limits','查看全部限额'+icon('right',13)))+
  block(row(esc(m?.title||'未选择模型'),tag(remaining,budget?.paused?'warm':''),
   !m||!available(m,w)?'账号不可用，暂停发送。':budget?.paused?'额度已用完，暂停发送。':budget?.reserved?'已为待发消息预留 1 轮。':'剩余轮次与已配置上限。')+
   forecast+row('供应商余额',tag('—'),'项目没有获准的供应商额度报告。'),'usageAllowance')+
  (w.demo?note('图表包含离线历史样本，不计入项目当前的轮次预算。'):'');
}
function usageDetails(w,activity){
 const accounts=w.accounts.filter(a=>a.state==='ready');
 const selected=accounts.find(a=>a.id===V.group);
 const options=[['all','全部请求'],...accounts.map(a=>[a.id,a.name+' · '+a.provider])];
 const groups=new Map();
 for(const r of activity.records){
  const owner=usageOwner(r,w);
  if(selected&&selected!==owner)continue;
  const kind=r.history?'历史样本':r.rejected?'限流 · 缺报':r.extra?'顾问请求':r.temporary?'仅本轮':'主请求';
  const key=[r.model,kind,owner?.id].join('/');
  if(!groups.has(key))groups.set(key,{model:r.model,owner,kind,records:[],requests:0});
  const group=groups.get(key);group.records.push(r);group.requests+=r.count;
 }
 const rows=[...groups.values()].sort((a,b)=>a.kind==='历史样本'&&b.kind!=='历史样本'?1:
  a.kind!=='历史样本'&&b.kind==='历史样本'?-1:b.requests-a.requests);
 const fields=['实际模型与归属','请求','输入','输出','缓存读','缓存写','费用'];
 const data=rows.map(({model,kind,owner,records,requests})=>{
  const name=staticModels.find(m=>m.id===model)?.title||'模型未上报';
  const label=owner?owner.name+' · '+kind:['主请求','仅本轮'].includes(kind)?kind+' · 归属不可用':kind;
  const tokens=['input','output','cacheRead','cacheWrite'].map(k=>'<td>'+usageCount(usageMetric(records,k))+'</td>').join('');
  return '<tr><td>'+text(esc(name),esc(label))+'</td><td>'+nf(requests)+'</td>'+tokens+
   '<td>'+usageAmount(usageMetric(records,'cost'))+'</td></tr>';
 }).join('');
 const table='<div class="tablewrap"><table><thead><tr>'+fields.map(x=>'<th>'+x+'</th>').join('')+
  '</tr></thead><tbody>'+data+'</tbody></table></div>';
 const totals=rows.reduce((sum,r)=>sum+r.requests,0);
 return heading('请求记录 · '+nf(totals)+' 条',select('group',options,selected?.id||'all','按获准账号筛选'))+
  (data?table:empty('暂无匹配记录',selected?'此账号没有可确认归属的请求。':'发送示例消息后可在这里查看。','chart'))+
  note('按 SDK 记录统计，同一请求内的重试不另计。输入、输出和缓存以 Token 计，费用以美元计。缺报显示“—”。')+
  note('账号筛选只包含已确认归属的主请求。历史样本、顾问和缺报请求仅计入汇总。')+
  (selected?'':usageReceipt(w));
}
function usageReceipt(w){
 const last=w.last;
 if(!last)return '';
 const original=staticModels.find(m=>m.id===last.original),actual=staticModels.find(m=>m.id===last.model);
 const owner=usageOwner(last,w);
 return heading('最近一轮',last.temporary?'仅本轮覆盖':'会话选择')+
  block(row('受理模型',esc(original?.title||'—'),'按此模型预留 1 轮。')+
   row('实际回答',esc(actual?.title||'—'),esc(last.action))+
   row('确认账号',esc(owner?.name||'归属不可用'))+
   row('实际思考档位',esc(last.effort?effortText(last.effort):'—'))+
   row('顾问调用',tag(last.advisor?'1 次':'未调用'),'单独计入请求，不重复预留主轮。'));
}
function usageLimits(w){
 const budgets=staticModels.map(m=>{
  const item=usageBudget(m.id,w,true);
  const active=available(m,w);
  const status=!active?'账号不可用':item?.paused?'已暂停':!item?'上限未上报':item.reserved?'已预留 1 轮':'剩余轮次';
  const meter=item?bar(100*item.remaining/Math.max(item.limit,1),item.paused?'low':''):'';
  return '<div class="row usageBudget">'+logo(getProvider(m.provider),18)+text(esc(m.title),esc(m.provider))+
   '<div class="budgetGauge">'+meter+'</div>'+text(item?nf(item.remaining)+' / '+nf(item.limit)+' 轮':'—',status)+'</div>';
 }).join('');
 const accounts=w.accounts.filter(a=>a.state==='ready');
 const policies=accounts.map(a=>{
  const pinned=w.pins[a.provider]===a.id;
  const reserve=Number.isFinite(a.reserve)?nf(a.reserve)+'%':'—';
  return '<div class="row usagePolicy">'+logo(getProvider(a.provider),18)+text(esc(a.name),esc(a.provider)+(pinned?' · 已固定':''))+
   text(usageCount(a.priority),'优先级')+text(reserve,'保留比例')+'</div>';
 }).join('');
 return heading('项目剩余轮次',tag('只读'))+block(budgets)+
  note('主轮按受理模型预留，耗尽即暂停。限流时仅允许已获授权的备用模型接手，顾问调用单独记录。')+
  heading('账号策略',quiet('section:accounts','管理账号'+icon('right',13)))+
  block(policies||row('当前没有可用账号'))+
  note('优先级和保留比例来自项目授权策略。固定的账号失效后，需明确恢复自动选择。','','lock');
}
// An isolated provider sample mirrors the two SDK windows. It is unrelated
// to the project accounts and is never stored in their activity or budgets.
function usagePersonal(){
 const headingLine=heading('Kimi Code',tag('个人授权示例'));
 if(incident==='missing'||incident==='expired'||incident==='failed'){
  const message=incident==='expired'?'个人授权已过期':incident==='failed'?'额度读取失败':'供应商暂未返回额度';
  return headingLine+block(row('额度余额',tag('—'),message)+row('下次重置',tag('—')))+
   note('没有可用报告，已隐藏以前的余额。','warm','warning');
 }
 const now=Date.now();
 if(!V.usageReset||V.usageReset<=now)V.usageReset=now+5*3600000;
 const reset=new Date(V.usageReset);
 const resetText=reset.toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
 const windows=[['总额度',81,100],['5 小时窗口',20,200]];
 const cards=windows.map(([name,remaining,limit])=>{
  const ratio=100*remaining/limit;
  return '<div class="providerWindow"><div class="line"><h3>'+name+'</h3><span class="spacer"></span>'+
   tag(ratio+'% 剩余',ratio<=10?'warm':'ok')+'</div>'+
   '<div class="quotaNumber"><b>'+nf(remaining)+'</b> / '+nf(limit)+'</div>'+bar(ratio,ratio<=10?'low':'')+
   '<small>已用 '+nf(limit-remaining)+' · '+esc(resetText)+' 重置</small></div>';
 }).join('');
 return headingLine+'<div class="providerWindows">'+cards+'</div>'+
  note('供应商没有标明额度单位，以上数值按原报告展示。')+
  heading('额度管理')+block(row('货币余额',tag('—'),'未报告货币单位或金额。')+
   row('手动重置',tag('未授权'),'查看和刷新报告不会兑换额度。'))+
  note('此页仅展示个人授权报告样本，不关联项目账号、轮次或用量。','','lock');
}
function usageContent(){
 const w=V.working,personal=V.usageDomain==='personal';
 const tabs=seg('sub',[['overview','概览'],['details','明细'],['limits','预算与限额']],V.tab);
 const domain=select('usageDomain',[['project','当前项目'],['personal','个人授权示例']],personal?'personal':'project','切换用量范围');
 const stamp=V.refreshed?'已刷新示例':'离线示例';
 const tools='<div class="toolsline compact">'+domain+(personal?'':tabs)+'<div class="spacer"></div>'+
  '<small>'+stamp+'</small>'+quiet('refresh',icon('reset',14)+'刷新',readOnly)+'</div>';
 let body;
 if(personal)body=usagePersonal();
 else{
  const missing=incident==='missing'?note('本次用量缺报。保留可核实的请求数，隐藏未知费用和 token 数。','warm','warning'):'';
  const paused=incident==='quota'?note('预算耗尽情景已开启，下一次发送会被拦下。','warm','warning'):'';
  body=missing+paused+(V.tab==='limits'?usageLimits(w):
   V.tab==='details'?usageDetails(w,usageActivity(w)):usageOverview(w,usageActivity(w)));
 }
 const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
 return '<div class="usage inlineUsage">'+tools+body+note('本地时区 · '+esc(zone),'','clock')+'</div>';
}
