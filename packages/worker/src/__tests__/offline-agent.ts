/** 测试专用入口：只替换模型传输，SDK 回合、工具和落盘全部真实执行。 */
import type { StreamFn } from "@oh-my-pi/pi-agent-core";
import { AuthStorage } from "@oh-my-pi/pi-ai";
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { getAgentDbPath } from "@oh-my-pi/pi-utils";
import type { ManagedSession } from "@omp-bot/contracts";
import type { ManagedWriteChannel } from "../channel.js";
import { type ManagedAgent, openSdkAgent } from "../sdk-adapter.js";
import { offlineReply } from "./offline-stream.js";

/** 测试使用的静态目录模型；永远不访问它的真实服务。 */
export const OFFLINE_MODEL_ID = "openai/gpt-4o-mini";

/** 隔离的真实认证库只注入进程内测试凭据，不干预会话的角色或预设选择。 */
export async function offlineAuth(agentDir: string): Promise<AuthStorage> {
  const authStorage = await AuthStorage.create(getAgentDbPath(agentDir));
  authStorage.keys.setRuntime("openai", "offline-fixture-no-network");
  authStorage.keys.setRuntime("openrouter", "offline-fixture-no-network");
  return authStorage;
}

/** 使用专用流和隔离凭据运行同一个受管适配器。 */
export async function openOfflineAgent(
  config: ManagedSession,
  assertLive: () => void,
  onEvent: (event: AgentSessionEvent) => void,
  onSchedules: () => void,
  streamFn: StreamFn,
  inspect?: (result: CreateAgentSessionResult) => void,
  writes?: ManagedWriteChannel,
): Promise<ManagedAgent> {
  const authStorage = await offlineAuth(config.agentDir);
  return openSdkAgent(
    config,
    assertLive,
    onEvent,
    onSchedules,
    {
      streamFn,
      authStorage,
      defaultModelId: OFFLINE_MODEL_ID,
      ...(inspect && { inspect }),
    },
    writes,
  );
}

/** 测试专用 Worker 与生产 Worker 使用完全相同的工厂接口。 */
export async function createTestAgent(
  config: ManagedSession,
  assertLive: () => void,
  onEvent: (event: AgentSessionEvent) => void,
  onSchedules: () => void,
  writes?: ManagedWriteChannel,
): Promise<ManagedAgent> {
  return openOfflineAgent(
    config,
    assertLive,
    onEvent,
    onSchedules,
    offlineReply,
    undefined,
    writes,
  );
}
