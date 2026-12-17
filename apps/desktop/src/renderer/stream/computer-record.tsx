/** Eval 仍拥有通用记录；这里只补真实的电脑动作和可复查的原生图片。 */
import { useId, useState } from 'react';
import { ChevronRight, ImageIcon, Maximize2, Monitor, Square } from 'lucide-react';
import type { ComputerActivity, ToolImageRef } from '@omp-bot/protocol';
import { LoadingState, message } from '../components/ui';
import type { Tool } from '../model';
import { useWorkbench } from '../store';
import { openFilePreview } from './preview-origin';
import { useSnapshotImage } from './read-result';
import {
  COMPUTER_COUNT,
  COMPUTER_ENTRIES,
  COMPUTER_ENTRY,
  COMPUTER_FACT,
  COMPUTER_HEAD,
  COMPUTER_HEADING,
  COMPUTER_PHOTO_PLACEHOLDER,
  COMPUTER_PICTURE,
  COMPUTER_PICTURES,
  COMPUTER_RECORD,
  COMPUTER_SHOT,
  COMPUTER_STOP,
  COMPUTER_TIMESTAMP,
} from './records.styles';
import { elapsed } from './tool-data';

interface Props {
  /** 所属的桌面会话。 */ chatId: string;
  /** 同次真实 Eval 的结果。 */ tool: Tool;
  /** 所属轮次仍在运行。 */ live: boolean;
  /** 分组展开后才实际挂载快照。 */ visible: boolean;
  /** 同次调用保留手动折叠选择。 */ disclosures: Map<string, boolean>;
}

const actionLabels: Record<ComputerActivity['action'], string> = {
  request: '电脑操作请求', capabilities: '查询系统能力', inspect: '查看窗口或元素', screenshot: '截取画面',
  input: '操作窗口或元素', run: '运行电脑操作', act: '执行窗口操作', 'dry-run': '演练窗口操作', expect: '检查窗口状态',
  close: '关闭电脑操作会话', control: '检查或变更前台控制', canvas: '展示窗口标注', audio: '系统音频操作',
};
const confirmationLabels: Record<NonNullable<ComputerActivity['confirmation']>, { /** 待确认文案。 */ awaiting: string; /** 已拒绝文案。 */ denied: string }> = {
  approval: { awaiting: '等待确认电脑操作', denied: '已拒绝' },
  takeover: { awaiting: '等待确认前台接管', denied: '已拒绝前台接管' },
  capture: { awaiting: '等待确认截取指定画面', denied: '已拒绝截取指定画面' },
  frames: { awaiting: '等待确认连续截取画面', denied: '已拒绝连续截取画面' },
  gesture: { awaiting: '等待确认发送手势', denied: '已拒绝发送手势' },
  paste: { awaiting: '等待确认粘贴内容', denied: '已拒绝粘贴内容' },
  viewer: { awaiting: '等待确认读取远端视图', denied: '已拒绝读取远端视图' },
  audio: { awaiting: '等待确认录制系统音频', denied: '已拒绝录制系统音频' },
  consent: { awaiting: '等待确认敏感电脑操作', denied: '已拒绝敏感电脑操作' },
};
const statusLabels: Record<ComputerActivity['status'], string> = {
  running: '进行中', awaiting: '等待确认', approved: '已确认', complete: '已完成', denied: '已拒绝',
  stopped: '已停止', failed: '失败', unavailable: '不可用', incomplete: '未完成',
};
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

function Entry({ activity, live }: {
  /** 当前显示的原生调用或审批。 */ activity: ComputerActivity;
  /** 冷历史不能保留可交互的进行中状态。 */ live: boolean;
}) {
  const { action, confirmation, started, ended, capabilities, capture, control, conditionMet } = activity;
  const pending = activity.status === 'running' || activity.status === 'awaiting' || activity.status === 'approved';
  const status = pending && !live ? 'incomplete' : activity.status;
  const confirmLabel = confirmation ? confirmationLabels[confirmation] : undefined;
  const label = status === 'awaiting' ? (confirmLabel?.awaiting ?? '等待确认电脑操作')
    : status === 'denied' && confirmLabel ? confirmLabel.denied : statusLabels[status];
  return <li className={COMPUTER_ENTRY} data-computer-action={action} data-computer-status={status}>
    <div className={COMPUTER_TIMESTAMP}>
      <span>{actionLabels[action]}</span><strong>{label}</strong>
      <time dateTime={new Date(started).toISOString()} title={ended === undefined ? undefined : `用时 ${elapsed(started, ended)}`}>
        {clock.format(started)}
      </time>
    </div>
    {capabilities && <div className={COMPUTER_FACT}>
      截图{capabilities.capture ? '可用' : '不可用'} · 输入{capabilities.input ? '可用' : '不可用'} · 辅助功能{capabilities.accessibility ? '可用' : '不可用'}
    </div>}
    {status === 'unavailable' && <div className={COMPUTER_FACT}>
      {action === 'control' ? '无法请求前台接管确认' : '当前系统会话未提供电脑操作能力'}
    </div>}
    {control && <div className={COMPUTER_FACT}>{control === 'active' ? '当时已持有前台控制' : '当时未持有前台控制'}</div>}
    {conditionMet !== undefined && <div className={COMPUTER_FACT}>{conditionMet ? '符合检查条件' : '不符合检查条件'}</div>}
    {capture && <div className={COMPUTER_FACT} data-computer-shot-unavailable={capture}>
      {capture === 'protected' ? '受保护的画面不可预览' : capture === 'unattributed'
        ? '混合输出无法核对截图来源' : '未返回可预览的截图'}
    </div>}
  </li>;
}

function Picture({ chatId, callId, image, name }: {
  /** 只对来源会话查验授权。 */ chatId: string;
  /** 图片所属的实际调用。 */ callId: string;
  /** 已由 Worker 记录的内容引用。 */ image: ToolImageRef;
  /** 不披露目标或文件路径的序号名称。 */ name: string;
}) {
  const { src, onError } = useSnapshotImage(image.ref, { session: chatId, callId });
  return <li className={COMPUTER_PICTURE} data-computer-shot>
    {src ? <button type="button" className={COMPUTER_SHOT} aria-label={`预览${name}`} onClick={event => {
      openFilePreview({ chatId, diff: false, snapshot: { path: name, text: '', result: true, image, imageSrc: src } }, event.currentTarget);
    }}><img src={src} alt={name} draggable={false} onError={onError} /><Maximize2 size={13} aria-hidden="true" /></button>
      : src === null
        ? <span className={COMPUTER_PHOTO_PLACEHOLDER} aria-label={name} role="status" data-computer-shot-unavailable="expired">
          <ImageIcon size={14} aria-hidden="true" />图片快照不可用或已过期
        </span>
        : <span className={COMPUTER_PHOTO_PLACEHOLDER} aria-label={name}>
          <LoadingState variant="compact" label="正在加载图片…" />
        </span>}
  </li>;
}

/** 简洁展示末条动作和缩略图；展开仍保持真实原生顺序，停止沿用会话控制。 */
export function ComputerRecord({ chatId, tool, live, visible, disclosures }: Props) {
  const key = `${tool.id}:computer`;
  const [open, setOpen] = useState(() => disclosures.get(key) ?? false);
  const listId = useId();
  const actions = tool.computer;
  const pictures = tool.evalImages;
  const last = actions?.at(-1);
  const canStop = Boolean(live && tool.status === 'running' && actions?.some(activity =>
    activity.status === 'running' || activity.status === 'awaiting' || activity.status === 'approved'));
  return <div className={COMPUTER_RECORD} data-computer-record={last ? '' : undefined}>
    {last && <>
      <div className={COMPUTER_HEAD}>
        {actions && actions.length > 1 ? <button type="button" className="computer-disclosure" aria-expanded={open} aria-controls={listId}
          onClick={() => { disclosures.set(key, !open); setOpen(!open); }}>
          <Monitor size={14} aria-hidden="true" /><span>电脑操作</span><span className={COMPUTER_COUNT}>{actions.length} 项</span>
          <ChevronRight size={13} aria-hidden="true" />
        </button> : <span className={COMPUTER_HEADING}><Monitor size={14} aria-hidden="true" />电脑操作</span>}
        {canStop && <button type="button" className={COMPUTER_STOP} onClick={() => {
          const state = useWorkbench.getState();
          if (state.active === chatId) void Promise.resolve(state.stop()).catch(() => { message.error('无法停止当前操作'); });
        }}><Square size={12} aria-hidden="true" />停止当前操作</button>}
      </div>
      <ol id={listId} className={COMPUTER_ENTRIES} aria-label="电脑操作记录">
        {(open ? actions : [last])?.map(activity => <Entry key={activity.id} activity={activity} live={live} />)}
      </ol>
    </>}
    {visible && pictures?.length ? <ol className={COMPUTER_PICTURES} aria-label={last ? '操作图片' : 'Eval 图片'}>
      {pictures.map((image, index) => {
        const screenshot = actions?.some(activity => activity.images?.some(shot => shot.ref === image.ref && shot.mimeType === image.mimeType));
        return <Picture key={`${index}:${image.ref}`} chatId={chatId} callId={tool.id} image={image}
          name={`${screenshot ? '电脑截图' : 'Eval 图片'} ${index + 1}`} />;
      })}
    </ol> : null}
  </div>;
}
