import { publicSummary } from "./entry.ts";

type Message = { role: string; content?: unknown };
export type ReplyEvent = {
  type: string;
  message?: Message;
  assistantMessageEvent?: { type: string; delta?: string; contentIndex?: number; partial?: Message };
};
export type ReplyDelta = (text: string, kind?: "summary" | "replace", replaceBytes?: number) => void;

/** Only the settled block knows whether streamed thinking was a summary or a trace.
 * Reuse the journal visibility boundary; never send a raw partial, signature or delta. */
export function publicReplies(emit: ReplyDelta) {
  let sent = "", hasSummary = false;
  const summaries = new Set<number>();

  function publish(content: unknown[], index: number) {
    if (summaries.has(index)) return;
    const summary = publicSummary([content[index]]);
    if (!summary) return;
    summaries.add(index);
    emit((hasSummary ? "\n" : "") + summary, "summary");
    hasSummary = true;
  }

  function settle(content: unknown[]) {
    const text = content.flatMap(p => p && typeof p === "object" && "type" in p && p.type === "text" &&
      "text" in p && typeof p.text === "string" ? [p.text] : []).join("\n");
    if (text === sent) return;
    if (text.startsWith(sent)) emit(text.slice(sent.length));
    else emit(text, "replace", Buffer.byteLength(sent));
    sent = text;
  }

  return (event: ReplyEvent) => {
    if (event.type === "message_start" && event.message?.role === "assistant") {
      sent = "";
      summaries.clear();
    } else if (event.type === "message_end" && event.message?.role === "assistant") {
      const { content } = event.message;
      if (!Array.isArray(content)) return;
      for (let i = 0; i < content.length; ++i) publish(content, i);
      settle(content);
    } else if (event.type === "message_update") {
      const m = event.assistantMessageEvent;
      if (m?.type === "text_delta" && m.delta) {
        sent += m.delta;
        emit(m.delta);
        return;
      }
      const content = m?.partial?.content;
      if (!Array.isArray(content) || m?.partial?.role !== "assistant") return;
      if (m.type === "thinking_end" && m.contentIndex !== undefined) publish(content, m.contentIndex);
      if (m.type === "text_end") settle(content);
    }
  };
}
