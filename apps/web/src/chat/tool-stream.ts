/** 同一工具调用保持一张卡；正文与详情拥有各自的工件和预览。 */
import type { ArtifactRef, JsonValue, ProjectedToolResult } from "@omp-bot/contracts";
import type { Payload, ToolEvent, ToolOutput, ToolRow } from "./transcript-types.js";

/** 构造一个值得显示的内联值或工件；空字符串和 null 仍是实际数据。 */
export function payload(value: JsonValue | undefined, ref?: ArtifactRef): Payload | undefined {
  if (ref) return { ref, ...(value !== undefined ? { value } : {}) };
  return value !== undefined ? { value } : undefined;
}

function output(result: ProjectedToolResult | undefined, refs: readonly ArtifactRef[]): ToolOutput {
  const content = payload(
    result?.content,
    refs.find((ref) => ref.channel === "content"),
  );
  const details = payload(
    result?.details,
    refs.find((ref) => ref.channel === "details"),
  );
  return { ...(content && { content }), ...(details && { details }) };
}

/** 相同通道的同一份字节无需再展示一遍；不同通道不能相互覆盖。 */
export function contentKey(ref: ArtifactRef): string {
  return `${ref.channel}:${ref.sha256}:${ref.byteLength}`;
}

function remember(row: ToolRow, prior?: Payload, replacement?: Payload): void {
  const ref = prior?.ref;
  if (!ref) return;
  const key = contentKey(ref);
  if (replacement?.ref && contentKey(replacement.ref) === key) return;
  row.earlier ??= new Map();
  row.earlier.set(key, ref);
}

/** 将模型组装完成的参数与正式执行参数合入同一工具卡。 */
export function updateToolArgs(row: ToolRow, args?: Payload): void {
  if (!args) return;
  remember(row, row.args, args);
  row.args = args;
}

function updateOutput(row: ToolRow, next: ToolOutput): void {
  remember(row, row.partial?.content, next.content);
  remember(row, row.partial?.details, next.details);
}

/** 消费一个工具事件；重复终态不累加，迟到片段不使工具重新运行。 */
export function applyToolEvent(row: ToolRow, event: ToolEvent, cursor: number): void {
  if (row.settled) return;
  row.name = event.toolName;
  switch (event.type) {
    case "tool_execution_start":
      row.started = true;
      if (event.intent !== undefined) row.intent = event.intent;
      updateToolArgs(row, payload(event.args, event.argsRef));
      return;
    case "tool_execution_update": {
      updateToolArgs(row, payload(event.args, event.argsRef));
      const partial = output(event.partialResult, event.artifacts ?? []);
      updateOutput(row, partial);
      row.partial = partial;
      return;
    }
    case "tool_stream_update":
      row.stream ??= [];
      row.stream.push({ cursor, payload: payload(event.update, event.payloadRef) ?? {} });
      return;
    case "tool_execution_end": {
      const final = output(event.result, event.artifacts ?? []);
      updateOutput(row, final);
      row.final = final;
      row.settled = event.isError === undefined ? "ended" : event.isError ? "failed" : "completed";
      return;
    }
  }
  event satisfies never;
}
