/** 单次用量统计 Worker：从标准输入读取受控请求，返回脱敏 JSON 快照。 */
import type { UsageStatsReply, UsageStatsRequest } from "@omp-bot/protocol";
import { queryUsageStats } from "./usage-stats.ts";

const MAX_REQUEST_BYTES = 16 * 1024;
const VALID_KINDS = new Set(["overview", "wrapped", "today"]);

async function readRequest(): Promise<UsageStatsRequest> {
  let count = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    count += chunk.byteLength;
    if (count > MAX_REQUEST_BYTES) throw new Error("用量统计请求过大。");
    chunks.push(chunk);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks, count).toString("utf8"));
  } catch {
    throw new Error("用量统计请求格式无效。");
  }
  if (!parsed || typeof parsed !== "object" || !VALID_KINDS.has(String((parsed as { kind?: unknown }).kind))) {
    throw new Error("不支持的用量统计请求类型。");
  }
  return parsed as UsageStatsRequest;
}

/** 执行单次统计查询并将结果写入标准输出。 */
export async function runUsageStatsCli(agentDir: string): Promise<void> {
  let reply: UsageStatsReply;
  try {
    const request = await readRequest();
    const data = await queryUsageStats(agentDir, request);
    reply = { ok: true, data };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[worker-usage-stats] 查询失败：${detail}\n`);
    reply = { ok: false, error: "暂时无法读取本地用量统计，请稍后重试。" };
  }
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  process.stdout.write(JSON.stringify(reply), error => (error ? reject(error) : resolve()));
  await promise;
}
