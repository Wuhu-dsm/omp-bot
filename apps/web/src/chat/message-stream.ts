/** 按消息及内容索引折叠累积快照；结束负载替换而不是追加。 */
import type { ArtifactRef, AssistantMessageDelta, ProjectedMessage } from "@omp-bot/contracts";
import type { MessageRow, TextBlock } from "./transcript-types.js";

type TextDelta = Extract<AssistantMessageDelta, { delta: string } | { content: string }>;

function blockAt(row: MessageRow, index: number, kind: TextBlock["kind"]): TextBlock {
  row.blocks ??= [];
  const blocks = row.blocks;
  const last = blocks.at(-1);
  if (last?.index === index) return last;
  const block: TextBlock = { index, kind, text: "" };
  const position =
    last && last.index > index ? blocks.findIndex((item) => item.index >= index) : -1;
  if (position < 0) blocks.push(block);
  else {
    const found = blocks[position];
    if (found?.index === index) return found;
    blocks.splice(position, 0, block);
  }
  return block;
}

/** 用终态摘要丰富已存在的行；空的头部不能覆盖已显示的正文。 */
export function applySummary(row: MessageRow, summary: ProjectedMessage): void {
  const { text, payloadRef } = summary;
  if (text !== undefined || payloadRef) {
    row.summary = summary;
  } else if (row.summary.role !== summary.role) {
    row.summary = { ...row.summary, role: summary.role };
  }
}

function appendRef(block: TextBlock, ref: ArtifactRef): void {
  block.fragments ??= [];
  block.fragments.push(ref);
}

function applyText(row: MessageRow, delta: TextDelta): void {
  const kind = delta.type.startsWith("thinking")
    ? "thinking"
    : delta.type === "toolcall_delta"
      ? "arguments"
      : "text";
  const block = blockAt(row, delta.contentIndex, kind);
  if (block.final) return;
  if ("delta" in delta) {
    block.text += delta.delta;
    if (delta.payloadRef) appendRef(block, delta.payloadRef);
    return;
  }
  block.text = delta.content;
  block.final = delta.payloadRef ? { ref: delta.payloadRef } : {};
}

/** 消费助手的全部增量分支，失败与正常结束独立显示。 */
export function applyMessageDelta(row: MessageRow, delta: AssistantMessageDelta): void {
  row.stages ??= new Set();
  row.stages.add(delta.type);
  switch (delta.type) {
    case "start":
      return;
    case "text_start":
      blockAt(row, delta.contentIndex, "text");
      return;
    case "thinking_start":
      blockAt(row, delta.contentIndex, "thinking");
      return;
    case "toolcall_start":
      blockAt(row, delta.contentIndex, "arguments");
      return;
    case "text_delta":
    case "text_end":
    case "thinking_delta":
    case "thinking_end":
    case "toolcall_delta":
      applyText(row, delta);
      return;
    case "image_end":
      blockAt(row, delta.contentIndex, "image").final = { ref: delta.imageRef };
      return;
    case "toolcall_end": {
      const block = blockAt(row, delta.contentIndex, "arguments");
      const call = delta.toolCall;
      block.toolName = call.name;
      block.final = {};
      block.text = "";
      return;
    }
    case "done":
      applySummary(row, delta.messageSummary);
      row.reason = delta.reason;
      row.settled = true;
      return;
    case "error":
      row.error = { reason: delta.reason, message: delta.errorMessage };
      return;
  }
  delta satisfies never;
}
