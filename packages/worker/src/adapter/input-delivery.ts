/** 只校验投递时的会话与选项，不在附件等待期间切换执行上下文。 */
import type { AgentSession } from '@oh-my-pi/pi-coding-agent';
import type { PromptOptions } from '@oh-my-pi/pi-coding-agent/session/agent-session-types';
import type { ModelOptions, SessionPromptParams } from '@omp-bot/protocol';
import type { SessionToolPolicy } from './session-tools.ts';
import { assertEditIdle } from './session-edit.ts';

/** 锁定本次桌面插话的原轮；只有 SDK 实际入队才确认媒体已移交。 */
export function steerDelivery(active: () => Promise<void> | undefined, current: () => boolean) {
  const turn = active();
  const ended = '本轮已结束，请重新发送插话';
  const check = () => {
    if (!current()) throw new Error('当前消息已被取消，请重新发送');
    if (!turn || turn !== active()) throw new Error(ended);
  };
  check();
  return {
    check,
    async prompt(options: PromptOptions, send: (options: PromptOptions) => Promise<boolean>,
      warn: (error: unknown) => void): Promise<boolean> {
      check();
      let enqueued = false;
      try {
        await send({ ...options,
          onPromptQueued: messages => {
            enqueued = true;
            options.onPromptQueued?.(messages);
          },
          // 19.7.1 的直发回调在预检及交付之前，队列回调则先于此回调。
          // 这里只拒绝无归属的直发，不撤回已经进入内核队列的消息。
          onPromptAdmitted: () => { if (!enqueued) throw new Error(ended); },
        });
      } catch (error) {
        if (!enqueued) throw error;
        warn(error);
      }
      if (!enqueued) throw new Error(ended);
      return true; // 已转交给内核，不代表完成了整轮。
    },
  };
}

/** 校验只在用户实际投递的消息上执行，不能从正文推断系统执行授权。 */
export function planDelivery(params: SessionPromptParams, session: AgentSession, toolPolicy: SessionToolPolicy,
  requested: ModelOptions, desktop: boolean, active: boolean, writing: boolean) {
  const { provider, modelId, thinkingLevel, modelSpeed, streamingBehavior, editTarget } = params;
  if (desktop && params.message.trimStart().startsWith('/')) throw new Error('请从主输入框执行快捷操作');
  if (editTarget !== undefined) {
    if (streamingBehavior !== undefined || params.attachments?.length || params.imagePositions !== undefined) {
      throw new Error('改发不能用于插话、排队或附加新文件');
    }
    assertEditIdle(session, active, writing);
  } else if (params.editImageOffsets !== undefined) {
    throw new Error('只有改发可调整原图片位置');
  }
  if (Boolean(provider) !== Boolean(modelId)) throw new Error('必须同时指定模型和提供商');
  if (params.permission !== undefined && !['yolo', 'always-ask-cached'].includes(params.permission)) {
    throw new Error('无效的工具权限');
  }
  const wantsModel = Boolean(provider && modelId);
  const busy = active || session.isStreaming;
  const queued = busy && streamingBehavior !== undefined;
  const permission = params.permission ?? (queued || desktop ? toolPolicy.mode : 'yolo');
  if (busy) {
    if (!queued) throw new Error('会话正在运行，请选择插话或排队');
    if ((wantsModel && (session.model?.provider !== provider || session.model?.id !== modelId)) || permission !== toolPolicy.mode ||
        ((wantsModel || thinkingLevel !== undefined) && thinkingLevel !== requested.thinkingLevel) ||
        ((wantsModel || modelSpeed !== undefined) && modelSpeed !== requested.modelSpeed)) {
      throw new Error('请在当前轮结束后切换模型、思考等级、响应速度或工具权限');
    }
  }
  return { wantsModel, queued, permission };
}
