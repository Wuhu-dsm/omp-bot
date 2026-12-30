"use strict";
const incidents=[['ok','正常情景'],['readonly','只读窗口'],['failed','授权失败'],['expired','授权过期'],['rate','模拟限流'],['quota','预算耗尽'],['queued','暂缓派发'],['missing','用量缺报']];
const titlePages={login:'登录',setup:'首次设置',accounts:'账号与登录',models:'模型中心',prefs:'设置',access:'权限与配置',usage:'模型用量',report:'本地观察'};
const lookNow=()=>V.working?.look||S.look;
const cat=()=>'<img src="../../../assets/desktop/catboy-'+(lookNow().dark?'dark':'light')+'.svg" alt="catboy">';
function wallpaper(){
 const l=lookNow(),el=document.documentElement;
 applyScene(l,el);
 el.dataset.dark=String(l.dark);el.dataset.motion=String(l.motion);el.dataset.opaque=String(l.opaque);
 el.style.setProperty('--scene','url("../../../assets/desktop/'+sceneId(l)+'.webp")');el.style.setProperty('--editor',l.size+'px');
 el.style.setProperty('--content-font',l.font==='system'?'-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif':l.font==='geist'?'var(--fixed)':'var(--mono)');
 $('#sky').style.opacity=l.scenery?1:0;
}
function sideBar(){
 const nav=(a,i,t,sub=false)=>button(a,icon(i,16)+'<span>'+t+'</span>'+(sub?icon('right',14):''),'navrow');
 return '<aside class="sidebar" '+(narrow?'inert':'')+'><div class="wintitle"><span class="lights"><i></i><i></i><i></i></span><button class="word" data-act="new" title="返回欢迎页">'+cat()+'</button><div class="spacer"></div>'+ib('restart','window','模拟重开窗口')+ib('sidebar','pane','收起侧栏')+'</div>'+
 button('new',icon('plus',17)+'新建会话','new')+'<h3>项目</h3>'+nav('show:access','folder','小岛手记',true)+'<h3>会话</h3><div class="items">'+
 (S.last?button('view:home',icon('chat',15)+'<span>小岛手记的简介</span>','navrow selected'):'<div class="emptylist">暂无会话</div>')+'</div>'+
 nav(S.accounts.length?'show:accounts':'show:setup','user',S.accounts.length?esc(account()?.name||'账号与登录'):'连接供应商')+
 nav('show:prefs','settings','设置')+'</aside>';
}
function compose(){
 const c=liveChoice(),m=modelBy(c.id),a=chosen(m.provider);
 const model=button(S.accounts.length?'quick':'show:setup',(S.accounts.length?logo(getProvider(m.provider),16):icon('cube',16))+'<span>'+(S.accounts.length?(oneTurn?'仅本轮 · ':'')+m.title+(c.effort?' · '+effortText(c.effort):''):'选择模型')+'</span>'+icon('down',12),'model',false,'快速选择模型 · ⌥P');
 const queued=pending?'<div class="queued">'+icon('clock',15)+text('暂缓派发 · '+modelBy(pending.id).title,esc(pending.label))+quiet('cancelPending','撤回',readOnly)+b('sendPending','继续',readOnly)+'</div>':'';
 const chip=imageAttached?'<div class="sample-chip"><img width="26" height="20" alt="示例风景" src="../../../assets/desktop/previews/toussaint.webp">风景示例.webp'+ib('photo','close','移除示例附件')+'</div>':'';
 return '<div class="composer">'+queued+'<div class="contextline"><span>'+icon('computer',14)+'本机</span><span>'+icon('folder',14)+'小岛手记</span><span>'+icon('branch',14)+'main</span><span class="spacer"></span>'+(readOnly?tag('只读','warm'):'')+'</div>'+chip+
 '<textarea rows="2" id="draft" aria-label="消息草稿" maxlength="320" placeholder="'+(S.accounts.length?'给 catboy 发消息…':'登录后即可发送示例消息…')+'" spellcheck="false" autocomplete="off" '+(readOnly?'readonly':'')+'>'+esc(draft)+'</textarea>'+
 '<div class="composebar">'+ib('photo','plus',imageAttached?'移除示例图片':'添加示例图片')+model+(S.accounts.length&&typeof presetTrigger==='function'?presetTrigger():'')+(oneTurn?ib('clearOnce','close','撤销本轮选择'):'')+
 '<span class="spacer"></span>'+button('show:access',icon('shield',16)+'<span>'+'逐次确认'+'</span>','privacy')+
 (S.look.meter&&S.accounts.length?button('show:report','<i></i>','meter-dot',false,'上下文 · '+numText(S.used||0)+' / '+numText(m.capacity)+' token'):'')+
 button('send',icon('up',20),'primary send',readOnly||!!pending||!draft.trim()||a?.state!=='ready','发送示例消息')+'</div></div>';
}
function workspace(){
 const last=S.last;
 const title='<div class="toolbar">'+(narrow?button('sidebar',icon('pane',17),'glass',false,'展开侧栏'):'')+
 '<div class="crumb">小岛手记 <i>/</i> '+(last?'小岛手记的简介':'新建会话')+'</div><div class="spacer"></div><div class="glass">'+ib('sceneToggle','mountain','切换风景背景')+ib('appearance',lookNow().dark?'sun':'moon','切换外观')+'</div></div>';
 const example=!last?'<div class="welcome">'+brandMark()+compose()+'</div>':
 '<div class="transcript" data-scroll="history"><div class="msg">'+(last.image?'[示例图片] ':'')+esc(promptBefore||'已发送的示例消息')+'</div><div class="reply"><strong>小岛手记</strong> 是一个整理旅途见闻与照片的示例项目。'+
 '<div class="caps">'+tag(modelBy(last.model).title,'accent')+tag(effortText(last.effort))+tag(esc(last.label))+(last.temporary?tag('仅本轮','ok'):'')+(last.advisor?tag('含顾问'):'')+'</div>'+
 '<small>'+last.action+(last.original!==last.model?' · 已从 '+modelBy(last.original).title+' 回退':'')+'　'+last.input+' 输入 / '+last.output+' 输出 · '+money(last.cost)+'</small>'+button('details','查看用量 '+icon('right',13),'tiny ghost')+'</div></div><div class="below">'+compose()+'</div>';
 const l=lookNow(),choice=liveChoice(),current=modelBy(choice.id);
 const name=S.accounts.length?current.title+(choice.effort?' · '+effortText(choice.effort):''):'未配置';
 return '<main class="workspace">'+title+(flow?walkGuide():'')+example+'</main><div class="status">'+button('show:usage',icon('meter',15)+(S.accounts.length?'用量':'用量 · 未配置'),'',false,'查看用量 · '+name)+
 (l.memory?'<i></i><span>'+icon('memory',14)+'客户端 190 MiB · 宿主 待机</span>':'')+'<div class="spacer"></div></div>';
}
function walkGuide(){
 const s=S.walk,step=!s.setup?0:!s.override?1:!s.cancelled?2:!s.reopened?3:4;
 const rows=[['先连接示例账号并设置默认模型。','show:setup','开始配置'],['按 '+S.keys.once+' 换一个模型，只发一轮。','once','选择模型'],['更改一项偏好，再点击取消并放弃。','show:prefs','打开设置'],['重开窗口，核对原选择和本轮记录。','restart','模拟重开'],['已完成本地体验，核对模型、用量和权限。','show:report','查看结果']];
 const [t,a,b]=rows[step];return '<div class="walk glass">'+tag('F15 · '+(step+1)+'/5','accent')+'<span>'+t+'</span><span class="spacer"></span>'+button(a,b,'tiny ghost')+ib('quitFlow','close','退出完整体验')+'</div>';
}
function reportPage(){
 const l=S.last,a=l&&account(l.account),m=modelBy(S.model);
 return header('book','本地观察',tag('离线示例'))+scroll('<h1>会话与本轮</h1><p>这里仅展示原型的本地状态。不会连接供应商或触发计费。</p>'+
 heading('当前会话')+block(row('会话模型',tag(m.title,'accent'),esc(m.provider)+' · '+effortText(S.effort))+row('下次发送',tag(modelBy(liveChoice().id).title),oneTurn?'仅本轮覆盖':'沿用会话选择')+row('当前账号',tag(esc(chosen(m.provider)?.name||'未配置')))+row('项目权限',tag('逐次确认'),Object.entries(cfgAllRules(S)).filter(([,v])=>v==='deny').map(([k])=>cfgTools[k]+'已拒绝').join('、')||'沿用项目审批要求'))+
 heading('最近一轮',button('details','查看明细','tiny ghost'))+(l?block(row('请求选择',tag(modelBy(l.original).title),l.temporary?'仅本轮':'当前会话')+row('模拟使用',tag(modelBy(l.model).title,'ok'),esc(l.label)+' · '+effortText(l.effort)+' · '+l.action)+row('端点与请求偏好',tag(esc(l.endpoint)),'采样温度 '+(l.temperature==null||l.temperature===-1?'默认':l.temperature)+' · 速度 '+(l.speed==='none'?'默认':esc(friendly(l.speed))))+row('模拟用量',tag(l.input+l.output+' tokens'),money(l.cost)+(l.advisor?' · 顾问另计':' · 顾问未调用'))):note('还没有发送记录。'))+
 (flow?heading('完整体验')+block([['setup','配置账号和默认模型'],['override','仅本轮选择并发送'],['cancelled','取消修改'],['reopened','重开示例会话']].map(([k,n])=>row(n,S.walk[k]?icon('checkCircle'):tag('待体验'))).join('')):'')+
 (proof.length?heading('本次打开期间')+block(proof.map(p=>row(esc(p.label),tag(esc(p.time)))).join('')):''),'report','pad central')+
 footer('外部请求 0 次',quiet('show:access','权限')+b('close','完成'));
}
function focusFirst(){
 const e=$('#alerts .modal button:not(:disabled)')||$('#configPanel')||$('#sheet [type=search]')||$('#sheet .listrow.selected')||$('#sheet .mc-rows .current')||$('#sheet button:not(:disabled)')||$('#draft');e?.focus({preventScroll:true});
}
let prevPage='';
function render(){
 const prev=document.activeElement,key=prev?.dataset?.field,act=prev?.dataset?.act,isText=prev?.matches('input[type=search],textarea'),selection=isText?[prev.selectionStart,prev.selectionEnd]:null;
 const offsets=Object.fromEntries($$('[data-scroll]').map(e=>[e.dataset.scroll,e.scrollTop]));
 const transition=prevPage!==V.page;
 const before=$('.sectionlink.marked')?.getBoundingClientRect();
 wallpaper();
 const content=({setup:setupPage,login:loginPage,models:modelCenter,prefs:prefsPage,report:reportPage})[V.page]?.();
 if(!mounted||transition||!content||V.page==='prefs'||prev?.closest('#review')){
 $('#shell').className=narrow?'closed':'';$('#shell').innerHTML=sideBar()+workspace();mounted=true}
 $('#shell').inert=!!content||!!dialog;
 $('#sheet').innerHTML=content?'<div class="cover '+(transition?'enter':'')+'" data-act="close"></div><section role="dialog" aria-label="'+titlePages[V.page]+'" class="sheet '+V.page+(V.page==='login'?' '+V.mode:'')+(transition?' animate':'')+'">'+content+'</section>':'';
 $('#sheet').inert=!!dialog;
 $('#review').innerHTML=studioDock();$('#review').inert=!!dialog;
 $('#alerts').innerHTML=dialog?'<div class="cover" data-act="cancelDialog"></div><div role="alertdialog" aria-modal="true" aria-labelledby="prompt" class="modal animate"><span class="round line">'+icon(dialog.danger?'warning':'shield',21)+'</span><h2 id="prompt">'+dialog.title+'</h2><p>'+dialog.msg+'</p>'+dialog.more+'<div class="right">'+quiet('cancelDialog','取消')+button('okDialog',dialog.ok,'primary '+(dialog.danger?'danger':''))+'</div></div>':'';
 $$('[data-scroll]').forEach(e=>{if(!transition&&e.dataset.scroll in offsets)e.scrollTop=offsets[e.dataset.scroll]});
 if(dialog)focusFirst();
 else if(!transition){const hit=key?$$('[data-field]').find(x=>x.dataset.field===key):prev?.id==='draft'?$('#draft'):act?$$('[data-act]').find(e=>e.dataset.act===act&&!e.closest('[inert]')):null;
 if(hit){hit.focus({preventScroll:true});if(selection)hit.setSelectionRange(...selection)}}
 const active=$('.sectionlink.marked'),after=active?.getBoundingClientRect();
 if(!transition&&active&&before&&after&&after.y!==before.y&&lookNow().motion&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  active.querySelector('i')?.animate([{transform:'translateY('+(before.y-after.y)+'px)'},{transform:'none'}],{duration:220,easing:'cubic-bezier(.18,.8,.24,1)'})
 }
 prevPage=V.page;
 if(typeof restorePopover==='function')restorePopover(transition);
}
