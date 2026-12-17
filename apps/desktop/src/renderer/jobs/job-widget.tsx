import type { JobWidgetView } from '@omp-bot/protocol';
import { LoadingState } from '../components/ui';

type Block = JobWidgetView['blocks'][number];

function WidgetBlock({ block }: { /** 经过 Worker 校验的闭合组件节点。 */ block: Block }) {
  switch (block.kind) {
    case 'text': return <p className="job-widget-block job-widget-text">{block.text}</p>;
    case 'stat': return <dl className="job-widget-stats">
      {block.items.map((item, index) => <div key={index} data-tone={item.tone}>
        <dt>{item.label}</dt><dd>{item.text}{item.trend && <small data-tone={item.trend.tone}>{item.trend.text}</small>}</dd>
      </div>)}
    </dl>;
    case 'grid': return <div className="job-widget-block">
      <h4>{block.label}</h4><ul className="job-widget-grid">
        {block.items.map((item, index) => <li key={index} data-tone={item.tone}><span>{item.label}</span><strong>{item.text}</strong></li>)}
      </ul>
    </div>;
    case 'meter': return <div className="job-widget-block" data-tone={block.tone}>
      <div className="job-widget-value"><h4>{block.label}</h4><span>{block.text}</span></div>
      <span className="job-widget-bar" role="meter" aria-label={block.label} aria-valuemin={0} aria-valuemax={1}
        aria-valuenow={block.value} aria-valuetext={block.text}><i style={{ width: `${block.value * 100}%` }} /></span>
    </div>;
    case 'bars': return <div className="job-widget-block">
      <h4>{block.label}</h4><ul className="job-widget-bars">
        {block.items.map((item, index) => <li key={index} data-tone={item.tone}>
          <div className="job-widget-value"><span>{item.label}</span><span>{item.text}</span></div>
          <span className="job-widget-bar" aria-hidden="true"><i style={{ width: `${block.max ? Math.min(1, Math.max(0, item.value / block.max)) * 100 : 0}%` }} /></span>
        </li>)}
      </ul>
    </div>;
    case 'spark': {
      const span = block.max - block.min;
      const width = Math.max(1, block.values.length) * 8;
      const height = 54;
      const y = (value: number) => span > 0 ? height * (block.max - value) / span : height / 2;
      return <div className="job-widget-block" data-tone={block.tone}>
        <div className="job-widget-value"><h4>{block.label}</h4><strong>{block.last}</strong></div>
        <svg className="job-widget-spark" role="img" aria-label={`趋势：${block.label}，最新值 ${block.last}`}
          viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
          {block.values.map((value, index) => <rect key={index} x={index * 8} y={y(value)} width={6}
            height={Math.max(1, height - y(value))} rx="1" fill="currentColor"><title>{block.tips?.[index] ?? String(value)}</title></rect>)}
          {block.marks?.map((mark, index) => <line key={index} data-tone={mark.tone} x1={0} x2={width}
            y1={y(mark.value)} y2={y(mark.value)} stroke="currentColor" strokeDasharray="3 3"><title>{mark.label}</title></line>)}
        </svg>
        {!!block.marks?.length && <p className="job-widget-marks">{block.marks.map((mark, index) =>
          <span key={index} data-tone={mark.tone}>{mark.label}</span>)}</p>}
      </div>;
    }
  }
}

/** 端上只画协议里的数值和文本，不运行生成代码，不解析 HTML 或访问外部资源。 */
export function JobWidget({ view, compact }: {
  /** SDK 的显示投影。 */ view: JobWidgetView;
  /** 概览只画第一块。 */ compact?: boolean;
}) {
  const blocks = compact ? view.blocks.slice(0, 1) : view.blocks;
  return <section className="job-widget" aria-label="作业监测" data-job-widget={view.state}>
    <div className="job-widget-value">
      <h3 title={view.title}>{view.title}</h3>
      {view.headline && <span className="job-widget-headline" title={view.headline.label}>{view.headline.text}
        {view.headline.trend && <small data-tone={view.headline.trend.tone}>{view.headline.trend.text}</small>}</span>}
    </div>
    {view.state === 'authoring' && <LoadingState variant="inline" className="job-widget-note" label="正在准备监测视图" />}
    {view.stage && <p className="job-widget-note" title={view.stage}>{view.stage}</p>}
    {blocks.map((block, index) => <WidgetBlock key={`${block.kind}-${index}`} block={block} />)}
  </section>;
}
