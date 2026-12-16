/// <reference path="./agent-settings-prompts.d.ts" />
/** 沿用 /agents 的原生提示词与选模，直接完成一次隔离推理，不创建会话。 */
import type { AgentSettingsDraft } from '@omp-bot/protocol';
import { completeSimple, type Api } from '@oh-my-pi/pi-ai';
import { resolvedApiKeyBearer } from '@oh-my-pi/pi-ai/auth-retry';
import type { ModelRegistry, Settings } from '@oh-my-pi/pi-coding-agent';
import { resolveConfiguredModelPatterns, resolveModelOverride } from '@oh-my-pi/pi-coding-agent/config/model-resolver';
import architectPrompt from '@oh-my-pi/pi-coding-agent/prompts/system/agent-creation-architect' with { type: 'text' };
import userPrompt from '@oh-my-pi/pi-coding-agent/prompts/system/agent-creation-user' with { type: 'text' };
import { prompt } from '@oh-my-pi/pi-utils';
import { AgentSettingsError, settingText } from './agent-settings-paths.ts';
import { parseAgentDraft } from './subagent-draft.ts';

// 仅允许原生 HTTP 适配器；代理协议、进程、网关以及其他不受 fetch 边界约束的传输不能安全限次。
const directApis = {
  'openai-completions': true, 'openai-responses': true, 'azure-openai-responses': true, 'openai-codex-responses': true,
  openrouter: true, 'anthropic-messages': true, 'google-generative-ai': true, 'google-vertex': true,
  'google-interactions': true, 'ollama-chat': true, 'kiro-api': true,
} satisfies Partial<Record<Api, true>>;

/** 明确的生成操作只发送职责和原生生成提示，不保存文件、历史或工具权限。 */
export async function generateSettingsDraft(settings: Settings, registry: ModelRegistry, input: unknown): Promise<AgentSettingsDraft> {
  const description = settingText(input, '请先描述子代理的职责。');
  if (description.length > 8000) throw new AgentSettingsError('职责描述过长，请精简至 8000 字以内。');
  const patterns = resolveConfiguredModelPatterns(settings.getModelRole('default'), settings);
  const selection = resolveModelOverride(patterns, registry, settings).model ?? registry.getAvailable()[0];
  if (!selection) throw new AgentSettingsError('没有可用于生成草稿的模型，请先配置模型或手动填写。');
  if (selection.transport === 'pi-native' || !Object.hasOwn(directApis, selection.api)) {
    throw new AgentSettingsError('当前模型的传输方式无法保证单次草稿请求，请切换模型或手动填写。');
  }
  // 未确认的思考参数交给服务端默认处理，避免模型发现或思考探测额外发送请求。
  const model = selection.thinking?.unverified || selection.thinking?.dialectUnverified
    ? { ...selection, thinking: undefined, reasoning: false } : selection;
  const controller = new AbortController();
  let sent = false;
  try {
    // 解析一次原生凭据，不把可以轮换、重试的解析器传给推理 API。
    const resolved = await registry.resolver(model)({ lastChance: false, error: undefined, signal: controller.signal });
    const credential = typeof resolved === 'object' ? resolved : undefined;
    const apiKey = resolvedApiKeyBearer(resolved);
    if (!apiKey && registry.hasCommandBackedApiKey(model.provider)) throw new Error('命令凭据不可用于草稿生成');
    const message = await completeSimple(model, {
      systemPrompt: [prompt.render(architectPrompt, {})],
      messages: [{ role: 'user', content: prompt.render(userPrompt, { request: description }), timestamp: Date.now() }],
    }, {
      apiKey, credentialId: credential?.credentialId, oauthIdentity: credential?.oauthIdentity,
      signal: controller.signal,
      maxHttpAttempts: 1, codexSseMaxAttempts: 1, acceptEmptyResponse: true,
      cacheRetention: 'none', statefulResponses: false, storeResponses: false, preferWebsockets: false,
      disableServerSideFallback: true,
      fetch: async (input, init) => {
        // 每种原生适配器只有一次实际发送机会，不让传输重试或重定向再次发送职责。
        if (sent) throw new Error('草稿不允许重复发送');
        sent = true;
        try {
          const response = await fetch(input, { ...init, redirect: 'manual' });
          if (!response.ok) controller.abort();
          return response;
        } catch (error) {
          controller.abort();
          throw error;
        }
      },
    });
    if (!sent || message.stopReason === 'error' || message.stopReason === 'aborted') throw new Error('草稿请求失败');
    if (message.stopReason === 'length') throw new AgentSettingsError('草稿生成达到输出上限，请精简职责后重新生成或手动填写。');
    const draft = message.stopReason === 'stop' &&
      parseAgentDraft(message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n'));
    if (!draft) throw new AgentSettingsError('模型返回的草稿格式不符合要求，请重新生成或手动填写。');
    return draft;
  } catch (error) {
    if (error instanceof AgentSettingsError) throw error;
    throw new AgentSettingsError('未能生成草稿，请检查可用模型与连接，或改为手动填写。');
  }
}
