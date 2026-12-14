/** 暂停、系统状态和排队提示与人工待答卡独立呈现。 */
import { Clock3, Dot, ListOrdered } from "lucide-react";
import { memo } from "react";
import { ArtifactReader } from "./ArtifactReader.js";
import { describeStatus } from "./status-description.js";
import type { QueueEvent, StatusEvent } from "./transcript-types.js";

/** 已采纳数量来自源数据，且可能大于当前可见预览条数。 */
export function queuePrefix(queue: QueueEvent): {
  accepted: number;
  hiddenAccepted: number;
  preview: boolean;
} {
  return {
    accepted: queue.liveSteered,
    hiddenAccepted: Math.max(0, queue.liveSteered - queue.steering.length),
    preview: Boolean(queue.steeringTruncated || queue.payloadRef),
  };
}

/** 当前排队快照；不为尚未接通的移除动作提供假按钮。 */
export function QueueView({
  queue,
  sessionId,
}: {
  /** 当前会话的最新队列快照。 */
  readonly queue: QueueEvent;
  /** 完整队列工件所在会话。 */
  readonly sessionId: string;
}) {
  const { accepted, hiddenAccepted, preview } = queuePrefix(queue);
  const empty = !queue.steering.length && !queue.followUp.length && !preview;
  return (
    <details className="omp-queue" data-event="queue_update">
      <summary>
        <ListOrdered size={14} aria-hidden="true" />
        <strong>消息队列</strong>
        {empty && <span>队列为空</span>}
        {accepted > 0 && <span>已采纳 {accepted} 条插话 · 不可取消</span>}
        {preview && <span>部分条目为预览</span>}
        {!empty && !preview && (
          <span>
            插话 {queue.steering.length} · 追问 {queue.followUp.length}
          </span>
        )}
      </summary>
      {queue.steering.length > 0 && (
        <ol aria-label="插话队列">
          {queue.steering.map((text, position) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 预览只提供文本，重复条目按队列位置区分。
            <li key={`${position}:${text}`}>
              <span className="omp-queue__badge" data-accepted={position < accepted}>
                {position < accepted ? "已采纳 · 不可取消" : "排队插话"}
              </span>
              <span>{text}</span>
            </li>
          ))}
        </ol>
      )}
      {hiddenAccepted > 0 && <p>另有 {hiddenAccepted} 条已采纳插话未在预览中显示。</p>}
      {queue.followUp.length > 0 && (
        <ol aria-label="追问队列">
          {queue.followUp.map((text, position) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 预览只提供文本，重复条目按队列位置区分。
            <li key={`${position}:${text}`}>
              <span className="omp-queue__badge">排队追问</span>
              <span>{text}</span>
            </li>
          ))}
        </ol>
      )}
      {queue.payloadRef && (
        <ArtifactReader
          sessionId={sessionId}
          artifact={queue.payloadRef}
          label="完整队列"
          showPreview={false}
        />
      )}
      {empty && <p>当前没有等待投递的消息。</p>}
    </details>
  );
}

/** 按事件事实显示状态；不把暂停或模型降级标成审批或成功。 */
export const StatusView = memo(function StatusView({
  event,
  sessionId,
}: {
  /** 独立状态事件。 */
  readonly event: StatusEvent;
  /** 若事件含工件，查询其所属会话。 */
  readonly sessionId: string;
}) {
  const { label, text, detail, artifact, tone = "info" } = describeStatus(event);
  return (
    <article className="omp-chat-status" data-event={event.type} data-tone={tone}>
      <header>
        {event.type === "agent_pause" ? (
          <Clock3 size={13} aria-hidden="true" />
        ) : (
          <Dot size={14} aria-hidden="true" />
        )}
        <strong>{label}</strong>
      </header>
      {text && <p className="omp-chat-text">{text}</p>}
      {detail && (
        <details className="omp-chat-details">
          <summary>查看详情</summary>
          <pre>{detail}</pre>
        </details>
      )}
      {artifact && (
        <ArtifactReader
          sessionId={sessionId}
          artifact={artifact}
          label="完整事件内容"
          showPreview={!text}
        />
      )}
    </article>
  );
});
