/** 按 SDK 的留存行号读取一个可信输出流，不把工具的摘要当作原始日志。 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import type { AsyncJob } from "@oh-my-pi/pi-coding-agent/async/job-manager";
import { jobOutputSources, primaryOutputSource } from "@oh-my-pi/pi-coding-agent/async/job-output";
import type { JobOutputSourceRef, SessionJobInspectionResult } from "@omp-bot/protocol";
import { jobCalls } from "./job-history.ts";

/** IPC 字符上限与 S1.5 一致；行上限限制读取和脱敏的成本。 */
const MAX_OUTPUT_CHARS = 16_384;
const MAX_OUTPUT_LINES = 120;

type InspectOutput = Pick<SessionJobInspectionResult, "outputTail" | "outputFirstLine" | "outputTruncated" | "outputSources">;

function newlineCount(text: string, before = text.length): number {
  if (before === 0) return 0;
  let lines = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < before; i = text.indexOf("\n", i + 1)) lines++;
  return lines;
}

/** 优先展示实际 stdout，其次才用 SDK 为管道或重定向保存的来源。 */
export async function inspectNativeJobOutput(job: AsyncJob, fallback: string | undefined, clean: (text: string) => string): Promise<InspectOutput> {
  const sources = await jobOutputSources(job);
  const primary = primaryOutputSource(sources, () => 0);
  const page = await primary?.readLines(1, MAX_OUTPUT_LINES, { newest: true });
  const saved = job.resultTail;
  const hasLines = page && page.lines.length > 0;
  const firstLine = hasLines ? page.from : saved?.from;
  const raw = hasLines ? page.lines.join("\n") : saved
    ? [...saved.lines, ...(saved.fragment === undefined ? [] : [saved.fragment])].join("\n")
    : fallback;
  const outputSources = sources.map(({ id, kind, label }): JobOutputSourceRef => ({
    kind: "stream", id: kind === "output" ? String(id) : `${kind}:${id}`, label: kind === "output" ? "输出" : clean(label),
  }));
  if (!outputSources.length && saved) outputSources.push({ kind: "stream", id: String(saved.streamId) });
  if (raw === undefined) return { outputSources };
  const text = clean(raw);
  const offset = Math.max(0, text.length - MAX_OUTPUT_CHARS);
  // 秘密本身可能跨行；只有脱敏未破坏换行映射时才能保留原始行号。
  const numbered = firstLine !== undefined && (text === raw || newlineCount(text) === newlineCount(raw));
  return {
    outputTail: text.slice(offset), outputFirstLine: numbered ? firstLine + newlineCount(text, offset) : undefined,
    outputTruncated: offset > 0 || (firstLine ?? 1) > 1 || Boolean(page?.clipped.length) ||
      (!hasLines && !saved && job.latestDetails?.meta?.truncation !== undefined),
    outputSources,
  };
}

/** Eval 没有 OS 命令行；只用 SDK 单元结果或同一个根会话确切关联的实际调用代码。 */
export function inspectedEvalSource(session: AgentSession, job: AsyncJob): string | undefined {
  if (job.type !== "eval") return;
  const cells = job.latestDetails?.cells;
  const code: unknown = Array.isArray(cells) && cells.length === 1 ? cells[0]?.code : undefined;
  if (typeof code === "string") return code;
  const callId = jobCalls.get(job);
  if (!callId || job.ownerId !== session.getAgentId()) return;
  const messages = session.messages;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "assistant") continue;
    for (const block of message.content) {
      if (block.type === "toolCall" && block.id === callId && block.name === "eval") {
        return typeof block.arguments.code === "string" ? block.arguments.code : undefined;
      }
    }
  }
}
