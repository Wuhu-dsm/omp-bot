/** 欢迎页与会话共用正文、附件和原位主按钮；所有待发内容来自当前草稿。 */
import { FileText, LockKeyhole, Plus, ShieldCheck, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { message, Tooltip } from '../components/ui';
import type { Draft, Permission } from '../model';
import { useWorkbench } from '../store';
import { ModelPicker } from './models';
import { Choice, Down, Picker } from './picker';
import type { PickerKind } from './picker';
import { Targets } from './targets';
import './composer.css';

const permissions = {
  'always-ask-cached': { name: '请求批准', icon: LockKeyhole, hint: '未获授权的操作先询问' },
  yolo: { name: '免审批', icon: ShieldCheck, hint: '通常可写文件、运行命令' },
} as const;
const permissionOrder: Permission[] = ['always-ask-cached', 'yolo'];

const actions = { send: '发送', stop: '停止本轮', steer: '插话', followUp: '排队发送' } as const;
const hasContent = (draft: Draft) => Boolean(draft.text.trim() || draft.files.length);
const selectionOf = (input: HTMLTextAreaElement): NonNullable<Draft['selection']> => [input.selectionStart, input.selectionEnd, input.selectionDirection];
const fileName = (path: string) => path.split(/[\\/]/).at(-1) || path;

/** 在欢迎页底部或会话 Dock 下方显示当前草稿。 */
export function Composer() {
  const active = useWorkbench((state) => state.active);
  const draftCwd = useWorkbench((state) => state.project.cwd);
  const chat = useWorkbench((state) => state.chats.find((item) => item.id === state.active));
  const draft = useWorkbench((state) => state.chats.find((item) => item.id === state.active)?.draft ?? state.welcome);
  const model = useWorkbench((state) => draft.model ?? state.models[0]);
  const sendKey = useWorkbench((state) => state.prefs.sendKey);
  const mode = useWorkbench((state) => state.prefs.mode);
  const input = useRef<HTMLTextAreaElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<PickerKind | null>(null);
  const menus = { current: menu, set: setMenu };
  const content = hasContent(draft);
  const action = !chat?.running || chat.blocked ? 'send' : content ? mode : 'stop';
  const allowed = action === 'stop' || (!chat?.blocked && content && Boolean(model));
  const shortcut = action === 'stop' ? 'Esc' : sendKey === 'ctrl_enter' ? 'Ctrl+Enter' : 'Enter';
  const hint = chat?.blocked ? '连接恢复后可发送' : actions[action];
  const permission = permissions[draft.permission];
  const PermissionIcon = permission.icon;
  // 计费用量可能叠加了同一段前缀；窗口占用只使用同一模型最近一次 SDK 快照。
  const turns = chat?.turns;
  const context = turns?.at(chat?.running && turns.at(-1)?.ended === undefined ? -2 : -1)?.context;
  const usage = context && context.provider === model?.provider && context.modelId === model.id ? context : undefined;
  const limit = usage?.contextWindow || model?.contextWindow || 0;
  const percent = usage && limit ? Math.min(100, Math.round(usage.tokens / limit * 100)) : undefined;

  useLayoutEffect(() => {
    setMenu(null);
    const state = useWorkbench.getState();
    const selection = (state.chats.find((item) => item.id === active)?.draft ?? state.welcome).selection;
    const field = input.current;
    if (field) field.setSelectionRange(...(selection ?? [field.value.length, field.value.length, 'none']));
  }, [active, draftCwd]);

  useEffect(() => {
    // 编辑卡、浮层、系统对话框和输入法优先处理 Escape。
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return;
      const state = useWorkbench.getState();
      if (state.modal || document.querySelector('[role="dialog"], [role="menu"], :popover-open')) return;
      const target = event.target;
      if (target instanceof Element && target !== input.current &&
          target.closest('input, textarea, select, [contenteditable=true], .dk-panels')) return;
      const current = state.chats.find((item) => item.id === state.active);
      if (!current?.running || current.blocked || hasContent(current.draft)) return;
      event.preventDefault();
      state.stop();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);

  function execute() {
    if (!allowed) return;
    const state = useWorkbench.getState();
    if (state.active !== active) return;
    if (action === 'stop') state.stop();
    else {
      if (!draft.model && model) state.edit({ model });
      state.submit();
    }
  }

  function typeKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || event.key !== 'Enter' ||
        event.shiftKey || event.altKey || (sendKey === 'ctrl_enter') !== (event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (!event.repeat && action !== 'stop') execute();
  }

  function attach(files: FileList) {
    const state = useWorkbench.getState();
    if (state.active !== active) return;
    const paths = new Set(draft.files);
    let missing = false;
    for (const file of files) {
      const path = state.client.workspace.filePath(file);
      if (path) paths.add(path);
      else missing = true;
    }
    if (paths.size !== draft.files.length) state.edit({ files: [...paths] });
    if (missing) message.warning('无法获取部分附件的本机路径');
    input.current?.focus({ preventScroll: true });
  }

  return <div className="cp-wrap composer-wrap" onDragOver={(event) => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  }} onDrop={(event) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    attach(event.dataTransfer.files);
  }}>
    {!active && <Targets menus={menus} />}
    <div className="cp-edge"><div className="cp-editor">
      <div className="cp-files">{draft.files.map((path, index) => <button type="button" key={path} data-remove={index}
        title={path} aria-label={`移除 ${fileName(path)}`} onClick={() => {
          useWorkbench.getState().edit({ files: draft.files.filter((file) => file !== path) });
          input.current?.focus({ preventScroll: true });
        }}><FileText className="cp-icon" aria-hidden="true" /><span className="cp-label">{fileName(path)}</span>
        <X className="cp-icon" aria-hidden="true" /></button>)}</div>
      <textarea id={active ? 'chatInput' : 'welcomeInput'} ref={input} rows={1} placeholder="描述你的任务…" aria-label="输入任务"
        value={draft.text} onKeyDown={typeKey} onChange={(event) => useWorkbench.getState().edit({
          text: event.currentTarget.value, selection: selectionOf(event.currentTarget),
        })} onSelect={(event) => {
          if (useWorkbench.getState().active !== active) return;
          const next = selectionOf(event.currentTarget);
          if (next.some((value, index) => value !== draft.selection?.[index])) useWorkbench.getState().edit({ selection: next });
        }} />
      <div className="cp-bar">
        <input type="file" id="attachmentInput" ref={filesInput} multiple hidden onChange={(event) => {
          if (event.currentTarget.files) attach(event.currentTarget.files);
          event.currentTarget.value = '';
        }} />
        <Tooltip text="添加文件"><button id="attachBtn" type="button" className="cp-control" aria-label="添加文件"
          onClick={() => filesInput.current?.click()}><Plus className="cp-icon" aria-hidden="true" /></button></Tooltip>
        <ModelPicker model={model} remembered={draft.levels} menus={menus} />
        <div className="cp-space" />
        <Picker kind="permissions" id="permissionTrigger" label="选择权限" hint={permission.name} alignEnd menus={menus}
          trigger={<><PermissionIcon className="cp-icon" aria-hidden="true" /><span className="cp-label">{permission.name}</span><Down /></>}>
          {(close) => permissionOrder.map((value) => {
            const item = permissions[value];
            return <Choice key={value} value={value} label={item.name}
              icon={item.icon} subtitle={item.hint} selected={value === draft.permission} onChoose={() => {
                useWorkbench.getState().edit({ permission: value });
                close();
              }} />;
          })}
        </Picker>
        <Picker kind="context" id="contextTrigger" label="查看上下文" alignEnd menus={menus}
          hint={percent !== undefined ? `上下文占用 ${percent}%` : '暂无上下文用量'} trigger={
            <svg className="cp-meter" viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="7.3" /><circle cx="10" cy="10" r="7.3" pathLength="100" strokeDasharray={`${percent ?? 0} 100`} />
            </svg>}>
          {() => <div className="cp-usage"><strong>上下文用量<span>{percent !== undefined ? `${percent}%` : '暂无数据'}</span></strong>
            <progress max={100} value={percent ?? 0} aria-label="上下文用量" />
            {usage ? usage.tokens.toLocaleString('zh-CN') : '未知'} / {limit ? limit.toLocaleString('zh-CN') : '未知'} 词元
            <small>{usage ? '截至上轮结束，不含未发送的内容' : '本轮结束后由内核报告'}</small>
          </div>}
        </Picker>
        <Tooltip text={hint} shortcut={allowed ? shortcut : undefined}>
          <button type="button" id={active ? 'sendChatBtn' : 'welcomeSendBtn'} className="cp-send" disabled={!allowed}
            data-action={action} aria-label={hint} onClick={(event) => { if (event.detail < 2) execute(); }}>
            <svg className={`cp-icon cp-${action === 'stop' ? 'stop' : 'arrowUp'}`} viewBox="0 0 24 24" aria-hidden="true"
              fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
              <path d={action === 'stop' ? 'M7 5h10q2 0 2 2v10q0 2-2 2H7q-2 0-2-2V7q0-2 2-2Z' : 'M12 20V4m-7 7 7-7 7 7'} />
            </svg>
          </button>
        </Tooltip>
      </div>
    </div></div>
  </div>;
}
