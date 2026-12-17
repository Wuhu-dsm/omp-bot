import { PASTE_CODE_LOGIN_PROVIDERS, type OAuthLoginController, type OAuthSignOutResult } from '@oh-my-pi/pi-ai';
import { ApiKeyRequiredError, LoginCancelledError } from '@oh-my-pi/pi-ai/error';
import { getOAuthCredentialProvider } from '@oh-my-pi/pi-ai/oauth';
import type { ModelRegistry } from '@oh-my-pi/pi-coding-agent';
import type { PrivateProviderStep, ProviderLogout, ProviderQuestion } from '@omp-bot/protocol';
import { providerAuthorization, providerManualPrompt, providerProgress, providerQuestion,
  type ProviderAuthorization } from './provider-prompts.ts';
import { cleanupRemovedAccountPolicy } from './provider-priority.ts';

type NativeQuestion = Parameters<OAuthLoginController['onPrompt']>[0];
type LoginResult = NonNullable<PrivateProviderStep['result']>;
type LoginRegistry = Pick<ModelRegistry, 'authStorage' | 'refreshProvider' | 'getError' | 'getProviderDiscoveryState'>;

interface PendingQuestion {
  /** 当前唯一可答的问题。 */ question: ProviderQuestion;
  /** 只把原始答复交给 SDK。 */ resolve: (value: string) => void;
  /** 中止原生等待。 */ reject: (error: LoginCancelledError) => void;
  /** 释放中止监听。 */ detach: () => void;
}

/** 一次原生登录。短时保存私有授权链接和当前问题，答复值只交给 SDK。 */
export class ProviderLoginFlow {
  readonly #abort = new AbortController();
  readonly #queue: PrivateProviderStep[] = [];
  readonly #waiters: ((step: PrivateProviderStep) => void)[] = [];
  readonly #operation: string;
  readonly #target: string;
  readonly #native: Promise<void>;
  #index = 0;
  #message = '正在启动供应商登录…';
  #authorization?: ProviderAuthorization;
  #pending?: PendingQuestion;
  #terminal?: PrivateProviderStep;

  /** 用实际登录入口调用 SDK，存储和刷新使用原生凭据目标。 */
  constructor(registry: LoginRegistry, id: string, operation: string) {
    this.#operation = operation;
    this.#target = getOAuthCredentialProvider(id);
    this.#native = this.#run(registry, id);
    if (!this.#queue.length && !this.#terminal) this.#emit();
  }

  /** 依次读取登录变化；结束后不再等待或返回过期问题。 */
  next(): Promise<PrivateProviderStep> {
    const step = this.#queue.shift() ?? this.#terminal;
    if (step) return Promise.resolve(step);
    const { promise, resolve } = Promise.withResolvers<PrivateProviderStep>();
    this.#waiters.push(resolve);
    return promise;
  }

  /** 只应答当前问题；值的解释、格式和校验由原生流程处理。 */
  answer(question: string, value: string): void {
    if (this.#pending?.question.id !== question) throw new Error('登录问题已失效。');
    const pending = this.#takeQuestion()!;
    this.#emit();
    pending.resolve(value);
  }

  /** 立即撤下授权步骤，并等待 SDK 释放原生回调资源；宿主保留进程回收时限。 */
  cancel(): Promise<void> {
    if (!this.#terminal) {
      this.#finish('cancelled', '已取消登录。');
      this.#abort.abort();
    }
    return this.#native;
  }

  async #run(registry: LoginRegistry, id: string): Promise<void> {
    try {
      const identity = await registry.authStorage.oauth.login(id, {
        signal: this.#abort.signal,
        onAuth: info => {
          if (this.#terminal) return;
          this.#authorization = providerAuthorization(info);
          this.#message = '';
          this.#emit();
        },
        onPrompt: question => this.#ask(question),
        onProgress: message => {
          const text = providerProgress(message);
          if (text === this.#message || this.#terminal) return;
          this.#message = text;
          this.#emit();
        },
        onManualCodeInput: PASTE_CODE_LOGIN_PROVIDERS.has(id)
          ? signal => this.#ask(providerManualPrompt(id), signal) : undefined,
      });
      if (this.#terminal) return;
      this.#takeQuestion()?.reject(new LoginCancelledError());
      this.#authorization = undefined;
      this.#message = identity ? '凭据已保存，正在刷新模型目录…' : '未保存凭据，正在刷新模型目录…';
      this.#emit();
      let refreshFailed: boolean;
      try {
        await registry.refreshProvider(this.#target, 'online');
        refreshFailed = registry.getError() !== undefined || registry.getProviderDiscoveryState(this.#target)?.error !== undefined;
      } catch {
        // 此处凭据已由 SDK 提交，发现失败不能报告成登录失败。
        refreshFailed = true;
      }
      if (!identity) this.#finish('unsaved', '未保存凭据。');
      else if (identity.accessOff) this.#finish('accessOff', '已保存凭据，但账号未开通该供应商的访问权限。');
      else if (refreshFailed) this.#finish('refreshFailed', '已保存凭据，但模型目录刷新失败，可重试刷新。');
      else this.#finish('saved', '登录成功，凭据已保存。');
    } catch (error) {
      if (error instanceof LoginCancelledError) this.#finish('cancelled', '已取消登录。');
      else this.#finish('failed', error instanceof ApiKeyRequiredError ? '供应商要求输入 API 密钥。' : '供应商登录失败，请重试。');
    }
  }

  #takeQuestion(): PendingQuestion | undefined {
    const pending = this.#pending;
    this.#pending = undefined;
    pending?.detach();
    return pending;
  }

  #ask(prompt: NativeQuestion, signal?: AbortSignal): Promise<string> {
    if (this.#terminal || signal?.aborted) return Promise.reject(new LoginCancelledError());
    if (this.#pending) return Promise.reject(new Error('供应商同时请求多个登录答复。'));
    const question = providerQuestion(`${this.#operation}:${++this.#index}`, prompt);
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const abort = () => {
      this.#takeQuestion()?.reject(new LoginCancelledError());
      if (!this.#terminal) this.#emit();
    };
    this.#pending = { question, resolve, reject, detach: () => signal?.removeEventListener('abort', abort) };
    signal?.addEventListener('abort', abort, { once: true });
    this.#emit();
    return promise;
  }

  #emit(): void {
    const { message: instructions, ...auth } = this.#authorization ?? {};
    const message = instructions ? (this.#message ? `${instructions}\n${this.#message}` : instructions) : this.#message;
    this.#publish({ ...auth, message, operation: this.#operation, question: this.#pending?.question });
  }

  #publish(step: PrivateProviderStep): void {
    const resolve = this.#waiters.shift();
    if (resolve) resolve(step);
    else this.#queue.push(step);
  }

  #finish(result: LoginResult, message: string): void {
    if (this.#terminal) return;
    const step = { operation: this.#operation, target: this.#target, result, message };
    this.#terminal = step;
    this.#authorization = undefined;
    this.#takeQuestion()?.reject(new LoginCancelledError());
    this.#queue.length = 0;
    this.#publish(step);
    for (const resolve of this.#waiters.splice(0)) resolve(step);
  }
}

/** 复核并移除一个原生凭据；远端失败与本地移除分别报告。 */
export async function logoutProvider(
  registry: LoginRegistry,
  id: string,
  credentialId: number,
  remote: boolean,
  agentDir?: string,
  cwd?: string,
): Promise<ProviderLogout> {
  const provider = getOAuthCredentialProvider(id);
  const { authStorage } = registry;
  await authStorage.credentials.reload();
  const targetRow = authStorage.credentials.list(provider).find(entry => entry.id === credentialId);
  if (!targetRow) return { removed: false, remoteFailed: false, remaining: authStorage.keys.describe(provider) !== undefined };
  const result: OAuthSignOutResult = remote ? await authStorage.oauth.signOut(provider, credentialId) :
    { removed: await authStorage.credentials.removeById(provider, credentialId) };
  if (result.removed) {
    if (agentDir && cwd && targetRow.credential.type === 'oauth') {
      try { await cleanupRemovedAccountPolicy(agentDir, cwd, provider, targetRow.credential); }
      catch { /* 清理策略失败不撤销已提交的凭据移除。 */ }
    }
    try { await registry.refreshProvider(provider, 'online'); }
    catch { /* 模型发现失败不撤销已提交的凭据移除。 */ }
  }
  return { removed: result.removed, remoteFailed: result.signOutError !== undefined,
    remaining: authStorage.keys.describe(provider) !== undefined };
}
