"use strict";
const actionScope=[['session','当前会话'],['once','仅本轮']];
const roleNames={default:'默认',smol:'轻量',slow:'深度思考',vision:'视觉',plan:'规划',commit:'提交',tiny:'微型模型',memory:'记忆',task:'子任务',advisor:'顾问',widget:'任务小组件',image:'图像生成',web:'网络搜索',speech:'语音合成',dictation:'语音听写',judge:'评判'};
const tabButton=(a,list,id)=>seg(a,list,id);
const capName=(f,t)=>tag(f===null?t+'未知':f?t:'不支持'+t,f===null?'warm':f?'ok':'');
const effortText=e=>levels[e]||'无档位';
function modelSelect(name,id,label){return select(name,modelOptions(),id,label,readOnly)}
function roleEditor(){
 const w=V.working, editable=!readOnly;
 const rows=groupOrder(w).map(p=>{
  const {m,level,error}=groupModelStatus(w,p);
  return card('preset:'+w.presets.indexOf(p),esc(p.name),error||m.title+' · '+showLevel(level,'无思考档位')+' · '+Object.keys(p.roles).length+' 项角色',
    icon('layers',18),groupCurrent(w)===p.name?icon('tick'):error?tag('不可用','warm'):p.readOnly?tag('工作区'):tag('使用'),groupCurrent(w)===p.name,!editable||!!error);
 }).join('');
 return heading('模型预设',quiet('newPreset','另存为…',!editable))+
 block((rows||empty('没有已保存的预设','在模型中心按 S 保存一组角色和默认思考档位。','layers'))+
 (w.preset?row('不使用预设',quiet('leavePreset','退出预设',!editable),'恢复配置中的角色及默认档位。'):''))+
 heading('采样与思考')+block(row('温度与默认档位',quiet('omp:model','查看模型设置'),'由供应商和模型决定支持的参数。'))+
 heading('角色')+block(row('分配模型',quiet('openHub:roles','管理角色…'),'在模型中心修改角色、思考档位和备用顺序。'));
}
function cycleEditor(){
 const w=V.working;
 return heading('轮换顺序',quiet('openHub:roles','编辑…',readOnly))+
 block(w.rotation.map((id,index)=>{
  const m=resolveRole(id,w);
  return row((index+1)+'　'+esc(roleTitle(id)),tag(m?.label||'未分配'),esc(id)+(w.roleLevels[id]?' · '+showLevel(w.roleLevels[id]):''));
 }).join('')||empty('尚未加入轮换','在角色页选择一行，按 C 加入。','swap'))+
 note('在输入框按 ⌃P 正向轮换，按 ⌃⇧P 反向轮换。轮换顺序与预设分开管理。');
}
function policyEditor(){
 const w=V.working;
 const back=w.fallbackGrant&&w.enabledFallbacks&&value('retry.modelFallback',w);
 const renderChain=([id,targets],role)=>row(role?esc(roleTitle(id)):esc(centerChainName(id)),tag(targets.length+' 项'),targets.map(t=>esc(byModel(t.id)?.title||'不可用')+(t.effort?' · '+showLevel(t.effort):'')).join(' → '));
 const chains=[...Object.entries(w.roleChains).filter(e=>e[1].length).map(e=>renderChain(e,true)),...Object.entries(w.modelChains).filter(e=>e[1].length).map(e=>renderChain(e,false))];
 return heading('备用顺序',quiet('openHub:roles','管理备用链…'))+block(row('失败后使用备用模型',tag(back?'允许':w.fallbackGrant?'策略已关闭':'上层未授权',back?'ok':''),'仅在上层授权、模型和账号均可用时生效。')+
 (chains.join('')||row('未指定备用模型',tag('已关闭'))))+
 heading('顾问')+block(row('顾问模型',quiet('openHub:roles','分配角色…'),resolveRole('advisor',w)?.title||'未分配')+
 row('独立请求和用量',tag(w.advisorAllowed?'已授权':'未授权'),'分配角色不会开启顾问。需要工作区另行授权。'));
}
function modelAction(id,v,a){
 const w=V.working;
 switch(id){
 case 'model':V.selected=v;V.effort=v===w.model?w.effort:modelBy(v).effort;break;
 case 'scope':V.scope=v;break;
 case 'clearOnce':if(sheets.length){V.resetOnce=true;V.proposed=null;popSheet(true)}else{oneTurn=null;closePage()}return;
 case 'saveModel':applySaved('模型偏好已应用');return;
 case 'preset':{const p=w.presets[+v];if(p)activatePreset(w,p.name);break}
 case 'leavePreset':activatePreset(w,'');break;
 case 'newPreset':pushSheet('models','roles');hubAction('savePreset');return;
 case 'shift':{const i=+v,j=i+Number(a);[w.rotation[i],w.rotation[j]]=[w.rotation[j],w.rotation[i]];break}
 case 'enlist':w.rotation.push(v);break;
 case 'unlist':w.rotation.splice(+v,1);break;
 case 'grant':if(w[v])w[v]=false;else{const m=modelBy(v==='advisorAllowed'?w.roles.advisor:w.fallback);confirmBox('允许调用 '+m.title+'？','仅适用于当前示例项目的 '+esc(m.provider)+'。辅助调用会单独计量。','允许',()=>{w[v]=true;w[v==='advisorAllowed'?'advisorAccount':'fallbackAccount']=chosen(m.provider,w)?.id;render()});return}break;
 }
 render();
}
