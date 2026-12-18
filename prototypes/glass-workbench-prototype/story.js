/** 仅用于离线试用的固定情节；没有 SDK、项目 IO 或模型请求。 */
export const example = '修复重复请求，给我看改动和依据';
let sequence = 0;

/** 保留原文及反向选区。 */
export function draft(text = '', files = []) {
  return { text, files, start:text.length, end:text.length, direction:'none' };
}

function conversation(id, title, time) {
  return { id, title, time, project:'atlas', model:'Atlas Pro', permission:'逐次确认', mode:'执行',
    folds:new Set(), turns:[], queue:[], draft:draft(), drawer:{ open:false, expanded:false, active:'', tabs:[] } };
}

/** 直达场景共用交互，不额外绘制评审画面。 */
export function initialState(scene) {
  const cache = conversation('cache','排查缓存穿透','10:24');
  const error = conversation('error','收拢错误提示','昨天');
  error.unread = true;
  const pin = conversation('audit','梳理并发读取逻辑','周一');
  pin.pinned = true;
  pin.turns.push({id:'audit1', text:'只分析同键并发，不改文件。', files:[], stage:'summary', mode:'分析', permission:'只读'});
  const welcome = conversation('','','');
  const chats = [cache,error,pin];
  let current = welcome;
  if (scene === 'reading' || scene === 'review') current = cache;
  if (scene === 'review') {
    const file = 'src/cache.ts';
    cache.drawer = { open:true, expanded:false, active:file, tabs:[{key:file,file,mode:'source',origin:'cache-42'}] };
  }
  if (scene === 'approval') {
    current = conversation('edit','修复重复请求','刚刚');
    current.turns.push({id:'edit1',text:example,files:[],stage:'ask',mode:current.mode,permission:current.permission});
    chats.unshift(current);
  }
  return { chats, current, welcome, folded:new Set(), sendKey:'Enter' };
}

/** 没有创建会话前，欢迎页自身保留暂存草稿。 */
export function begin(state) {
  const c = state.current;
  if (c.id) return;
  c.id = `session${++sequence}`;
  c.title = Array.from(c.draft.text.trim().replace(/\s+/g, ' ')).slice(0,32).join('');
  c.time = '刚刚';
  state.chats.unshift(c);
  state.folded.delete(c.project);
  state.welcome = conversation('','','');
  state.welcome.project = c.project;
}

/** 回执只交回发起它的会话；停止会撤销下一段的计时。 */
export function activeStage(chat) {
  const stage = chat.turns.at(-1)?.stage;
  return ['start','read','ask'].includes(stage) ? stage : null;
}

/** 按发送时快照排队，不让后续改选项改变前一条的范围。 */
export function submit(chat, publish) {
  const { text, files } = chat.draft;
  const { mode, permission, model } = chat;
  const entry = {text, files, mode, permission, model};
  chat.draft = draft();
  if (activeStage(chat)) chat.queue.push(entry);
  else play(chat,entry,publish);
}

function play(chat, entry, publish) {
  const turn = { ...entry, id:`t${++sequence}`, stage:'start' };
  chat.turns.push(turn);
  chat.timer = setTimeout(() => {
    turn.stage = 'read';
    publish(chat,'已读取样例文件');
    chat.timer = setTimeout(() => {
      if (entry.mode === '分析' || entry.permission === '只读') finish(chat,'summary',publish);
      else {
        turn.stage = 'ask';
        publish(chat,'等待确认修改');
      }
    }, 1350);
  }, 650);
}

/** 停止后，必须主动恢复或撤回，不自动发下一条。 */
export function resume(chat,publish) {
  play(chat,chat.queue.shift(),publish);
  publish(chat,'继续发送');
}

/** 结束当前轮；停下时暂停队列，未发项仍可撤回。 */
export function finish(chat, stage, publish) {
  clearTimeout(chat.timer);
  chat.turns.at(-1).stage = stage;
  if (chat.queue.length && stage !== 'stopped') play(chat,chat.queue.shift(),publish);
  publish(chat, {done:'已允许，本轮演示完成',denied:'已拒绝',stopped:'已停止',summary:'分析完成'}[stage]);
}
