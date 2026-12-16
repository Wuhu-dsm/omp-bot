/** 安装至隔离项目的扩展：验证编译产物提供实际 SDK 导出，且只向测试端点发送请求。 */
import { createAssistantMessageEventStream } from '@oh-my-pi/pi-ai';

export default async function register(pi) {
  if (typeof createAssistantMessageEventStream !== 'function') throw new Error('SDK 导入失败');
  await Bun.write('loaded', 'loaded');
  pi.registerProvider('desktop-plugin', {
    baseUrl: await Bun.file('endpoint').text(), api: 'openai-completions', authHeader: true,
    oauth: { name: '本地供应商', login: async () => 'test-module-credential' },
    models: [{ id: 'local-chat', name: '插件模型', input: ['text'], reasoning: false, contextWindow: 32000,
      maxTokens: 1024, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
}
