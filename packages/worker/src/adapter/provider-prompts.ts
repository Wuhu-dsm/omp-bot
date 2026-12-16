import type { OAuthLoginController } from '@oh-my-pi/pi-ai';
import type { ProviderQuestion } from '@omp-bot/protocol';

type NativeQuestion = Parameters<OAuthLoginController['onPrompt']>[0];
type NativeAuthorization = Parameters<OAuthLoginController['onAuth']>[0];

const questionLabels: Readonly<Record<string, string>> = {
  'Enter custom base URL': '输入自定义 API 基础地址',
  'Enter custom Token Plan base URL': '输入自定义 Token Plan API 基础地址',
  'Enter your Otari API root, including its prefix': '输入 Otari API 根地址（含路径前缀）',
  'Paste your Cloudflare AI Gateway token/API key': '粘贴 Cloudflare AI Gateway 令牌或 API 密钥',
  'Enter your Cloudflare account ID': '输入 Cloudflare 账号 ID',
  'Enter your Cloudflare AI Gateway ID': '输入 Cloudflare AI Gateway 网关 ID',
  'GitHub Enterprise URL/domain (blank for github.com)': '输入 GitHub Enterprise 的网址或域名（使用 github.com 时留空）',
  'Enter your Snowflake account identifier or URL': '输入 Snowflake 账号标识或网址',
  'Enter Start URL': '输入 AWS IAM Identity Center 启动网址（Start URL）',
  'Enter Region': '输入 AWS IAM Identity Center 区域（Region）',
  'Enter your Perplexity email address': '输入 Perplexity 登录邮箱',
  'Enter the code sent to your email': '输入邮件中的登录验证码',
  'Enter the code from your authenticator app': '输入验证器应用中的验证码',
  'Paste the authorization code (or callback URL)': '粘贴授权码或完整回调地址',
  'Paste the authorization code (or full redirect URL):': '粘贴授权码或完整回调地址',
};

function questionLabel(text: string): string {
  if (Object.hasOwn(questionLabels, text)) return questionLabels[text]!;
  if (text.startsWith('Optional quota reporting:')) {
    const host = text.includes('bailian-cs.console.aliyun.com') ? 'bailian-cs.console.aliyun.com' : 'cs-data.qwencloud.com';
    return `可选的用量查询：在浏览器开发者工具的「网络」中刷新套餐页面，找到 ${host}/data/api.json 中 api 参数以 /tokenplan/personal/api/v2/usage 结尾的请求。粘贴请求标头中的完整 Cookie 值，或留空跳过。`;
  }
  if (text === 'Paste your Xiaomi API key (sk-... or Token Plan tp-... / ttp-...)') {
    return '粘贴小米 API 密钥（sk-…）或 Token Plan 密钥（tp-… / ttp-…）';
  }
  if (text.startsWith('Paste your Qwen OAuth token')) return '粘贴 Qwen OAuth 令牌或 API 密钥';
  if (text.startsWith('Paste your Hugging Face token')) return '粘贴 Hugging Face 令牌（HUGGINGFACE_HUB_TOKEN 或 HF_TOKEN）';
  if (text.startsWith('Optional: Paste LM Studio')) return '粘贴 LM Studio API 密钥，或留空使用本地默认值（可通过 LM_STUDIO_BASE_URL 配置服务地址）';
  const key = /^Paste (?:your )?(.+?) (?:API key|(?:proxy |virtual |secret |subscription |lanes )?(?:token|key))(.*)$/.exec(text);
  if (key) return `粘贴 ${key[1]} 的${/token/.test(text) && !/API key/.test(text) ? '令牌' : '密钥'}${
    key[2]?.includes('master key or virtual key') ? '（主密钥或虚拟密钥）' : ''}`;
  // 授权插件可定义原生提问，未知字段不能改写成通用密钥表单。
  return text;
}

const kiroMethods: Readonly<Record<string, string>> = {
  'Identity Center (your AWS organization)': 'Identity Center（AWS 组织）',
  'Builder ID (a personal, free account)': 'Builder ID（免费个人账号）',
  'API key (ksk_…)': 'API 密钥（ksk_…）',
};

/** 仅在 SDK 实际提问时呈现选项，原样保留供原生流程使用的值。 */
export function providerQuestion(id: string, prompt: NativeQuestion): ProviderQuestion {
  const text = prompt.message.trim();
  const question: ProviderQuestion = { id, label: text, ...(prompt.allowEmpty ? { optional: true } : {}) };
  if (prompt.riskAcknowledgement) {
    const warning = text.includes('Google explicitly supports ACP-compatible editors')
      ? 'Google 明确支持兼容 ACP 的编辑器，但对第三方编码智能体的指引不一致。此入口会使用你的 Antigravity 账号，通过 ACP 登录官方 agy CLI，是否继续由你自行决定。'
      : text;
    question.label = `${warning}\n如接受此风险，请亲自输入 yes 继续。`;
    return question;
  }
  if (/^Select (?:Alibaba Coding Plan endpoint|QwenCloud Token Plan region|Otari region): 1=/.test(text)) {
    const otari = text.startsWith('Select Otari');
    const labels = otari ? ['美国（默认）', '欧洲', '自托管'] :
      ['国际（默认）', text.includes('Beijing') ? '中国（北京）' : '中国', '自定义'];
    return { ...question, label: '选择服务区域或接入地址', choices: labels.map((label, i) => ({ label, value: String(i + 1) })) };
  }
  if (/^Select (?:Kiro login method|a Kiro profile:)/.test(text)) {
    const method = text.startsWith('Select Kiro login method');
    const choices = Array.from(text.matchAll(/^(\d+)\. (.+)$/gm), ([, value, label]) => ({
      value: value!, label: method && Object.hasOwn(kiroMethods, label!) ? kiroMethods[label!]! : label!,
    }));
    if (choices.length) return { ...question, label: method ? '选择 Kiro 接入方式' : '选择 Kiro 档案', choices };
  }
  question.label = questionLabel(text);
  return question;
}

/** OpenRouter 按 SDK 同一个回填通道接受回调码或密钥。 */
export function providerManualPrompt(id: string): NativeQuestion {
  return { message: id === 'openrouter' ? '粘贴完整回调地址、授权码或 OpenRouter API 密钥' : '粘贴授权码或完整回调地址', secret: true };
}

function authorizationMessage(text?: string): string {
  if (!text || text.startsWith('A browser window should open.')) return '打开链接，在浏览器中完成登录。';
  if (text.startsWith('Sign in with Google in your browser to use your Google AI Ultra plan')) {
    return '在浏览器中登录 Google 以使用 Google AI Ultra 套餐（受套餐限制）。请求适用 Gemini API 免费服务条款，Google 可以使用和审核你提交的内容。请勿发送机密代码。';
  }
  if (text.startsWith('Complete GitLab login in your browser. This uses')) {
    return '在浏览器中完成 GitLab 登录。若回调打开了 VS Code，请复制完整的 vscode:// 回调地址并粘贴到这里。';
  }
  if (text.startsWith('Complete GitLab login in browser.')) {
    return '在浏览器中完成 GitLab 登录。如果 GitLab 不接受回调地址，请注册自己的 OAuth 应用并设置 GITLAB_CLIENT_ID 和 GITLAB_REDIRECT_URI，或通过 GITLAB_TOKEN 使用个人令牌。';
  }
  if (text.startsWith('Complete Z.ai login')) return '在浏览器中完成 Z.AI 登录；成功后可自动回调，也可以粘贴最终地址或授权码。';
  if (text.startsWith('Complete login in your browser.') || text.startsWith('Sign in to your stencil.so')) {
    return '在浏览器中完成登录。若浏览器无法回到本机，请在提示时粘贴最终地址或授权码。';
  }
  if (text.startsWith('Sign in with Google, then paste')) return '使用 Google 登录后，粘贴授权码或回调地址。';
  if (text.startsWith('Sign in to Devin')) return '在浏览器中登录 Devin。';
  if (text.startsWith('Sign in with your Windsurf')) return '在浏览器中登录 Windsurf 企业账号。';
  if (text.startsWith('Sign in with your Mistral')) return '在浏览器中登录 Mistral，批准 Mistral Vibe 访问后返回此处。';
  if (text.startsWith('Sign in to Snowflake')) return '在浏览器中登录 Snowflake 并批准 OMP 访问。';
  if (text.startsWith('Create an AI Gateway token')) return '创建有 Run 权限的 AI Gateway 令牌并复制到这里。';
  if (text.startsWith('Create an API token with Workers AI')) return '创建有 Workers AI 读取和编辑权限的 API 令牌并复制到这里。';
  if (text.startsWith('Subscribe to Token Plan Individual')) return '订阅 Token Plan Individual，复制专用密钥；保留该页面，以便下一步配置可选的用量查询。';
  if (text.startsWith('Subscribe to the China (Beijing)')) return '订阅中国（北京）百炼 Token Plan 并复制专用密钥。';
  if (text.startsWith('Run LiteLLM proxy')) return '运行 LiteLLM 代理（默认 http://localhost:4000/v1，可通过 LITELLM_BASE_URL 修改），再复制主密钥或虚拟密钥。';
  if (text.startsWith('Run a Bifrost gateway')) return '运行 Bifrost 网关（默认 http://localhost:8080/v1，可通过 BIFROST_BASE_URL 修改），再复制虚拟密钥。';
  if (text.startsWith('Create or select a CoreWeave')) return '创建或选择 CoreWeave Serverless Inference 项目，在 Shell 启动文件设置 COREWEAVE_PROJECT=<team>/<project>，再从账号设置复制密钥。';
  if (text.startsWith('Copy your Kagi API key')) return '从 Kagi API 设置复制密钥。搜索 API 目前处于测试阶段；若无法使用，请联系 support@kagi.com。';
  if (text.startsWith('Create a Proxy Auth Token')) return '在 Modal 设置中创建代理验证令牌并粘贴完整的 wk-….ws-… 值。';
  if (text.startsWith('Create/copy a token with Make calls to Inference Providers')) return '创建或复制具有「调用推理供应商」权限的令牌。';
  if (text.startsWith('Optional: paste an Ollama')) return '若 Ollama 主机要求认证，请粘贴密钥或令牌；本地免密可留空。';
  if (text.startsWith('Paste your llama.cpp')) return '若服务器要求认证，请粘贴 llama.cpp 密钥。可通过 LLAMA_CPP_BASE_URL 设置服务地址。';
  if (text.startsWith('Paste your vLLM')) return '若服务器要求认证，请粘贴 vLLM 密钥；本地免密可留空。';
  if (/^(?:Create|Copy|Log in|Sign in|Subscribe).*(?:API key|token-plan API key|secret key|workspace API key)/i.test(text)) {
    return '打开链接，在供应商页面创建或复制所需的密钥，再粘贴到这里。';
  }
  return text;
}

/** 授权链接只在本次登录通过私有通道传送。 */
export interface ProviderAuthorization {
  /** 原生授权地址。 */ url: string;
  /** 可选的本地短链接。 */ launchUrl?: string;
  /** 明确要求人工确认的设备码。 */ code?: string;
  /** 供渲染器显示链接操作。 */ link: true;
  /** 中文授权说明。 */ message: string;
}

/** 保留原生复制和打开地址的区别，仅把显式设备码单独显示。 */
export function providerAuthorization({ url, launchUrl, instructions }: NativeAuthorization): ProviderAuthorization {
  const device = /^(?:Enter code:\s*|Confirm code )([A-Za-z0-9-]{3,32})(?: in the browser(?: and sign in with (Google|GitHub))?)?$/
    .exec(instructions?.trim() ?? '');
  const message = device ? `打开链接，在浏览器中输入或确认设备码。${device[2] ? `请使用 ${device[2]} 登录。` : ''}`
    : authorizationMessage(instructions);
  return { url, launchUrl, code: device?.[1], link: true, message };
}

/** 进度只展示安全文案，不透传 SDK 的动态诊断内容。 */
export function providerProgress(message: string): string {
  if (message.startsWith('Skipping ')) return '无法完成可选校验，将继续使用所填密钥。';
  if (message.startsWith('Validating') && message.includes('API key')) return '正在验证 API 密钥…';
  if (message.includes('Waiting for you to paste')) return '等待粘贴浏览器返回的地址或授权码…';
  if (message.includes('Waiting for')) return '正在等待授权完成…';
  if (message.includes('device authorization')) return '正在请求设备授权…';
  if (message.includes('Sending login code')) return '正在发送邮件登录验证码…';
  if (message.includes('Verifying')) return '正在验证登录验证码…';
  if (message.includes('Checking for Perplexity')) return '正在检查本机 Perplexity 应用…';
  if (message.includes('Preparing the Antigravity')) return '正在准备 Antigravity CLI…';
  if (message.includes('Enabling models')) return '正在启用模型…';
  return '正在处理供应商登录…';
}
