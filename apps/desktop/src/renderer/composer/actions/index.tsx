/** 主输入器的键盘建议使用原生选区；冷态文件查询不依赖对话生命周期。 */
import type { ProviderScope } from '@omp-bot/protocol';
import {
  BarChart2, Clock, Command, Copy, Crosshair, Eraser, FileText, GitFork, Globe, History, Layers,
  Lightbulb, ListChecks, Minimize2, Pause, Pin, Plus, Settings, Shield, Sparkles, Timer, Users,
} from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { LoadingState } from '../../components/ui';
import { cn } from '../../lib/cn';
import type { Draft } from '../../model';
import { textOffset } from '../image-editor';
import type { DraftEditor } from '../use-draft-editor';
import { useWorkbench } from '../../store';
import { slashCompletions, type SlashEntry } from './catalog';
import { requestFileMatches } from './file-matches';
import {
  INPUT_ACTION_LABEL,
  INPUT_ACTION_NAME,
  INPUT_ACTION_OPTION_FILE,
  INPUT_ACTION_OPTION_SLASH,
  INPUT_ACTION_PATH,
  INPUT_ACTIONS_BASE,
  INPUT_ACTIONS_EMPTY,
  INPUT_ACTIONS_FILE,
  INPUT_ACTIONS_FOOTER,
  INPUT_ACTIONS_HEADER,
  INPUT_ACTIONS_LIST_FILE,
  INPUT_ACTIONS_LIST_SLASH,
  INPUT_ACTIONS_SLASH,
  INPUT_ACTIONS_TITLE,
} from './styles';
import { fileCompletion, insertFile } from './tokens';
import type { FileCompletion } from './tokens';

function SlashIcon({ name }: { /** 命令名称。 */ name: SlashEntry['name'] }) {
  const props = { size: 15, strokeWidth: 1.75, 'aria-hidden': true as const };
  switch (name) {
    case 'plan': return <ListChecks {...props} />;
    case 'plan-review': return <FileText {...props} />;
    case 'precise': return <Crosshair {...props} />;
    case 'goal': case 'guided-goal': case 'loop': return <Timer {...props} />;
    case 'compact': case 'shake': return <Minimize2 {...props} />;
    case 'schedule': return <Clock {...props} />;
    case 'browser': return <Globe {...props} />;
    case 'pin': case 'unpin': return <Pin {...props} />;
    case 'fork': case 'branch': case 'wt': case 'tree': return <GitFork {...props} />;
    case 'settings': case 'setup': case 'login': case 'logout': return <Settings {...props} />;
    case 'model': case 'switch': case 'effort': case 'fast': case 'ultrafast': case 'slow': return <Sparkles {...props} />;
    case 'security': return <Shield {...props} />;
    case 'agents': case 'hub': case 'collab': case 'join': case 'leave': return <Users {...props} />;
    case 'jobs': case 'session': case 'context': return <Layers {...props} />;
    case 'usage': case 'wrapped': case 'stats': case 'perf': return <BarChart2 {...props} />;
    case 'resume': case 'changelog': return <History {...props} />;
    case 'new': return <Plus {...props} />;
    case 'clear': case 'fresh': case 'delete': return <Eraser {...props} />;
    case 'copy': return <Copy {...props} />;
    case 'pause': return <Pause {...props} />;
    case 'memory': case 'omfg': case 'advisor': return <Lightbulb {...props} />;
    default: return <Command {...props} />;
  }
}

interface Suggestions {
  /** 输入器上方的浮层。 */ popup: ReactNode;
  /** 仅在实际处理按键时阻止其默认行为。 */ onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void;
}

type Candidate =
  | { kind: 'slash'; query: string }
  | { kind: 'file'; token: FileCompletion; scope: ProviderScope };

interface FileMatches {
  /** 只接受同一次查询对象的结果，切走又切回也不会使用旧结果。 */ candidate: Candidate;
  /** 当前工作区传回的相对路径；失败不回显请求或宿主错误。 */ paths?: readonly string[];
}

const empty: readonly string[] = [];

/** 输入焦点、光标与作用域独立管理；Tab 补全，Enter 调用精选命令或插入文件。 */
export function useInputActions(input: RefObject<HTMLTextAreaElement | null>, draft: Draft, scope: ProviderScope, editor: DraftEditor): Suggestions {
  const active = useWorkbench(state => state.active);
  const planActive = useWorkbench(state => {
    const chat = state.chats.find(c => c.id === state.active);
    return Boolean(chat?.plan && chat.plan.status !== 'inactive');
  });
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const parked = useRef<{
    /** 已选项改写出的唯一正文。 */ text: string;
    /** 应回到的位置。 */ caret: number;
    /** 选中时的草稿范围。 */ target: string;
  }>(null);
  const [focused, setFocused] = useState(false);
  const [composing, setComposing] = useState(false);
  const [dismissed, dismiss] = useState<Candidate>();
  const [chosen, choose] = useState<{ candidate: Candidate; index: number }>();
  const [matches, setMatches] = useState<FileMatches>();
  const { text } = draft;
  const { view } = editor;
  const projected = draft.selection?.[0] ?? view.value.length;
  const start = textOffset(view, projected);
  const end = textOffset(view, draft.selection?.[1] ?? projected);
  const { cwd, tabId, sessionPath } = scope;
  const target = JSON.stringify([active, cwd, tabId, sessionPath]);

  useLayoutEffect(() => {
    if (parked.current?.text !== text || parked.current.target !== target) parked.current = null;
  }, [target, text]);

  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    const focus = () => setFocused(true);
    const blur = () => { setFocused(false); setComposing(false); };
    const compose = () => setComposing(true);
    const finish = () => setComposing(false);
    field.addEventListener('focus', focus);
    field.addEventListener('blur', blur);
    field.addEventListener('compositionstart', compose);
    field.addEventListener('compositionend', finish);
    setFocused(field.ownerDocument.activeElement === field);
    return () => {
      field.removeEventListener('focus', focus);
      field.removeEventListener('blur', blur);
      field.removeEventListener('compositionstart', compose);
      field.removeEventListener('compositionend', finish);
    };
  }, [input, active]);

  const candidate = useMemo<Candidate | undefined>(() => {
    if (projected !== (draft.selection?.[1] ?? projected) ||
        parked.current?.text === text && parked.current.caret === start && parked.current.target === target) return;
    const slash = !view.tokens.length && start === text.length && /^\s*\/([^\s/]*)$/u.exec(text);
    if (slash) return { kind: 'slash', query: slash[1] };
    if (text.trimStart().startsWith('/')) return;
    const before = view.tokens.findLast(token => token.to <= projected)?.offset ?? 0;
    const after = view.tokens.find(token => token.from >= projected)?.offset ?? text.length;
    const match = fileCompletion(text.slice(before, after), start - before, end - before);
    return match && { kind: 'file', token: { ...match, from: match.from + before, to: match.to + before }, scope: { cwd, tabId, sessionPath } };
  }, [target, cwd, tabId, sessionPath, text, start, end, view, projected, draft.selection?.[1]]);
  const visible = focused && !composing && dismissed !== candidate ? candidate : undefined;
  const commands = useMemo(() => visible?.kind === 'slash' ? slashCompletions(visible.query) : undefined, [visible]);

  useEffect(() => {
    if (visible?.kind !== 'file' || !(visible.scope.cwd || visible.scope.tabId || visible.scope.sessionPath)) return;
    let cancel: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      cancel = requestFileMatches(() => window.ompDesktop.input.search(visible.scope, visible.token.query),
        paths => setMatches({ candidate: visible, paths }));
    }, 90);
    return () => {
      window.clearTimeout(timer);
      cancel?.();
    };
  }, [visible]);

  const result = matches?.candidate === visible ? matches : undefined;
  const files = result?.paths ?? empty;
  const length = commands?.length ?? files.length;
  const index = chosen && chosen.candidate === visible ? chosen.index : length ? 0 : -1;
  const optionId = `${id}-option-${index}`;
  const listId = `${id}-list`;
  useLayoutEffect(() => {
    const field = input.current;
    if (!visible || !field) return;
    field.setAttribute('aria-autocomplete', 'list');
    field.setAttribute('aria-controls', listId);
    if (index >= 0) {
      field.setAttribute('aria-activedescendant', optionId);
      list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
    }
    return () => {
      field.removeAttribute('aria-autocomplete');
      field.removeAttribute('aria-controls');
      field.removeAttribute('aria-activedescendant');
    };
  }, [input, visible, listId, optionId, index]);

  function accept(index: number, execute: boolean) {
    const state = useWorkbench.getState();
    const point = editor.point();
    if (!visible || !point || point.selection[0] !== projected || point.selection[1] !== projected || state.active !== active) return;
    if (!active && state.project.cwd !== cwd) return;
    const slashEntry = visible.kind === 'slash' ? commands?.[index] : undefined;
    if (slashEntry?.name === 'goal') {
      dismiss(visible);
      void state.beginGoalCompose();
      state.edit({ text: '', selection: [0, 0, 'none'] });
      input.current?.focus({ preventScroll: true });
      return;
    }
    const needsSpace = !execute && slashEntry && (slashEntry.name === 'guided-goal' || slashEntry.name === 'precise' || slashEntry.name === 'plan' || slashEntry.name === 'schedule');
    const replacement = visible.kind === 'file' && files[index] !== undefined ? insertFile(text, visible.token, files[index]) :
      slashEntry ? { text: `/${slashEntry.name}${needsSpace ? ' ' : ''}`, caret: slashEntry.name.length + (needsSpace ? 2 : 1) } : undefined;
    if (!replacement) return;
    dismiss(visible);
    parked.current = { ...replacement, target };
    const range = visible.kind === 'file' ? visible.token : { from: 0, to: text.length };
    const shift = projected - start;
    editor.replace(point, range.from + shift, range.to + shift, replacement.text.slice(range.from, replacement.caret));
    if (execute && visible.kind === 'slash') state.submit();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!visible || event.defaultPrevented || composing || event.nativeEvent.isComposing || event.keyCode === 229 ||
        event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const { key } = event;
    if (key === 'Escape') {
      event.preventDefault();
      dismiss(visible);
    } else if ((key === 'ArrowDown' || key === 'ArrowUp') && length) {
      event.preventDefault();
      choose({ candidate: visible, index: index < 0 ? (key === 'ArrowDown' ? 0 : length - 1) :
        (index + (key === 'ArrowDown' ? 1 : -1) + length) % length });
    } else if (length && (key === 'Tab' || key === 'Enter' && index >= 0)) {
      event.preventDefault();
      if (!event.repeat) accept(Math.max(index, 0), key === 'Enter');
    }
  }

  if (!visible) return { popup: null, onKeyDown };
  const slash = visible.kind === 'slash';
  const label = slash ? '斜杠命令' : '项目文件补全';
  if (slash) {
    return {
      onKeyDown,
      popup: <section className={cn('input-actions', INPUT_ACTIONS_BASE, INPUT_ACTIONS_SLASH)} aria-label={label} data-input-actions="slash">
        <div className={cn('input-actions-list', INPUT_ACTIONS_LIST_SLASH)} role="listbox" aria-label={label} id={listId} ref={list}>
          {commands?.length ? commands.map((entry, row) => {
            const description = entry.name === 'plan' ? (planActive ? '退出计划模式' : '开启计划模式') : entry.label;
            return <div role="option" key={entry.name} id={`${id}-option-${row}`}
              className={INPUT_ACTION_OPTION_SLASH}
              aria-selected={index === row} data-slash-name={entry.name} data-slash-tui={entry.tuiOnly || undefined}
              data-slash-disabled={!entry.destination || undefined}
              onMouseDown={event => event.preventDefault()} onClick={() => accept(row, true)}>
              <SlashIcon name={entry.name} />
              <span className={cn('input-action-name', INPUT_ACTION_NAME)}>{entry.name}</span>
              <span className={cn('input-action-label', INPUT_ACTION_LABEL)}>{description}</span>
            </div>;
          }) : <div className={cn('input-actions-empty', INPUT_ACTIONS_EMPTY)} role="status">没有匹配的指令</div>}
        </div>
      </section>,
    };
  }
  const noProject = !(visible.scope.cwd || visible.scope.tabId || visible.scope.sessionPath);
  const searching = !length && !noProject && !result;
  const status = length ? `${length} 项` : noProject ? '请先选择项目' :
    !result ? '正在查找项目文件…' : !result.paths ? '无法查找项目文件' : '没有匹配的项目文件';
  return { onKeyDown, popup: <section className={cn('input-actions', INPUT_ACTIONS_BASE, INPUT_ACTIONS_FILE)} aria-label={label} data-input-actions="file">
    <header className={INPUT_ACTIONS_HEADER}><span className={INPUT_ACTIONS_TITLE}><FileText size={15} aria-hidden="true" />{label}</span>
      {searching ? <LoadingState variant="compact" label="正在查找项目文件…" /> : <small className="text-ink-secondary" role="status">{status}</small>}</header>
    <div className={cn('input-actions-list', INPUT_ACTIONS_LIST_FILE)} role="listbox" aria-label={label} id={listId} ref={list}>
      {files.map((path, row) => <div role="option" key={path} id={`${id}-option-${row}`}
        className={INPUT_ACTION_OPTION_FILE}
        aria-selected={index === row} title={path} data-file-match={path}
        onMouseDown={event => event.preventDefault()} onClick={() => accept(row, false)}>
        <FileText size={14} aria-hidden="true" /><span className={cn('input-action-path', INPUT_ACTION_PATH)}>{path}</span>
      </div>)}
    </div>
    <footer className={INPUT_ACTIONS_FOOTER}><span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span><span><kbd>Tab</kbd> 补全</span>
      <span><kbd>Enter</kbd> 补全</span><span><kbd>Esc</kbd> 关闭</span></footer>
  </section> };
}
