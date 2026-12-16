/** 在 Worker 中持有单轮 SDK 视图，仅按请求返回脱敏文字片段。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { ContextViewCategory, ContextViewEntry } from "@oh-my-pi/pi-coding-agent/session/context-view-model";
import { diagnosticTranscriptMessage } from "@oh-my-pi/pi-coding-agent/session/diagnostic-transcript";
import { INTERRUPTED_THINKING_MESSAGE_TYPE } from "@oh-my-pi/pi-coding-agent/session/messages";
import type { ContextPreviewPage } from "@omp-bot/protocol";
import { redactContextText } from "./context-privacy.ts";

const listSize = 25;
const previewSize = 150;
const labelSize = 240;
const bodySize = 8192;
const privateThinking = "此条目包含未公开的推理，无法预览。";

/** 仅接受线缆参数，永不把 SDK 视图、条目 ID 或来源对象交给控制面。 */
export type ReadContextPreview = (query: Record<string, unknown> | undefined) => ContextPreviewPage | null;

function index(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function endOfPage(text: string, offset: number, size: number): number {
  const end = Math.min(offset + size, text.length);
  // 不把 UTF-16 代理对拆到两页。
  const next = text.charCodeAt(end);
  return next >= 0xdc00 && next <= 0xdfff ? end - 1 : end;
}

function labelFor(category: ContextViewCategory["id"], label: string): string {
  switch (category) {
    case "system-prompt": return label.replace(/^System Block (\d+)$/, "系统提示块 $1");
    case "user-messages": return label.replace(/^user · message (\d+)$/, "用户消息 $1")
      .replace(/^developer · message (\d+)$/, "开发者消息 $1");
    case "assistant-messages": return label.replace(/^text · message (\d+)$/, "助手消息 $1")
      .replace(/^image · message (\d+)$/, "助手图片 · 消息 $1")
      .replace(/^fallback · message (\d+)$/, "模型回退 · 消息 $1");
    case "assistant-thinking": return label.replace(/^Thinking (\d+\/\d+) · message (\d+)$/, "助手思考 $1 · 消息 $2");
    default: return label;
  }
}

function displayText(entry: ContextViewEntry): string {
  let text = entry.text;
  // 标记内的文件名或技能名仍是技术标识，只翻译 SDK 加入的外围文字。
  if (entry.sourceMarkers) {
    let cursor = 0, translated = "";
    for (const { start, end, category } of entry.sourceMarkers) {
      const name = text.slice(start, end).replace(/^\[Shown in (?:Instruction Files|Skills): /, "").slice(0, -1);
      translated += `${text.slice(cursor, start)}[见${category === "skills" ? "技能" : "指令文件"}：${name}]`;
      cursor = end;
    }
    text = translated + text.slice(cursor);
  }
  return text.replace(/\[video · [^\r\n]*?\]/g, "[视频]")
    .replace(/\[(image|audio) · ([^\r\n]*?) · ~(\d+) bytes\]/g,
      (_, kind: string, mime: string, size: string) => `[${kind === "image" ? "图片" : "音频"} · ${mime} · 约 ${size} 字节]`)
    .replace(/^\[Arguments unavailable\]$/, "无法预览工具参数。")
    .replace(/^\[Content unavailable\]$/, "无法预览此条目的内容。")
    .replace(/^Schema unavailable: [^\r\n]*/m, "无法预览工具参数结构。")
    .replace(/^\[provider fallback: (.+) to (.+)\]$/, "[模型回退：$1 → $2]");
}

/** 同一视图同时服务统计和预览；只保留已明确公开的推理摘要，不复制其他正文。 */
export function createContextPreview(anchorId: string, categories: readonly ContextViewCategory[],
  session: AgentSession): ReadContextPreview {
  const messages = session.agent.state.messages;
  for (const category of categories) {
    if (category.id !== "assistant-thinking" && category.id !== "user-messages") continue;
    for (const [i, entry] of category.entries.entries()) {
      // SDK 条目 ID 带原消息下标；回放可能移除部分块，转换后的块下标不能认定公开性。
      const source = entry.id.match(/^[^/]+\/(\d+)\//)?.[1];
      const message = source === undefined ? undefined : messages[Number(source)];
      let text = entry.text;
      if (category.id === "assistant-thinking") {
        const publicText = message?.role === "assistant" && message.content.some(block =>
          block.type === "thinking" && block.summary === true && block.thinking === entry.text);
        if (!publicText) text = privateThinking;
      } else if (message?.role === "custom" && message.customType === INTERRUPTED_THINKING_MESSAGE_TYPE) {
        // 部分模型把被中断的推理包装成用户消息用于续接，并未因此公开。
        text = privateThinking;
      } else if (message?.role === "branchSummary" || message?.role === "compactionSummary") {
        const safe = diagnosticTranscriptMessage(message);
        if (safe.role === message.role && safe.summary !== message.summary) {
          const at = text.indexOf(message.summary);
          text = at < 0 ? privateThinking : text.slice(0, at) + safe.summary + text.slice(at + message.summary.length);
        }
      }
      if (text !== entry.text) category.entries[i] = { ...entry, text };
    }
  }

  const clean = (text: string) => redactContextText(text, session);
  return query => {
    if (!query || query.anchorId !== anchorId || !index(query.offset) ||
        (query.entry !== undefined && !index(query.entry))) return null;
    const { offset, entry } = query;
    const category = categories.find(item => item.id === query.category);
    if (!category) return null;
    if (entry === undefined) {
      const entries = category.entries.slice(offset, offset + listSize).map(item => {
        const label = clean(labelFor(category.id, item.label));
        const text = clean(displayText(item));
        return {
          label: label.slice(0, endOfPage(label, 0, labelSize)),
          tokens: item.thinkingGroup ? undefined : item.tokens,
          preview: text.slice(0, endOfPage(text, 0, previewSize)),
        };
      });
      return { entries, total: category.entries.length };
    }
    const item = category.entries[entry];
    if (!item) return null;
    const text = clean(displayText(item));
    const end = endOfPage(text, offset, bodySize);
    return { text: text.slice(offset, end), next: end < text.length ? end : undefined };
  };
}
