/** 专项卡与普通工具共享时间线、展开选择和原文，不替换执行事实。 */
import { useEffect, useId, useState, type ReactNode } from 'react';
import { ChevronRight, CircleAlert, CodeXml, Files, Globe, ListTodo, Search, SquarePen, type LucideIcon } from 'lucide-react';
import type { ToolPresentation } from '@omp-bot/protocol';
import type { Tool } from '../../model';
import { CopyButton } from '../../components/markdown/copy';
import { useOpenReview } from '../../review/open';
import { arg, elapsed, type ToolRowStatus } from '../tool-data';
import { ToolOutput } from '../tool-output';
import { ChangeDiff, changeTotals, FlatChangedFiles, label, ReviewButton, verifiedSnapshot } from './changes';
import { ResultDetails, resultCount } from './details';
import {
  TOOL_ACTIVITY_CLASS,
  TOOL_CHEVRON_CLASS,
  TOOL_EXIT_CLASS,
  TOOL_ICON_BTN_CLASS,
  TOOL_INPUT_CLASS,
  TOOL_SLIDE_CLASS,
  TOOL_SUMMARY_VERB_CLASS,
  TOOL_TITLE_CLASS,
  TOOL_TOOLBAR_CLASS,
} from '../tool.styles';
import {
  FLAT_CHANGES_META_CLASS,
  FLAT_CHANGES_RECORD_CLASS,
  FLAT_RAW_TOGGLE_CLASS,
  SPECIALIZED_COUNT_CLASS,
  SPECIALIZED_DELTAS_CLASS,
  SPECIALIZED_DETAIL_CLASS,
  SPECIALIZED_HEADING_CLASS,
  SPECIALIZED_ICON_CLASS,
  SPECIALIZED_RECORD_CLASS,
  SPECIALIZED_TOGGLE_CLASS,
  SPECIALIZED_WARNING_CLASS,
  TOOL_ADD_CLASS,
  TOOL_REMOVE_CLASS,
} from './styles';

type Kind = ToolPresentation['kind'];
const kinds: Partial<Record<string, Kind>> = {
  apply_patch: 'changes', ast_edit: 'changes', grep: 'grep', glob: 'glob', ast_grep: 'ast_grep',
  lsp: 'lsp', todo: 'todo', web_search: 'web_search',
};
const captions: Record<Kind, string> = {
  changes: '文件改动', grep: '内容检索', glob: '文件检索', ast_grep: '结构检索', lsp: '语言服务', todo: '任务清单', web_search: '网页检索',
};
const icons: Record<Kind, LucideIcon> = {
  changes: SquarePen, grep: Search, glob: Files, ast_grep: CodeXml, lsp: CodeXml, todo: ListTodo, web_search: Globe,
};
const lspActions: Partial<Record<string, string>> = {
  diagnostics: '诊断', definition: '查询定义', references: '查询引用', hover: '查看说明', symbols: '列出符号', rename: '重命名',
  rename_file: '重命名文件', code_actions: '查看代码操作', type_definition: '查询类型定义', implementation: '查询实现',
  status: '查看语言服务状态', reload: '重载语言服务', capabilities: '查看语言服务能力', request: '发送语言服务请求',
};

function kindOf(tool: Tool): Kind | undefined {
  const name = tool.name.toLowerCase();
  return tool.presentation?.kind ?? (Object.hasOwn(kinds, name) ? kinds[name] : undefined);
}

/** 单文件 write/edit 直接走平铺文件行，其余专项工具与多文件改动交由专项记录渲染。 */
export function isSpecialized(tool: Tool): boolean {
  const kind = kindOf(tool);
  if (!kind) return false;
  const name = tool.name.toLowerCase();
  if (kind === 'changes' && (name === 'write' || name === 'edit')) {
    const files = tool.presentation?.kind === 'changes' ? tool.presentation.files : undefined;
    if (!files || files.length <= 1) return false;
  }
  return true;
}

function title(tool: Tool, kind: Kind, shortName: string | undefined) {
  const fact = tool.presentation;
  switch (kind) {
    case 'changes': {
      const one = fact?.kind === 'changes' && fact.total === 1 ? fact.files[0] : undefined;
      if (one) return shortName || one.path;
      if (tool.name === 'apply_patch') return '应用补丁';
      if (tool.name === 'ast_edit') return fact?.kind === 'changes' && fact.files.some(file => file.state === 'proposed')
        ? '结构编辑方案' : '结构编辑';
      return tool.name === 'write' ? '写入文件' : '';
    }
    case 'grep': return arg(tool, 'pattern');
    case 'glob': return [arg(tool, 'path'), arg(tool, 'pattern')].filter(Boolean).join(' · ');
    case 'ast_grep': return arg(tool, 'pat');
    case 'lsp': {
      const result = fact?.kind === 'lsp' ? fact : undefined;
      const action = result?.action ?? arg(tool, 'action');
      const what = Object.hasOwn(lspActions, action) ? lspActions[action] : undefined;
      const file = result?.file ?? arg(tool, 'file');
      const line = result?.line ?? (Number.isInteger(tool.args.line) && Number(tool.args.line) > 0 ? Number(tool.args.line) : undefined);
      return [what, result?.symbol ?? arg(tool, 'symbol'), file && (line ? `${file}:${line}` : file)].filter(Boolean).join(' · ');
    }
    case 'todo': return fact?.kind === 'todo' && fact.items.find(item => item.state === 'in_progress')?.text ||
      arg(tool, 'task') || (arg(tool, 'op') === 'view' ? '查看任务' : '');
    case 'web_search': return arg(tool, 'query');
  }
}

interface Props {
  /** 工具属于的会话。 */
  chatId: string;
  /** 实际执行的工具调用。 */
  tool: Tool;
  /** 工具记录当前可见。 */
  visible: boolean;
  /** 当前轮仍然运行，失败时在未手动收起的情况下自动展开。 */
  live: boolean;
  /** 同一轮记录的手动显隐选择。 */
  disclosures: Map<string, boolean>;
  /** 足以区分同组文件的显示名称。 */
  shortName?: string;
  /** 本轮短名消歧映射表，供多文件改动平铺行复用。 */
  names?: Map<string, string>;
  /** 通用工具行计算的真实状态。 */
  status: ToolRowStatus;
  /** 详情开合变更后通知所属工具组重新评估自动折叠。 */
  onDisclosureChange?(toolId: string, open: boolean): void;
  /** 若该调用关联待处理审批，在标题行尾呈现联动徽标。 */
  badge?: ReactNode;
}

function Duration({ tool, running }: {
  /** 计时所属工具。 */ tool: Tool;
  /** 仅实际运行时刷新计时。 */ running: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [running]);
  return <time>{elapsed(tool.started, tool.ended ?? now)}</time>;
}

/** 检索类工具保持单行折叠；多文件改动直接平铺每个文件行并仅留紧凑原始记录入口。 */
export function SpecializedRecord({ chatId, tool, visible, live, disclosures, shortName, names, status, onDisclosureChange, badge }: Props) {
  const kind = kindOf(tool);
  const review = useOpenReview();
  const failed = status === 'error';
  const running = status === 'running';
  const [manual, setManual] = useState(() => disclosures.get(tool.id));
  const [revealedError, setRevealedError] = useState(live && failed);
  const id = useId();
  useEffect(() => { if (live && failed) setRevealedError(true); }, [live, failed]);
  if (!kind) return null;

  const open = manual ?? revealedError;
  const fact = tool.presentation;
  const changes = fact?.kind === 'changes' ? fact : undefined;
  const totals = visible && changes && status === 'done' ? changeTotals(tool, changes) : undefined;
  const search = fact && fact.kind !== 'changes' ? fact : undefined;
  const count = changes ? failed ? undefined : changes.total ? `${changes.total} 个文件` : '没有可编辑位置'
    : resultCount(search, failed);
  const single = changes?.total === 1 ? changes.files[0] : undefined;
  const singleSnapshot = totals?.checked && single ? verifiedSnapshot(tool, single) : undefined;
  const warning = fact && 'partial' in fact && fact.partial ? '结果不完整'
    : totals?.failed ? totals.checked > 0 ? '部分失败' : '存在失败'
    : changes?.files.some(file => file.state === 'unverified') ? '含未核验文件'
    : changes?.files.some(file => file.state === 'proposed') ? '待应用'
    : totals?.redacted && !singleSnapshot ? '内容已脱敏' : undefined;
  const summary = label(title(tool, kind, shortName));
  const Icon = icons[kind];
  const state = failed ? '失败' : status === 'unfinished' ? '未完成' : undefined;
  const show = open && visible;
  const input = show && Object.keys(tool.args).length ? JSON.stringify(tool.args, null, 2) : undefined;
  const toggle = () => {
    const next = !open;
    disclosures.set(tool.id, next);
    setManual(next);
    onDisclosureChange?.(tool.id, next);
  };

  // 已产出逐文件列表的文件改动（多文件 write/edit、apply_patch、ast_edit）直接平铺文件行，不再二次折叠。
  if (kind === 'changes' && changes && changes.files.length > 0) {
    const hasRaw = failed || status === 'unfinished' || Boolean(tool.output) || Object.keys(tool.args).length > 0;
    return <section className={FLAT_CHANGES_RECORD_CLASS} data-specialized="changes">
      <FlatChangedFiles chatId={chatId} tool={tool} result={changes} names={names} review={review} badge={badge} />
      {(hasRaw || state || running || (fact && 'partial' in fact && fact.partial)) && <div className={FLAT_CHANGES_META_CLASS}>
        {fact && 'partial' in fact && fact.partial && <span className={SPECIALIZED_WARNING_CLASS}>结果不完整</span>}
        {running && <span className={TOOL_ACTIVITY_CLASS} aria-hidden="true" />}
        {state && <span className={TOOL_EXIT_CLASS}>{failed && <CircleAlert size={14} aria-hidden="true" />}{state}</span>}
        {hasRaw && <button type="button" className={FLAT_RAW_TOGGLE_CLASS} data-specialized-toggle=""
          aria-expanded={open} aria-controls={id} onClick={toggle}>
          <span>原始记录</span><ChevronRight className={TOOL_CHEVRON_CLASS} size={13} aria-hidden="true" />
        </button>}
      </div>}
      {hasRaw && <div className={TOOL_SLIDE_CLASS} id={id} inert={!open}>
        <div>{show && <div className={SPECIALIZED_DETAIL_CLASS}>
          <div className={TOOL_TOOLBAR_CLASS}>
            <Icon size={14} aria-hidden="true" /><strong>{tool.name}</strong><span>原始记录</span>
            {(tool.ended !== undefined || running) && <Duration tool={tool} running={running} />}
            {input && <CopyButton text={() => input} label="复制参数" className={TOOL_ICON_BTN_CLASS} kind="input" />}
          </div>
          {input && <pre className={TOOL_INPUT_CLASS} tabIndex={0} aria-label="执行参数"><code>{input}</code></pre>}
          <div data-specialized-output=""><ToolOutput text={tool.output} shell={false} running={running} /></div>
        </div>}</div>
      </div>}
    </section>;
  }

  return <section className={SPECIALIZED_RECORD_CLASS} data-specialized={kind}>
    <div className={SPECIALIZED_HEADING_CLASS}>
      <button type="button" className={SPECIALIZED_TOGGLE_CLASS} data-specialized-toggle=""
        aria-expanded={open} aria-controls={id} title={summary ? `${captions[kind]} · ${summary}` : captions[kind]}
        onClick={toggle}>
        <Icon className={SPECIALIZED_ICON_CLASS} size={15} aria-hidden="true" />
        <span className={TOOL_SUMMARY_VERB_CLASS}>{captions[kind]}</span>
        {summary && <bdi className={TOOL_TITLE_CLASS}>{summary}</bdi>}
        <ChevronRight className={TOOL_CHEVRON_CLASS} size={14} aria-hidden="true" />
        {count && <span className={SPECIALIZED_COUNT_CLASS} data-specialized-count="">{count}</span>}
        {!singleSnapshot && totals?.complete && (totals.added > 0 || totals.removed > 0) && <span className={SPECIALIZED_DELTAS_CLASS}
          aria-label={`新增 ${totals.added} 行，删除 ${totals.removed} 行`}>
          <span className={TOOL_ADD_CLASS}>+{totals.added}</span><span className={TOOL_REMOVE_CLASS}>-{totals.removed}</span>
        </span>}
        {warning && <span className={SPECIALIZED_WARNING_CLASS}>{warning}</span>}
        {running && <span className={TOOL_ACTIVITY_CLASS} aria-hidden="true" />}
        {state && <span className={TOOL_EXIT_CLASS}>{failed && <CircleAlert size={14} aria-hidden="true" />}{state}</span>}
      </button>
      {singleSnapshot && <ChangeDiff chatId={chatId} snapshot={singleSnapshot} redacted={single?.redacted} />}
      {!!totals?.checked && review && <ReviewButton review={review} id={tool.id} />}
      {badge}
    </div>
    <div className={TOOL_SLIDE_CLASS} id={id} inert={!open}>
      <div>{show && <div className={SPECIALIZED_DETAIL_CLASS}>
        {search && <ResultDetails fact={search} />}
        <div className={TOOL_TOOLBAR_CLASS}>
          <Icon size={14} aria-hidden="true" /><strong>{tool.name}</strong><span>原始记录</span>
          {(tool.ended !== undefined || running) && <Duration tool={tool} running={running} />}
          {input && <CopyButton text={() => input} label="复制参数" className={TOOL_ICON_BTN_CLASS} kind="input" />}
        </div>
        {input && <pre className={TOOL_INPUT_CLASS} tabIndex={0} aria-label="执行参数"><code>{input}</code></pre>}
        <div data-specialized-output=""><ToolOutput text={tool.output} shell={false} running={running} /></div>
      </div>}</div>
    </div>
  </section>;
}
