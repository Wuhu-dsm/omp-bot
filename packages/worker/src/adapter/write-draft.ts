/** 主对话只投影 Write 草稿行数；参数解码沿用 OMP 的流式预览，不碰文件或执行记录。 */
import { getStreamingPartialJson } from "@oh-my-pi/pi-ai/utils/block-symbols";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent";
import { streamingStringKeysForTool, ToolArgsRevealController } from "@oh-my-pi/pi-coding-agent/modes/controllers/tool-args-reveal";
import { countNewlines } from "@oh-my-pi/pi-utils";
import type { EventBody } from "@omp-bot/protocol";

/** SDK 同步解码，只有行数变化才跨进程；显示节奏交给渲染器。 */
export class WriteDraft {
  private readonly reveal = new ToolArgsRevealController({ getSmoothStreaming: () => false });
  private last?: { id: string; text: string; breaks: number; lines: number };

  /** 消息中断可能没有 toolcall_end，消息边界也要释放未完成参数。 */
  observe(raw: AgentSessionEvent): EventBody | undefined {
    if (raw.type === "agent_end" || (raw.type === "message_end" && raw.message.role === "assistant")) {
      this.reveal.stop();
      this.last = undefined;
    }
    if (raw.type !== "message_update") return;
    const update = raw.assistantMessageEvent;
    if (update.type === "toolcall_end") {
      this.reveal.finish(update.toolCall.id);
      if (this.last?.id === update.toolCall.id) this.last = undefined;
      return;
    }
    if (update.type !== "toolcall_delta") return;
    const call = update.partial.content[update.contentIndex];
    if (call?.type !== "toolCall" || call.name !== "write") return;
    const json = getStreamingPartialJson(call);
    const { path, content } = json ? this.reveal.setTarget(call.id, json, {
      rawInput: false, exposeRawPartialJson: false, streamingStringKeys: streamingStringKeysForTool(call.name, false),
    }) : call.arguments;
    if (typeof path !== "string" || !path || path.includes("://") || typeof content !== "string") return;
    const prior = this.last?.id === call.id ? this.last : undefined;
    if (prior?.text === content) return;
    // 只扫描追加部分；SDK 修正前缀时按新快照重算。末尾换行关闭当前行，不另算空行。
    const breaks = prior && content.startsWith(prior.text)
      ? prior.breaks + countNewlines(content.slice(prior.text.length)) : countNewlines(content);
    const lines = breaks + Number(!!content && !content.endsWith("\n"));
    this.last = { id: call.id, text: content, breaks, lines };
    if (lines === (prior?.lines ?? 0)) return;
    return { type: "message_delta", role: "assistant", deltaKind: "tool_call", toolName: call.name,
      toolCallId: call.id, writeLines: lines };
  }
}
