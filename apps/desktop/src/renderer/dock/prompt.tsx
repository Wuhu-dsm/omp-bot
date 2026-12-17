/** 编号审批与问卷共用一张停驻卡；题号和编辑内容随来源请求保存。 */
import { ArrowLeft, ArrowRight, Check, ChevronDown, CircleHelp, CornerDownLeft, Mic, ShieldAlert, SquareTerminal, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { message } from '../components/ui';
import { cn } from '../lib/cn';
import type { Request } from '../model';
import { chosenValues, initialDraft, promptReply } from './answers';
import type { Prompt, PromptDraft, Selection } from './answers';
import { Command, IconButton } from './controls';
import type { Reply } from './controls';
import {
  QA_ACTIONS, QA_BOTTOM_MULTI, QA_BOTTOM_SINGLE, QA_CARD_BASE, QA_CARD_EXPANDED,
  QA_CARD_FOLDED, QA_CHECK_ICON, QA_CODE, QA_COMMIT_BTN, QA_CUSTOM_BASE,
  QA_FOLD_AUTO_HIDE, QA_FOLD_BTN, QA_HEADING_BASE, QA_HEADING_MULTI, QA_HEAD_BASE,
  QA_HEAD_EXPANDED, QA_HEAD_FOLDED, QA_HEAD_MULTI_WRAP, QA_INFO_BOX, QA_INFO_MODELS,
  QA_INFO_REASON, QA_KEY_BASE, QA_LABEL, QA_LIST, QA_MESSAGE, QA_NEXT, QA_PAGER,
  QA_PAGER_TEXT, QA_PREV, QA_RECOMMEND, QA_ROW_BASE, QA_ROW_IDLE, QA_ROW_PRESSED,
  QA_SCROLL, QA_SKIP_BTN, QA_SYMBOL_BASE, QA_TAG, QA_TITLE, QA_TITLE_FOLDED,
  QA_TOOLS, QA_WINDOW, QA_WRITE_BASE, QA_WRITE_TEXTAREA_BASE,
} from './prompt-styles';

const saved = new WeakMap<Request, PromptDraft>();
interface PromptProps {
  /** 来源请求完整身份。 */ request: Request;
  /** 已校验的展示和回传结构。 */ prompt: Prompt;
  /** 等待发送回执时禁用交互。 */ busy: boolean;
  /** 回传当前选中请求。 */ reply: Reply;
  /** 停驻卡顶部的并发切换与来源栏插槽。 */ headerSlot?: ReactNode;
  /** 草稿相对初始值发生修改时通知外层标记脏态。 */ onDirtyChange?(dirty: boolean): void;
}

/** 判定当前问卷/审批草稿是否已被用户改动，供多请求页签显示圆点提示。 */
function isDraftModified(prompt: Prompt, draft: PromptDraft): boolean {
  const baseline = initialDraft(prompt);
  if (draft.page !== baseline.page) return true;
  return draft.answers.some((item, index) => {
    const init = baseline.answers[index]!;
    return item.custom !== init.custom || item.skipped !== init.skipped || item.text.trim() !== init.text ||
      item.selected.length !== init.selected.length || item.selected.some((value, i) => value !== init.selected[i]);
  });
}

/** 逐题显示答案，最后一页才向 Worker 回传整个问卷。 */
export function PromptCard({ request, prompt, busy, reply, headerSlot, onDirtyChange }: PromptProps) {
  const [draft, setDraft] = useState(() => saved.get(request) ?? initialDraft(prompt));
  const { page, folded } = draft;
  const { questions, approval } = prompt;
  const fallbackInfo = prompt.kind === 'usage_fallback' ? prompt.usageFallback : undefined;
  const question = questions[page]!;
  const answer = draft.answers[page]!;
  const pages = questions.length;
  const last = page === pages - 1;
  const denial = prompt.alternative ? (prompt.scopes?.indexOf('deny') ?? -1) : -1;
  const custom = denial !== -1 ? denial : question.custom ? question.options.length : -1;
  const selectedCustom = denial !== -1 ? answer.selected.includes(denial) : answer.custom;
  const customName = approval ? '拒绝并说明替代做法' : '填写其他答案';
  const valid = answer.selected.length > 0 || (answer.custom && Boolean(answer.text.trim()));
  const card = useRef<HTMLFormElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const other = useRef<HTMLTextAreaElement>(null);
  const focusNextPage = useRef(false);
  const [direction, setDirection] = useState(0);
  const update = (next: PromptDraft) => {
    saved.set(request, next);
    setDraft(next);
    onDirtyChange?.(isDraftModified(prompt, next));
  };
  const replaced = (selection: Selection) => draft.answers.map((item, index) => index === page ? selection : item);

  useLayoutEffect(() => {
    const area = scroll.current;
    const wrap = area?.parentElement;
    if (!area || !wrap) return;
    area.scrollTop = 0;
    const measure = () => {
      const { scrollTop, scrollHeight, clientHeight } = area;
      const more = scrollHeight - clientHeight;
      wrap.toggleAttribute('data-above', scrollTop > 1);
      wrap.toggleAttribute('data-below', scrollTop < more - 1);
      wrap.toggleAttribute('data-rail', more > 1 && area.offsetWidth === area.clientWidth);
      if (more > 1) {
        wrap.style.setProperty('--qa-top', `${100 * scrollTop / scrollHeight}%`);
        wrap.style.setProperty('--qa-height', `${100 * clientHeight / scrollHeight}%`);
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    if (area.lastElementChild) observer.observe(area.lastElementChild);
    area.addEventListener('scroll', measure);
    measure();
    if (focusNextPage.current) {
      focusNextPage.current = false;
      const target = card.current?.querySelector<HTMLElement>('[data-pick][aria-pressed=true]') ??
        card.current?.querySelector<HTMLElement>('[data-pick]');
      (target ?? card.current)?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
    }
    return () => {
      observer.disconnect();
      area.removeEventListener('scroll', measure);
    };
  }, [page, folded]);

  function go(delta: number, answers = draft.answers, focus = false) {
    const next = page + delta;
    if (busy || next < 0 || next >= pages) return;
    focusNextPage.current = focus;
    setDirection(delta);
    update({ answers, page: next, folded: false });
  }

  function choose(index: number, toggle: boolean): Selection {
    if (index === custom && denial < 0) return { ...answer,
      selected: question.multi ? answer.selected : [], custom: !(question.multi && toggle && answer.custom), skipped: false,
    };
    if (!question.multi) return { ...answer, selected: [index], custom: false, skipped: false };
    const selected = answer.selected.includes(index) ? answer.selected.filter((value) => value !== index) :
      [...answer.selected, index].sort((a, b) => a - b);
    return { ...answer, selected, custom: answer.custom && Boolean(answer.text.trim()), skipped: false };
  }

  function pick(index: number, options: { /** 是否将焦点移入选项。 */ focus?: boolean; /** 重复选择多选项时取消。 */ toggle?: boolean } = {}) {
    if (busy) return;
    const next = choose(index, options.toggle ?? false);
    update({ ...draft, answers: replaced(next) });
    if (!options.focus) return;
    const focus = index === custom && (next.custom || next.selected.includes(index)) ? other.current :
      card.current?.querySelector<HTMLElement>(`[data-pick="${index}"]`);
    focus?.focus({ preventScroll: true });
    if (focus?.closest('.qa-scroll')) focus.scrollIntoView({ block: 'nearest' });
  }

  function finish(selection: Selection = answer, skip = false) {
    if (folded || busy) return;
    const selected = skip ? { selected: [], custom: false, text: '', skipped: true } : selection;
    if (!skip && !chosenValues(question, selected).length) return;
    const answers = replaced(selected);
    if (!last) go(1, answers, true);
    else reply(...promptReply(prompt, answers, skip && prompt.method !== 'form'));
  }

  function keyboard(event: KeyboardEvent<HTMLFormElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { target, key } = event;
    if (!(target instanceof HTMLElement)) return;
    if (key === 'Escape' && !folded) {
      event.preventDefault();
      event.stopPropagation();
      update({ ...draft, folded: true });
      card.current?.querySelector<HTMLElement>('[data-fold]')?.focus({ preventScroll: true });
      return;
    }
    if (busy || folded) return;
    if (key === 'Enter' && event.repeat) { event.preventDefault(); return; }
    const typing = target === other.current;
    if (key === 'Enter' && !event.shiftKey && (typing || target === card.current || target.hasAttribute('data-pick'))) {
      event.preventDefault();
      if (typing) {
        const choice = selectedCustom ? answer : choose(custom, false);
        if (!selectedCustom) update({ ...draft, answers: replaced(choice) });
        finish(choice);
      } else if (target.getAttribute('aria-pressed') === 'false') pick(Number(target.dataset.pick), { focus: true });
      else finish();
      return;
    }
    if (typing) return;
    if (pages > 1 && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      event.preventDefault();
      if (!event.repeat) go(key === 'ArrowRight' ? 1 : -1, draft.answers, true);
      return;
    }
    if (/^[1-9]$/.test(key)) {
      const index = Number(key) - 1;
      if (!card.current?.querySelector(`[data-pick="${index}"]`)) return;
      event.preventDefault();
      if (!event.repeat) pick(index, { focus: true, toggle: true });
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      const options = [...(card.current?.querySelectorAll<HTMLButtonElement>('[data-pick]') ?? [])];
      if (!options.length) return;
      event.preventDefault();
      const index = options.indexOf(target as HTMLButtonElement);
      const next = (index + (key === 'ArrowDown' ? 1 : index < 0 ? 0 : -1) + options.length) % options.length;
      options[next]?.focus({ preventScroll: true });
      options[next]?.scrollIntoView({ block: 'nearest' });
    }
  }

  const row = (label: string, index: number) => {
    const scope = prompt.scopes?.[index];
    const pressed = answer.selected.includes(index);
    return <button key={index} type="button" className={cn(QA_ROW_BASE, pressed ? QA_ROW_PRESSED : QA_ROW_IDLE)}
      data-pick={index} aria-pressed={pressed} disabled={busy} onClick={() => pick(index, { toggle: true })}>
      <span className={cn(QA_KEY_BASE, pressed ? 'text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)]')}>{index + 1}</span>
      <span className={QA_LABEL}>
        {question.recommended === index && <span className={QA_RECOMMEND}>（推荐）</span>}{label}
        {(scope === 'session' || scope === 'always') && prompt.target && <> <b>「{prompt.target}」</b></>}
      </span>{question.multi && <Check size={15} aria-hidden="true" className={cn(QA_CHECK_ICON, !pressed && 'invisible')} />}
    </button>;
  };
  const write = custom < 0 ? null : <div className={cn(QA_WRITE_BASE, selectedCustom ? QA_ROW_PRESSED : QA_ROW_IDLE)}>
    <button type="button" className={cn(QA_CUSTOM_BASE, approval ? 'pr-[4px]' : 'pr-0')} aria-label={customName} data-pick={custom}
      aria-pressed={selectedCustom} disabled={busy} onClick={() => pick(custom, { focus: true, toggle: true })}>
      <span className={cn(QA_KEY_BASE, 'text-[var(--ink-secondary)]')}>{custom + 1}</span>
      {approval && <span className={QA_LABEL}>{question.options[custom]}</span>}
    </button>
    <textarea rows={1} ref={other} className={cn(QA_WRITE_TEXTAREA_BASE, approval ? 'pl-0' : 'pl-[8px]')}
      aria-label={customName} spellCheck={false} disabled={busy}
      placeholder={approval ? '（告诉助手可以怎么做）' : '其他（填写你的答案）'} value={selectedCustom ? answer.text : ''}
      onPointerDown={(event) => { if (event.button === 0 && !selectedCustom) pick(custom); }} onChange={(event) => {
        update({ ...draft, answers: replaced({ ...choose(custom, false), text: event.currentTarget.value }) });
      }} />
    <IconButton label="使用系统听写（Win + H）" icon={Mic} variant="default" data-dictate disabled={busy} onClick={() => {
      pick(custom, { focus: true });
      message.info('按 Win + H 开始系统听写');
    }} />
  </div>;
  const inList = question.options.map((label, index) => index === custom ? null : row(label, index));
  const tail = write ?? inList.pop();
  const symbolTone = fallbackInfo ? 'text-[var(--status-attention)] after:bg-[var(--status-attention)]'
    : approval ? 'text-[var(--ink-primary)] after:bg-[var(--prism-violet)]'
    : 'text-[var(--ink-secondary)] after:bg-[var(--prism-violet)]';
  return <form ref={card} className={cn(QA_CARD_BASE, folded ? QA_CARD_FOLDED : QA_CARD_EXPANDED)} tabIndex={-1}
    data-prompt={fallbackInfo ? 'usage_fallback' : approval ? 'approval' : 'ask'} data-pages={pages} aria-busy={busy}
    aria-labelledby="dockTitle" autoComplete="off" onKeyDown={keyboard} onSubmit={(event) => { event.preventDefault(); finish(); }}>
    {headerSlot}
    <header className={cn(QA_HEAD_BASE, folded ? QA_HEAD_FOLDED : QA_HEAD_EXPANDED, pages !== 1 && !folded && QA_HEAD_MULTI_WRAP)}>
      <span className={cn(QA_SYMBOL_BASE, symbolTone)}>{fallbackInfo ? <ShieldAlert size={17} aria-hidden="true" /> : approval ? <SquareTerminal size={17} aria-hidden="true" /> : <CircleHelp size={17} aria-hidden="true" />}</span>
      <div className={cn(QA_HEADING_BASE, pages !== 1 && !folded && QA_HEADING_MULTI)}>
        <h3 id="dockTitle" title={question.title} className={cn(QA_TITLE, folded && QA_TITLE_FOLDED)}>{question.title}</h3>
        {question.multi && <span className={QA_TAG}>多选</span>}
        {answer.skipped && <span className={cn(QA_TAG, 'qa-skipped')}>已跳过</span>}
      </div>
      <div className={cn(QA_TOOLS, pages !== 1 && !folded && '[@container_dock_(max-width:560px)]:ml-auto')}>
        {pages > 1 && <div className={QA_PAGER}>
          <IconButton label="上一题" icon={ArrowLeft} variant="pager" data-move="-1" disabled={page === 0 || busy} onClick={() => go(-1)} />
          <span className={QA_PAGER_TEXT} aria-live="polite">{page + 1}/{pages}</span>
          <IconButton label="下一题" icon={ArrowRight} variant="pager" data-move="1" disabled={last || busy} onClick={() => go(1)} />
        </div>}
        <IconButton label={folded ? '展开' : '收起'} icon={ChevronDown} variant="tool"
          className={cn(QA_FOLD_BTN, approval && !fallbackInfo && !folded && QA_FOLD_AUTO_HIDE)}
          data-fold aria-expanded={!folded}
          onClick={() => { setDirection(0); update({ ...draft, folded: !folded }); }} />
        {!approval && <IconButton label="关闭问题" icon={X} variant="tool" data-close size={17} disabled={busy} onClick={(event) => {
          if (event.detail < 2) reply(...promptReply(prompt, draft.answers, true));
        }} />}
      </div>
    </header>
    {!folded && <>
      <div className={QA_WINDOW}><div className={QA_SCROLL} ref={scroll} role="group" aria-labelledby="dockTitle">
        {fallbackInfo && <div className={QA_INFO_BOX} data-usage-fallback="">
          <p className={QA_INFO_REASON}>{fallbackInfo.reason}</p>
          <dl className={QA_INFO_MODELS}>
            <div><dt>当前模型</dt><dd><code>{fallbackInfo.currentModel}</code></dd></div>
            <div><dt>备用模型</dt><dd><code>{fallbackInfo.fallbackModel}</code></dd></div>
          </dl>
        </div>}
        {prompt.command && <Command command={prompt.command} cwd={prompt.cwd} />}
        {prompt.message && prompt.message !== prompt.command && (approval && prompt.method === 'select'
          ? <code className={cn('qa-message', QA_CODE)}>{prompt.message}</code>
          : <p className={QA_MESSAGE}>{prompt.message}</p>)}
        <div key={page} className={cn(QA_LIST, direction ? (direction > 0 ? QA_NEXT : QA_PREV) : undefined)}>{inList}</div>
      </div></div>
      <div className={pages !== 1 ? QA_BOTTOM_MULTI : QA_BOTTOM_SINGLE}>{tail}<footer className={QA_ACTIONS}>
        <button type="button" className={QA_SKIP_BTN} data-skip disabled={busy} onClick={(event) => { if (event.detail < 2) finish(answer, true); }}>跳过</button>
        <button type="submit" className={QA_COMMIT_BTN} disabled={busy || !valid} onClick={(event) => { if (event.detail > 1) event.preventDefault(); }}>
          {last ? '提交' : '下一题'}<CornerDownLeft size={12} aria-hidden="true" />
        </button>
      </footer></div>
    </>}
  </form>;
}
