/** 生成图是可回看的回复内容。执行中只展示真实耗时，不用计时器推测完成比例。 */
import { memo, useEffect, useState } from 'react';
import { CircleAlert, Clock3, Download, ImageIcon, Maximize2 } from 'lucide-react';
import type { Tool } from '../model';
import { useWorkbench } from '../store';
import { message, Tooltip } from '../components/ui';
import { openToolPreview } from './preview-origin';
import { useSnapshotImage } from './read-result';
import { arg, elapsed } from './tool-data';
import './generated-image.css';

type Picture = NonNullable<Tool['generatedImages']>[number];

/** 对话与右侧预览共用另存为，不将目标路径交给渲染进程。 */
export function SaveImage({ reference }: { /** 生成图的内容引用。 */ reference: string }) {
  const save = useWorkbench(s => s.client.cold.saveImage);
  const [saving, setSaving] = useState(false);
  async function saveAs() {
    setSaving(true);
    try {
      if (await save(reference)) message.success('图片已保存');
    } catch {
      message.error('无法保存图片，请检查图片是否可用和目标目录权限');
    } finally {
      setSaving(false);
    }
  }
  return <Tooltip text="保存图片"><button type="button" className="tool-icon" aria-label="保存图片"
    disabled={saving} onClick={saveAs}><Download size={16} /></button></Tooltip>;
}

function Progress({ started }: { /** 工具开始时间，切换会话不重置。 */ started: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <div className="image-progress" aria-label="生成进度">
    <time><Clock3 size={15} />{Math.max(0, Math.floor((now - started) / 1000))} 秒</time>
  </div>;
}

function Result({ image, chatId, index, reveal }: {
  /** 内容库中的单张图片。 */ image: Picture;
  /** 打开预览的会话。 */ chatId: string;
  /** 同次返回的图片序号，从一开始。 */ index: number;
  /** 只在等待中收到成图时播放淡入。 */ reveal: boolean;
}) {
  const { src, onError } = useSnapshotImage(image.ref);
  if (!src) return <div className="image-unavailable" role="status">{src === null ? '图片快照不可用' : '正在加载图片…'}</div>;
  const path = `生成图片-${index}.${image.mimeType.slice(6)}`;
  function preview(anchor: HTMLButtonElement) {
    openToolPreview({ chatId, diff: false, snapshot: { path, text: '', image, result: true, generatedSrc: src! } }, anchor);
  }
  return <div className="image-result" data-reveal={reveal || undefined}>
    <button type="button" className="image-open" aria-label={`预览${path}`} onClick={e => preview(e.currentTarget)}>
      <img src={src} onError={onError} alt={`生成的图片 ${index}`} draggable={false} />
    </button>
    <div className="image-actions">
      <Tooltip text="放大预览"><button type="button" className="tool-icon" aria-label="放大预览"
        onClick={e => preview(e.currentTarget)}><Maximize2 size={15} /></button></Tooltip>
      <SaveImage reference={image.ref} />
    </div>
  </div>;
}

/** 与工具调用同位，不受本轮其他工具的折叠、并行完成顺序或回复切段影响。 */
export const GeneratedImage = memo(function GeneratedImage({ chatId, tool, finished, stopped }: {
  /** 所属会话。 */ chatId: string;
  /** 本次生成调用。 */ tool: Tool;
  /** 已结束的轮次不能重新进入生成中。 */ finished: boolean;
  /** 已由轮次展示停止提示。 */ stopped: boolean;
}) {
  const running = tool.status === 'running';
  const [reveal] = useState(running && !finished);
  const approval = useWorkbench(s => running && s.chats.find(c => c.id === chatId)?.requests.some(
    r => r.request.meta?.approval && r.request.meta.toolCallId === tool.id));
  if (stopped && !tool.generatedImages?.length) return null;
  if (running && approval) return <div className="image-caption" role="status"><ImageIcon size={17} />等待批准生成图片</div>;
  if (tool.status === 'error' || (finished && running)) return <div className="stream-error" role="status">
    <CircleAlert size={16} />{tool.output || '图片生成已中断'}
  </div>;
  const description = running ? arg(tool, 'aspect_ratio', 'image_size')
    : tool.ended !== undefined ? `用时 ${elapsed(tool.started, tool.ended)}` : '';
  return <div className="generated-image" data-call={tool.id} data-tool="generate_image" aria-busy={running}>
    <div className="image-caption" role="status"><ImageIcon size={17} />{running ? '正在生成图片' : '已生成图片'}
      {description && <span>{description}</span>}
    </div>
    {running ? <Progress started={tool.started} /> : tool.generatedImages?.length ? tool.generatedImages.map((image, i) =>
      <Result key={`${i}:${image.ref}`} chatId={chatId} image={image} index={i + 1} reveal={reveal} />)
      : <div className="image-unavailable">图片快照不可用</div>}
  </div>;
});
