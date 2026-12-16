/** 只展示本模型最近一次结算。窗口构成与输入缓存使用各自的分母。 */
import type { CacheUsage, ContextCategory, ContextSnapshot } from '@omp-bot/protocol';
import { Picker, type Menus } from './picker';
import './context.css';

const labels = {
  'user-messages': '用户与开发者消息', 'assistant-messages': '助手回复', 'assistant-thinking': '助手思考',
  'tool-calls': '工具调用', 'tool-output': '工具输出', 'built-in-tools': '内置工具定义', 'custom-tools': '自定义工具定义',
  'system-prompt': '系统提示', 'instruction-files': '指令文件', skills: '技能',
} satisfies Record<ContextCategory, string>;
const keys = Object.keys(labels) as ContextCategory[];
const count = new Intl.NumberFormat('zh-CN').format;

function share(part: number, total: number) {
  if (!total) return '未知';
  const value = Math.round(part / total * 1000) / 10;
  if (!value && part > 0) return '<0.1%';
  if (value === 100 && part < total) return '>99.9%';
  return `${value}%`;
}

function Cache({ label, usage }: {
  /** 命中的统计范围。 */ label: string;
  /** 未报告输入用量时不显示为零命中。 */ usage?: CacheUsage;
}) {
  return <div>{label}<b>{usage ? share(usage.read, usage.total) : '暂无数据'}</b>
    {usage && <span title="缓存读取词元 / 输入总词元">{count(usage.read)} / {count(usage.total)}</span>}
  </div>;
}

function Breakdown({ usage, limit }: {
  /** 上轮窗口与缓存统计。 */ usage: ContextSnapshot;
  /** 当前模型窗口容量。 */ limit: number;
}) {
  const { tokens, categories, reserve = 0, compactions } = usage;
  const used = categories ? keys.filter(key => categories[key]) : [];
  const free = Math.max(0, limit - tokens - reserve);
  function row(id: string, title: string, amount: number) {
    return <tr key={id} data-segment={id}><th scope="row">{title}</th><td>{count(amount)}</td><td>{share(amount, limit)}</td></tr>;
  }
  return <>
    <div className="cp-window-head"><b>已用 {share(tokens, limit)}</b>
      <span>{count(tokens)} / {limit ? count(limit) : '未知'} 词元</span></div>
    {limit > 0 && <div className="cp-window-bar" aria-hidden="true">
      {categories ? used.map(key => <i key={key} data-segment={key} style={{ flexGrow: categories[key] }} />)
        : <i style={{ flexGrow: tokens }} />}
      <i data-segment="free" style={{ flexGrow: free }} />
      {reserve > 0 && <i data-segment="reserve" style={{ flexGrow: reserve }} />}
    </div>}
    <div className="cp-cache">
      <Cache label="上轮缓存命中" usage={usage.lastCache} />
      <Cache label="会话缓存命中" usage={usage.sessionCache} />
    </div>
    <table aria-label="上下文分类占用">
      <thead><tr><th>分类（估算）</th><th>词元</th><th>占窗口</th></tr></thead>
      <tbody>{categories ? used.map(key => row(key, labels[key], categories[key]!)) :
        <tr><td colSpan={3}>此记录没有分类明细</td></tr>}</tbody>
      {limit > 0 && <tfoot>
        {reserve > 0 && row('reserve', '自动压缩预留', reserve)}
        {row('free', '可用空间', free)}
      </tfoot>}
    </table>
    <small>截至上轮结束，不含草稿{compactions ? ` · 已压缩 ${compactions} 次` : ''}</small>
  </>;
}

/** 圆环始终显示窗口比例，展开时才构建明细。 */
export function ContextPicker({ usage, limit, menus }: {
  /** 当前模型已结算的数据。 */ usage?: ContextSnapshot;
  /** 无快照时取模型目录容量。 */ limit: number;
  /** 输入器浮层状态。 */ menus: Menus;
}) {
  const percent = usage && limit ? Math.min(100, usage.tokens / limit * 100) : 0;
  return <Picker kind="context" id="contextTrigger" label="查看上下文" alignEnd menus={menus}
    hint={usage && limit ? `上下文占用 ${share(usage.tokens, limit)}` : '暂无上下文用量'} trigger={
      <svg className="cp-meter" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.3" /><circle cx="10" cy="10" r="7.3" pathLength="100" strokeDasharray={`${percent} 100`} />
      </svg>}>
    {() => <div className="cp-usage" tabIndex={0} data-cp-autofocus role="region" aria-label="上下文用量">
      {usage ? <Breakdown usage={usage} limit={limit} /> : <>
        <strong>上下文用量<span>暂无数据</span></strong>
        <small>{limit ? `窗口容量 ${count(limit)} 词元 · ` : ''}本轮结束后由内核报告</small>
      </>}
    </div>}
  </Picker>;
}
