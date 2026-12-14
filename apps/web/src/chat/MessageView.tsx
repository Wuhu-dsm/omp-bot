/** 只显示一份权威文本，同时保留独立的思考、图片和阶段记录。 */
import type { AssistantMessageSubEventType } from "@omp-bot/contracts";
import { Sparkles } from "lucide-react";
import { ArtifactReader } from "./ArtifactReader.js";
import type { MessageRow, TextBlock } from "./transcript-types.js";

interface MessageProps {
  /** 聚合过的消息状态。 */
  readonly row: MessageRow;
  /** 读取工件时的会话作用域。 */
  readonly sessionId: string;
}

interface BlockProps {
  /** 按内容索引定位的块。 */
  readonly block: TextBlock;
  /** 读取工件时的会话作用域。 */
  readonly sessionId: string;
}

const stageLabels: Record<AssistantMessageSubEventType, string> = {
  start: "助手响应开始",
  text_start: "正文开始",
  text_delta: "已收到正文片段",
  text_end: "正文块已结束",
  thinking_start: "开始思考",
  thinking_delta: "已收到思考片段",
  thinking_end: "思考块已结束",
  image_end: "图片块已结束",
  toolcall_start: "开始组装工具参数",
  toolcall_delta: "已收到工具参数片段",
  toolcall_end: "工具参数已组装",
  done: "助手响应结束",
  error: "助手响应中断",
};
const completion = { stop: "正常停止", length: "达到生成长度上限", toolUse: "转入工具调用" };

function BlockContent({ sessionId, block }: BlockProps) {
  return (
    <>
      {block.text && <div className="omp-chat-text">{block.text}</div>}
      {block.final?.ref && (
        <ArtifactReader
          sessionId={sessionId}
          artifact={block.final.ref}
          label="完整内容"
          showPreview={!block.text}
        />
      )}
      {block.fragments && (
        <details className="omp-chat-details">
          <summary>分页查看外置片段 · {block.fragments.length} 段</summary>
          {block.fragments.map((ref, position) => (
            <ArtifactReader
              key={ref.artifactId}
              sessionId={sessionId}
              artifact={ref}
              label={`外置片段 ${position + 1}`}
              showPreview={false}
            />
          ))}
        </details>
      )}
    </>
  );
}

function MessageBlock({ sessionId, block }: BlockProps) {
  switch (block.kind) {
    case "text":
      return <BlockContent sessionId={sessionId} block={block} />;
    case "thinking":
      return (
        <details className="omp-chat-details omp-chat-thinking">
          <summary>
            <Sparkles size={13} aria-hidden="true" /> 思考过程 · {block.final ? "已结束" : "已接收"}
          </summary>
          <BlockContent sessionId={sessionId} block={block} />
        </details>
      );
    case "arguments":
      if (block.final && !block.fragments)
        return <p className="omp-chat-stage">已组装工具参数 · {block.toolName}</p>;
      return (
        <details className="omp-chat-details">
          <summary>
            {block.final ? `工具参数已组装 · ${block.toolName}` : "正在组装工具参数"}
          </summary>
          <BlockContent sessionId={sessionId} block={block} />
        </details>
      );
    case "image":
      return (
        block.final?.ref && (
          <ArtifactReader
            sessionId={sessionId}
            artifact={block.final.ref}
            label="图片工件（原始字节）"
          />
        )
      );
  }
}

function matchesSummary(blocks: readonly TextBlock[], text: string): boolean {
  let offset = 0;
  for (const block of blocks) {
    if (!block.final || !text.startsWith(block.text, offset)) return false;
    offset += block.text.length;
  }
  return offset === text.length;
}

/** 主对话消息；同一消息的开始、片段和终态不会各占一行。 */
export function MessageView({ sessionId, row }: MessageProps) {
  const { summary, blocks } = row;
  const role =
    summary.role === "user"
      ? "你"
      : summary.role === "assistant"
        ? "omp-bot"
        : summary.role === "toolResult"
          ? "工具回执"
          : "会话记录";
  const textBlocks = blocks?.filter((block) => block.kind === "text");
  const showSummary =
    summary.text !== undefined && !(textBlocks?.length && matchesSummary(textBlocks, summary.text));
  const active = (row.started || row.stages?.size) && !row.settled && !row.error;
  const visibleText = summary.text || textBlocks?.some((block) => block.text);
  return (
    <article className="omp-chat-message" data-user={summary.role === "user"} aria-label={role}>
      <header>
        {summary.role === "assistant" && (
          <span className="omp-chat-mark" aria-hidden="true">
            π
          </span>
        )}
        <span>{role}</span>
        {row.error ? (
          <span className="omp-chat-error">
            {row.error.reason === "aborted" ? "已中止" : "响应失败"}
          </span>
        ) : active ? (
          <span>{summary.role === "assistant" ? "生成中" : "接收中"}</span>
        ) : (
          row.reason && <span>{completion[row.reason]}</span>
        )}
      </header>
      {showSummary && <div className="omp-chat-text">{summary.text}</div>}
      {blocks?.map((block) =>
        block.kind === "text" && showSummary ? (
          (block.fragments || block.final?.ref) && (
            <BlockContent key={block.index} sessionId={sessionId} block={{ ...block, text: "" }} />
          )
        ) : (
          <MessageBlock key={block.index} sessionId={sessionId} block={block} />
        ),
      )}
      {summary.payloadRef && (
        <ArtifactReader
          sessionId={sessionId}
          artifact={summary.payloadRef}
          label="完整消息"
          showPreview={!visibleText}
        />
      )}
      {row.error?.message && <p className="omp-chat-error omp-chat-text">{row.error.message}</p>}
      {(row.started || row.stages?.size || row.ended) && (
        <details className="omp-chat-details omp-chat-message__stages">
          <summary>消息阶段</summary>
          <ul>
            {row.started && <li>消息开始</li>}
            {row.stages &&
              [...row.stages].map((stage) => <li key={stage}>{stageLabels[stage]}</li>)}
            {row.ended && <li>消息结束</li>}
          </ul>
        </details>
      )}
    </article>
  );
}
