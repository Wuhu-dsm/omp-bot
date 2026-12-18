/** 编辑器只挂载一次，切换会话只交接原文和选区。 */
import { $, focusAt } from './ui.js';
import { composerHTML, drawComposer, readDraft, updateSend } from './composer.js';
import { draft, example } from './story.js';

let composing = false;
/** 组合过程中 Enter 和 Esc 均由输入法消费。 */
export function inComposition(e) { return e.isComposing || e.keyCode === 229 || composing; }

/** 换行交给浏览器原生处理，中文确认键不是发送动作。 */
export function setupInput(state, send) {
  $('#composer').innerHTML = composerHTML();
  const prompt = $('#prompt');
  prompt.addEventListener('compositionstart',()=>{ composing = true; });
  prompt.addEventListener('compositionend',()=>{ composing = false; });
  prompt.oninput = () => {
    readDraft(state.current);
    updateSend(state.current);
  };
  prompt.onselect = () => readDraft(state.current);
  prompt.onkeydown = e => {
    if (inComposition(e) || e.key !== 'Enter' || e.shiftKey || e.altKey) return;
    if ((e.ctrlKey || e.metaKey) !== (state.sendKey === 'Ctrl')) return;
    e.preventDefault();
    if (!e.repeat) send();
  };
}

/** 撤回时保留输入框刚写的内容和附件，不覆盖其他草稿。 */
export function editDraft(chat, {act,index,value}) {
  const current = chat.draft;
  if (act === 'remove') current.files.splice(current.files.indexOf(value),1);
  if (act === 'sample') chat.draft = draft(example,current.files);
  if (act === 'withdraw') {
    const [item] = chat.queue.splice(Number(index),1);
    chat.draft = draft([item.text,current.text].filter(Boolean).join('\n'), [...new Set([...item.files,...current.files])]);
    if (!current.text) {
      chat.model = item.model;
      chat.mode = item.mode;
      chat.permission = item.permission;
    }
  }
  drawComposer(chat);
  focusAt($('#prompt'));
}
