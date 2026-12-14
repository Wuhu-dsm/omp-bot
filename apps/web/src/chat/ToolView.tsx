/** 每个工具调用的输入、流、最终正文和详情均可独立查看。 */
import type { ArtifactRef, JsonValue } from "@omp-bot/contracts";
import { ChevronRight, Terminal } from "lucide-react";
import { memo, useState } from "react";
import { ArtifactReader } from "./ArtifactReader.js";
import { contentKey } from "./tool-stream.js";
import type { Payload, ToolRow } from "./transcript-types.js";

interface ToolProps {
  /** 当前调用的聚合视图。 */
  readonly row: ToolRow;
  /** 只读工件所属会话。 */
  readonly sessionId: string;
  /** 全局工具展开偏好。 */
  readonly expanded: boolean;
}

interface PayloadProps {
  /** 当前值或引用。 */
  readonly data: Payload;
  /** 可辨识的通道名。 */
  readonly label: string;
  /** 只读工件所属会话。 */
  readonly sessionId: string;
}

function format(value: JsonValue): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length > 0) {
    const text = value.map((item: JsonValue) => {
      if (
        !item ||
        typeof item !== "object" ||
        Array.isArray(item) ||
        !("text" in item) ||
        !("type" in item)
      )
        return undefined;
      return item.type === "text" && typeof item.text === "string" ? item.text : undefined;
    });
    if (text.every((item) => item !== undefined)) return text.join("\n");
  }
  return JSON.stringify(value, null, 2);
}

const PayloadView = memo(function PayloadView({ data, label, sessionId }: PayloadProps) {
  if (data.ref) return <ArtifactReader sessionId={sessionId} artifact={data.ref} label={label} />;
  return (
    <section className="omp-tool__value">
      <header>{label}</header>
      {data.value === undefined ? <p>无可显示内容</p> : <pre>{format(data.value)}</pre>}
    </section>
  );
});

const updatesPerGroup = 12;

function ToolUpdates({
  items,
  sessionId,
}: {
  /** 已按游标去重的工具流。 */
  readonly items: NonNullable<ToolRow["stream"]>;
  /** 只读工件所属会话。 */
  readonly sessionId: string;
}) {
  const [group, setGroup] = useState<number>();
  const last = Math.max(0, Math.ceil(items.length / updatesPerGroup) - 1);
  const current = group ?? last;
  const start = current * updatesPerGroup;
  return (
    <details className="omp-chat-details">
      <summary>工具流 · {items.length} 段</summary>
      {items.slice(start, start + updatesPerGroup).map(({ cursor, payload }, index) => (
        <PayloadView
          key={cursor}
          sessionId={sessionId}
          data={payload}
          label={`流片段 ${start + index + 1}`}
        />
      ))}
      {last > 0 && (
        <div className="omp-artifact__actions">
          <button type="button" disabled={!current} onClick={() => setGroup(current - 1)}>
            上一组
          </button>
          <span>
            第 {current + 1} / {last + 1} 组
          </span>
          <button
            type="button"
            disabled={current === last}
            onClick={() => setGroup(current + 1 === last ? undefined : current + 1)}
          >
            下一组
          </button>
        </div>
      )}
    </details>
  );
}

function earlierArtifacts(row: ToolRow): ArtifactRef[] | undefined {
  const result = row.final ?? row.partial;
  const current = [row.args?.ref, result?.content?.ref, result?.details?.ref];
  return (
    row.earlier &&
    Array.from(row.earlier.values()).filter(
      (ref) => !current.some((item) => item && contentKey(item) === contentKey(ref)),
    )
  );
}

const previousLabels = {
  content: "中间结果正文",
  details: "中间结果详情",
  message_payload: "早期参数",
  image_payload: "图片工件",
  queue_payload: "队列工件",
  ui_prompt: "提示工件",
};

/** 工具状态跟随真实开始、参数流、中间结果与结束事件。 */
export function ToolView({ row, expanded, sessionId }: ToolProps) {
  const current = row.final ?? row.partial;
  const receipt = row.receipt?.summary;
  const receiptRef = receipt?.payloadRef;
  const sameReceiptContent = Boolean(
    receiptRef &&
      current?.content?.ref?.sha256 === receiptRef.sha256 &&
      current.content.ref.byteLength === receiptRef.byteLength,
  );
  const label =
    row.settled === "failed"
      ? "执行失败"
      : row.settled === "completed"
        ? "执行完成"
        : row.settled === "ended"
          ? "执行已结束"
          : row.started || row.partial
            ? "执行中"
            : "准备调用";
  const earlier = earlierArtifacts(row);
  return (
    <details className="omp-tool" open={expanded} data-tool-state={row.settled ?? "active"}>
      <summary>
        <Terminal size={15} aria-hidden="true" />
        <strong>{row.name}</strong>
        <span>{label}</span>
        {row.resumed && <span>已重新关联</span>}
        {row.stream && <span>工具流 {row.stream.length} 段</span>}
        {row.partial && <span>收到中间结果</span>}
        {row.receipt?.started && !row.receipt.ended && <span>正在接收工具回执</span>}
        {row.receipt?.ended && <span>工具回执已记录</span>}
        <ChevronRight className="omp-tool__chevron" size={14} aria-hidden="true" />
      </summary>
      {row.intent && <p className="omp-chat-text">{row.intent}</p>}
      {row.args && <PayloadView sessionId={sessionId} data={row.args} label="调用参数" />}
      {row.stream && <ToolUpdates sessionId={sessionId} items={row.stream} />}
      {current?.content && (
        <PayloadView
          sessionId={sessionId}
          data={current.content}
          label={row.final ? "结果正文" : "中间结果正文"}
        />
      )}
      {current?.details && (
        <PayloadView
          sessionId={sessionId}
          data={current.details}
          label={row.final ? "结果详情" : "中间结果详情"}
        />
      )}
      {receiptRef && !sameReceiptContent && (
        <ArtifactReader sessionId={sessionId} artifact={receiptRef} label="完整工具回执" />
      )}
      {!current?.content && !receiptRef && receipt?.text && (
        <section className="omp-tool__value">
          <header>工具回执正文</header>
          <pre>{receipt.text}</pre>
        </section>
      )}
      {earlier && earlier.length > 0 && (
        <details className="omp-chat-details">
          <summary>此前的工件 · {earlier.length} 项</summary>
          {earlier.map((artifact) => (
            <ArtifactReader
              key={artifact.artifactId}
              sessionId={sessionId}
              artifact={artifact}
              label={previousLabels[artifact.channel]}
            />
          ))}
        </details>
      )}
    </details>
  );
}
