/** 单次设置 Worker：从标准输入读取一项操作，返回一次有界 JSON 回复。 */
import type { AdvisorSettingsSnapshot, AgentSettingsReply } from '@omp-bot/protocol';
import { requestAdvisorSettings } from './advisor-settings.ts';
import { requestAgentSettings } from './agent-settings.ts';
import { AgentSettingsError } from './agent-settings-paths.ts';
import { DefinitionError } from './subagent-definitions.ts';

const maxRequestBytes = 256 * 1024;

async function readRequest(): Promise<unknown> {
  let count = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    count += chunk.byteLength;
    if (count > maxRequestBytes) throw new AgentSettingsError('设置请求超过 256 KB。');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks, count).toString('utf8'));
  } catch {
    throw new AgentSettingsError('设置请求无效。');
  }
}

/** 目录只能来自宿主的 cwd 与启动参数；操作正文不进入启动参数及日志。 */
export async function runAgentSettingsCli(agentDir: string): Promise<void> {
  let reply: AgentSettingsReply | { ok: true; result: AdvisorSettingsSnapshot };
  try {
    const input = await readRequest();
    const scope = { cwd: process.cwd(), agentDir };
    const type = (input as { type?: unknown } | null)?.type;
    if (typeof type === 'string' && type.startsWith('advisor_')) {
      reply = { ok: true, result: await requestAdvisorSettings(scope, input) };
    } else {
      reply = { ok: true, result: await requestAgentSettings({ ...scope, allowGeneration: true }, input) };
    }
  } catch (error) {
    reply = { ok: false, error: error instanceof AgentSettingsError || error instanceof DefinitionError ? error.message
      : '无法读取模型或子代理设置，请检查所选配置目录。' };
  }
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  process.stdout.write(JSON.stringify(reply), error => error ? reject(error) : resolve());
  await promise;
}
