import type { ProviderApi, ProviderQuestion, ProviderScope, ProviderStep } from '@omp-bot/protocol';
import { Copy, ExternalLink } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { secretInput } from '../dock/secret-input';
import {
  PROVIDER_ACTIONS,
  PROVIDER_BUTTON,
  PROVIDER_CHOICE,
  PROVIDER_CHOICE_INPUT,
  PROVIDER_CODE,
  PROVIDER_FIELD,
  PROVIDER_FIELD_INPUT,
  PROVIDER_LOGIN,
  PROVIDER_MESSAGE,
  PROVIDER_NOTE,
  PROVIDER_QUESTION,
  PROVIDER_QUESTION_FIELDSET,
  PROVIDER_QUESTION_LEGEND,
} from './provider-settings.styles';

export const providerLoginResults = {
  saved: { text: '账号已保存。' },
  unsaved: { text: '登录结束，没有保存凭据。' },
  accessOff: { text: '此账号尚未开通供应商权限。请开通后重试。', error: true },
  refreshFailed: { text: '账号已保存，但模型目录刷新失败。可以直接刷新，无需重新登录。', error: true },
  failed: { text: '登录失败。请检查接入条件后重试。', error: true },
  cancelled: { text: '已取消登录。' },
};

export interface ProviderLoginSession {
  /** 当前步骤，启动和取消时清空。 */ step?: ProviderStep;
  /** 当前正在和原生流程交互。 */ running: boolean;
  /** 等待主进程回收取消的流程。 */ cancelling: boolean;
  /** 启动流程，终态交给当前页面处理。 */ start(id: string, complete: (result: ProviderStep) => void): Promise<void>;
  /** 放弃此流程，回收后按实际存储状态重读。 */ cancel(settled: () => void): Promise<void>;
}

/** 一次只消费一个原生登录流程，返回后丢弃所有迟到状态。 */
export function useProviderLogin(api: ProviderApi, scope: ProviderScope): ProviderLoginSession {
  const [step, setStep] = useState<ProviderStep>();
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const operation = useRef<string>(undefined);
  const active = useRef(false);
  const cancellingRef = useRef(false);

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      const id = operation.current;
      operation.current = undefined;
      if (id) void api.cancel(id).catch(() => {});
    };
  }, [api]);

  async function start(id: string, complete: (result: ProviderStep) => void) {
    if (operation.current || cancellingRef.current) return;
    const token = crypto.randomUUID();
    operation.current = token;
    setRunning(true);
    setStep(undefined);
    try {
      let snapshot = await api.login(scope, id, token);
      while (operation.current === token) {
        if (snapshot.result) {
          operation.current = undefined;
          setRunning(false);
          setStep(snapshot);
          complete(snapshot);
          return;
        }
        setStep(snapshot);
        snapshot = await api.next(token);
      }
    } catch {
      if (operation.current !== token) return;
      await api.cancel(token).catch(() => {});
      if (operation.current !== token) return;
      operation.current = undefined;
      setRunning(false);
      const result: ProviderStep = { operation: token, result: 'failed', message: providerLoginResults.failed.text };
      setStep(result);
      complete(result);
    }
  }

  const cancel = useCallback(async (settled: () => void) => {
    const token = operation.current;
    operation.current = undefined;
    setStep(undefined);
    setRunning(false);
    if (!token) return;
    cancellingRef.current = true;
    setCancelling(true);
    try {
      await api.cancel(token);
    } catch {
      // 可能已在主进程结束；返回后仍重读实际存储状态。
    } finally {
      cancellingRef.current = false;
      if (active.current) {
        setCancelling(false);
        settled();
      }
    }
  }, [api]);

  return { step, start, cancel, running, cancelling };
}

function Question({ api, operation, question }: {
  api: ProviderApi;
  operation: string;
  question: ProviderQuestion;
}) {
  const [answering, setAnswering] = useState(false);
  const [error, setError] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const choices = question.choices;
  const field = 'provider-answer';

  useLayoutEffect(() => {
    const input = form.current?.querySelector<HTMLInputElement>('input');
    input?.focus();
    return () => { if (input?.type === 'password') input.value = ''; };
  }, []);

  function answer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const input = event.currentTarget.elements.namedItem(field);
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const skip = question.optional && submitter?.hasAttribute('data-provider-skip');
    const value = !skip && (input instanceof HTMLInputElement || input instanceof RadioNodeList) ? input.value : '';
    if (input instanceof HTMLInputElement && input.type === 'password') input.value = '';
    event.currentTarget.reset();
    submitting.current = true;
    setAnswering(true);
    setError(false);
    void api.answer(operation, question.id, value).catch(() => {
      submitting.current = false;
      setAnswering(false);
      setError(true);
    });
  }

  return <form className={PROVIDER_QUESTION} ref={form} autoComplete="off" onSubmit={answer}>
    {choices?.length ? <fieldset className={PROVIDER_QUESTION_FIELDSET} disabled={answering}>
      <legend className={PROVIDER_QUESTION_LEGEND}>{question.label}{question.optional && '（可跳过）'}</legend>
      {choices.map(({ label, value }) => <label key={value} className={PROVIDER_CHOICE}>
        <input className={PROVIDER_CHOICE_INPUT} name={field} type="radio" value={value} required={!question.optional} />{label}
      </label>)}
    </fieldset> : <label className={PROVIDER_FIELD}>
      <span>{question.label}{question.optional && '（可留空）'}</span>
      <input className={PROVIDER_FIELD_INPUT} {...secretInput} name={field} required={!question.optional} disabled={answering} data-provider-answer />
    </label>}
    {error && <p role="alert" className={PROVIDER_NOTE}>未能提交答复，请再试一次。</p>}
    <div className={PROVIDER_ACTIONS}>
      <button type="submit" className={PROVIDER_BUTTON} data-primary="true" data-provider-submit disabled={answering}>
        {answering ? '等待下一步…' : '继续'}
      </button>
      {question.optional && <button type="submit" className={PROVIDER_BUTTON} data-provider-skip disabled={answering}>跳过</button>}
    </div>
  </form>;
}

/** 只呈现 SDK 发出的步骤；链接由主进程处理，秘密不进入组件状态。 */
export function ProviderLoginFlow({ api, step, retry }: {
  /** 受限认证接口。 */ api: ProviderApi;
  /** 当前 SDK 消息。 */ step?: ProviderStep;
  /** 使用相同原生方式重试。 */ retry?: () => void;
}) {
  const [feedback, setFeedback] = useState('');
  const [linking, setLinking] = useState(false);
  const result = step?.result;
  const message = result ? step.message || providerLoginResults[result].text : step?.message || '正在准备接入流程…';

  async function link(action: 'open' | 'copy') {
    if (!step?.link || linking) return;
    setLinking(true);
    setFeedback('');
    try {
      await api.link(step.operation, action);
      if (action === 'copy') setFeedback('已复制链接。');
    } catch {
      setFeedback(action === 'copy' ? '未能复制链接。' : '未能打开浏览器，可复制链接后打开。');
    } finally {
      setLinking(false);
    }
  }

  return <section className={PROVIDER_LOGIN} data-provider-step={result ?? (step?.question ? 'question' : 'waiting')}>
    <p className={PROVIDER_MESSAGE} role="status">{message}</p>
    {step?.code && <div className={PROVIDER_CODE}><span>设备授权码</span><code>{step.code}</code></div>}
    {step?.link && <div className={PROVIDER_ACTIONS}>
      <button type="button" className={PROVIDER_BUTTON} data-provider-link="open" disabled={linking}
        onClick={() => void link('open')}><ExternalLink size={15} />打开链接</button>
      <button type="button" className={PROVIDER_BUTTON} data-provider-link="copy" disabled={linking}
        onClick={() => void link('copy')}><Copy size={15} />复制链接</button>
    </div>}
    {step?.link && feedback && <p className={PROVIDER_NOTE} role="status">{feedback}</p>}
    {step?.question && <Question key={step.question.id} api={api} operation={step.operation} question={step.question} />}
    {result && <button type="button" className={PROVIDER_BUTTON} disabled={!retry} onClick={retry}>重新接入</button>}
  </section>;
}
