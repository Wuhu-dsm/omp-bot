/** 会话内模型切换的中文提示与运行中插话降级规则，避免切模时弹报错或透出英文错误码。 */
import type { ModelOptions } from '@omp-bot/protocol';
import type { Draft, ModelSummary, Pending, Permission, RunningConfig } from '../model';
import { selectedOptions } from '../model-options';

/** 从即将送往宿主的投递参数构造当前运行轮的配置快照。 */
export function runningConfigFromParams(params: {
  /** 模型供应商标识。 */ provider?: string;
  /** 模型标识。 */ modelId?: string;
  /** 思考等级。 */ thinkingLevel?: ModelOptions['thinkingLevel'];
  /** 响应速度。 */ modelSpeed?: ModelOptions['modelSpeed'];
  /** 工具权限。 */ permission: Permission;
}): RunningConfig {
  return {
    provider: params.provider,
    modelId: params.modelId,
    thinkingLevel: params.thinkingLevel,
    modelSpeed: params.modelSpeed,
    permission: params.permission,
  };
}

/** 比较草稿与当前运行轮配置是否发生模型或参数变更。 */
export function runningConfigDiff(running: RunningConfig | undefined, draft: Draft): 'none' | 'model' | 'options' {
  if (!running) return 'none';
  const model = draft.model;
  if (model && (running.provider !== model.provider || running.modelId !== model.id)) return 'model';
  const options = model ? selectedOptions(model, draft.choices) : {};
  if (draft.permission !== running.permission ||
      options.thinkingLevel !== running.thinkingLevel ||
      options.modelSpeed !== running.modelSpeed) {
    return 'options';
  }
  return 'none';
}

/** 去除跨进程错误前缀（如 COMMAND_FAILED: ），避免界面展示英文错误码。 */
export function stripProtocolErrorCode(detail: string): string {
  return detail.replace(/^[A-Z0-9_]+:\s*/, '');
}

/** 判断是否为 Worker 拒绝在运行中插话切换模型/参数的提示。 */
export function isMidTurnSwitchError(detail: string): boolean {
  return stripProtocolErrorCode(detail).includes('请在当前轮结束后切换模型');
}

/** 构造用户切换模型后的简洁中文 Toast 文案。 */
export function formatModelSwitchNotice(model: ModelSummary, inChat: boolean): string {
  return inChat ? `已切换至 ${model.name}，将在下一轮生效` : `已切换至 ${model.name}`;
}

/** 构造因运行中已切换模型/参数而自动转为下一轮排队的中文提示。 */
export function formatDeferredQueueNotice(diff: 'model' | 'options', scene: 'submit' | 'steer' | 'toggle'): string {
  if (scene === 'submit') {
    return diff === 'model' ? '已切换模型，消息已排入下一轮发送' : '配置已变更，消息已排入下一轮发送';
  }
  if (scene === 'steer') {
    return diff === 'model' ? '已切换模型，消息已改为下一轮发送' : '配置已变更，消息已改为下一轮发送';
  }
  return diff === 'model' ? '该消息已切换模型，将在下一轮生效后发送' : '该消息已变更配置，将在下一轮生效后发送';
}

/** 将运行中不可插话的待发项原位转为下一轮排队，不暂停队列。 */
export function convertItemToFollowUp(queue: readonly Pending[], target: Pending): Pending[] {
  return queue.map(item => item === target ? { ...item, mode: 'followUp' as const } : item);
}

/** 校验待发项能否在运行中切回插话；若配置已变更则返回友好中文提示。 */
export function deferredToggleNotice(
  running: boolean,
  runningConfig: RunningConfig | undefined,
  queue: readonly Pending[],
  id: string,
  mode?: Pending['mode'],
): string | undefined {
  if (mode !== 'steer' || !running) return undefined;
  const item = queue.find(p => p.id === id);
  const diff = item ? runningConfigDiff(runningConfig, item) : 'none';
  return diff === 'none' ? undefined : formatDeferredQueueNotice(diff, 'toggle');
}

/** 归类运行中插话回执异常：若是切模/参数冲突则降级为下一轮排队且不暂停，否则剥离英文错误码。 */
export function classifySteerError(error: unknown): { /** 是否应降级为下一轮排队。 */ defer: boolean; /** 面向用户的中文说明。 */ notice: string } {
  const reason = stripProtocolErrorCode((error as Error).message);
  if (isMidTurnSwitchError(reason)) return { defer: true, notice: '当前轮次结束后将自动切换模型并发送该消息' };
  return { defer: false, notice: `插话未送达，待发消息已暂停：${reason}` };
}
