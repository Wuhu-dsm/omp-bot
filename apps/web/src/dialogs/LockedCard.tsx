import {
  type ExtensionUIRequest,
  isRendererSafeUiResponse,
  type RendererSafeUiResponse,
  validateWireFrameBudget,
} from "@omp-bot/contracts";
import { useEffect, useId, useRef, useState } from "react";
import { AskCard } from "./AskCard.js";
import type { CardSubmit } from "./card-types.js";
import { FormCard } from "./FormCard.js";
import { loadPromptArtifact } from "./prompt-artifact.js";
import "./locked-card.css";

interface LockedCardProps {
  /** 当前会话中仍有效的请求；取消后由父层卸载。 */
  readonly request: ExtensionUIRequest;
  /** 由工作台发送当前请求的安全答复。 */
  readonly respond: (response: RendererSafeUiResponse) => Promise<void>;
}

const titles: Record<ExtensionUIRequest["primitive"], string> = {
  approve: "工具执行审批",
  askDialog: "请回答问题",
  confirm: "确认操作",
  declinableFormDialog: "请填写表单",
  editor: "编辑文本",
  formDialog: "请填写表单",
  input: "请填写内容",
  select: "请选择一项",
};

/** 卡片在滚动区外由工作台定位，不弹出模态框、不自动聚焦。 */
export function LockedCard({ request, respond }: LockedCardProps) {
  const key = JSON.stringify([
    request.sessionId,
    request.leaseEpoch,
    request.workerInstanceId,
    request.requestId,
  ]);
  return <ActiveCard key={key} request={request} respond={respond} />;
}

function ActiveCard({ request, respond }: LockedCardProps) {
  const [external, setExternal] = useState<ExtensionUIRequest | "damaged">();
  const [phase, setPhase] = useState<"ready" | "sending" | "sent" | "failed">("ready");
  const [error, setError] = useState<string>();
  const replying = useRef(false);
  useEffect(() => {
    if (!request.promptRef) return;
    const controller = new AbortController();
    void loadPromptArtifact(
      request,
      (call) => window.ompDesktop.request(call),
      controller.signal,
    ).then(
      (value) => {
        if (!controller.signal.aborted) setExternal(value);
      },
      () => {
        if (!controller.signal.aborted) setExternal("damaged");
      },
    );
    return () => controller.abort();
  }, [request]);
  const verified = request.promptRef ? external : request;
  const busy = phase === "sending" || phase === "sent";
  const title = titles[request.primitive];

  const submit: CardSubmit = async (result) => {
    if (replying.current) return;
    const { sessionId, requestId, leaseEpoch, workerInstanceId, primitive } = request;
    const response = { sessionId, requestId, leaseEpoch, workerInstanceId, primitive, result };
    if (!isRendererSafeUiResponse(response)) return;
    if (!validateWireFrameBudget(response).ok) {
      setPhase("failed");
      setError("答复过长，无法提交。请缩短输入，或取消本次请求。");
      return;
    }
    replying.current = true;
    setError(undefined);
    setPhase("sending");
    try {
      await respond(response);
      setPhase("sent");
    } catch {
      replying.current = false;
      setPhase("failed");
      setError("未能提交答复。请确认本会话仍在等待后再试。");
    }
  };

  return (
    <section className="locked-card" aria-label={title} data-kind={request.primitive}>
      <header className="locked-header">
        <h2>
          <span className="locked-badge" aria-hidden="true">
            {request.primitive === "approve" ? "!" : "?"}
          </span>
          {title}
        </h2>
        <span role="status">
          {phase === "sent" ? "已发送答复" : phase === "sending" ? "正在发送答复" : "等待你的答复"}
        </span>
      </header>
      <fieldset className="locked-controls" disabled={busy}>
        {verified === "damaged" || verified === undefined ? (
          <UnavailableRequest
            approval={request.primitive === "approve"}
            damaged={verified === "damaged"}
            submit={submit}
          />
        ) : (
          <CardBody
            request={verified}
            enabled={phase === "ready"}
            external={request.promptRef !== undefined}
            submit={submit}
          />
        )}
      </fieldset>
      {error && (
        <p className="locked-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

interface UnavailableProps {
  /** 审批必须以拒绝解除，不能放行。 */
  readonly approval: boolean;
  /** 外置详情是否已确认不可用。 */
  readonly damaged: boolean;
  /** 等候用户关闭的回执。 */
  readonly submit: CardSubmit;
}

function UnavailableRequest({ approval, damaged, submit }: UnavailableProps) {
  return (
    <div className="locked-footer">
      <p role={damaged ? "alert" : "status"}>
        {damaged ? "无法核对完整请求。不能提交或放行。" : "正在核对请求详情…"}
      </p>
      <button
        type="button"
        className={approval ? "locked-danger" : undefined}
        onClick={() =>
          void submit(approval ? { kind: "submit", answer: "deny" } : { kind: "cancelled" })
        }
      >
        {approval ? "拒绝执行" : "取消"}
      </button>
    </div>
  );
}

interface CardBodyProps {
  /** 校验后的、可显示的原始内容。 */
  readonly request: ExtensionUIRequest;
  /** 是否应运行由界面持有的超时。 */
  readonly enabled: boolean;
  /** 原提示是否来自已核验的外置工件。 */
  readonly external: boolean;
  /** 把界面答复送回对应请求。 */
  readonly submit: CardSubmit;
}

function CardBody({ request, enabled, external, submit }: CardBodyProps) {
  if (request.primitive === "askDialog")
    return <AskCard request={request} enabled={enabled} external={external} submit={submit} />;
  if (request.primitive === "formDialog" || request.primitive === "declinableFormDialog") {
    return <FormCard request={request} enabled={enabled} submit={submit} />;
  }
  if (request.primitive === "input" || request.primitive === "editor") {
    return <TextCard request={request} submit={submit} />;
  }
  if (request.primitive === "approve") {
    const full = request.prompt.full;
    if (!full.trim()) return <UnavailableRequest approval damaged submit={submit} />;
    return (
      <>
        <div className="locked-content">
          {request.prompt.compact && request.prompt.compact !== full && (
            <p className="locked-prompt">{request.prompt.compact}</p>
          )}
          <h3>完整审批内容</h3>
          <pre className="locked-approval-detail">{full}</pre>
        </div>
        <div className="locked-footer">
          <small className="locked-muted">仅授权此操作，不会记住本次许可。</small>
          <div className="locked-actions">
            <button
              type="button"
              className="locked-danger"
              onClick={() => void submit({ kind: "submit", answer: "deny" })}
            >
              拒绝执行
            </button>
            <button
              type="button"
              className="locked-primary"
              onClick={() => void submit({ kind: "submit", answer: "once" })}
            >
              允许本次执行
            </button>
          </div>
        </div>
      </>
    );
  }
  if (request.primitive === "confirm") {
    return (
      <>
        <div className="locked-content">
          <h3>{request.title}</h3>
          <p className="locked-prompt">{request.message}</p>
        </div>
        <div className="locked-actions">
          <button type="button" onClick={() => void submit({ kind: "submit", confirmed: false })}>
            不继续
          </button>
          <button
            type="button"
            className="locked-primary"
            onClick={() => void submit({ kind: "submit", confirmed: true })}
          >
            确认继续
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      <div className="locked-content">
        <h3>{request.title}</h3>
        <ol className="locked-options">
          {request.options.map((option, index) => {
            const label = typeof option === "string" ? option : option.label;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: 同一请求选项顺序固定，显示标签可以重复。
              <li key={index}>
                <button type="button" onClick={() => void submit({ kind: "submit", value: label })}>
                  <span className="locked-option-index" aria-hidden="true">
                    {index + 1}
                  </span>
                  <span>
                    {label}
                    {typeof option !== "string" && option.description && (
                      <small>{option.description}</small>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      <div className="locked-actions">
        <button type="button" onClick={() => void submit({ kind: "cancelled" })}>
          取消
        </button>
      </div>
    </>
  );
}

interface TextCardProps {
  /** 原语提供的独立文本输入。 */
  readonly request: Extract<ExtensionUIRequest, { primitive: "input" | "editor" }>;
  /** 把答复送回当前请求，不写到主编辑框。 */
  readonly submit: CardSubmit;
}

function TextCard({ request, submit }: TextCardProps) {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const secret = request.primitive === "input" && request.secret;
  const send = () => {
    const control = area.current ?? input.current;
    if (!control) return;
    const value = control.value;
    if (secret) control.value = "";
    void submit({ kind: "submit", value });
  };
  return (
    <>
      <label htmlFor={id} className="locked-field">
        <span>{request.title}</span>
        {request.primitive === "editor" ? (
          <textarea
            id={id}
            ref={area}
            defaultValue={request.prefill}
            rows={request.promptStyle ? 5 : 3}
            spellCheck={!request.promptStyle}
          />
        ) : (
          <input
            id={id}
            ref={input}
            type={secret ? "password" : "text"}
            placeholder={secret ? "输入隐藏的内容…" : request.placeholder}
            autoComplete={secret ? "new-password" : "off"}
            spellCheck={!secret}
          />
        )}
      </label>
      <div className="locked-actions">
        <button type="button" onClick={() => void submit({ kind: "cancelled" })}>
          取消
        </button>
        <button type="button" className="locked-primary" onClick={send}>
          {request.primitive === "editor" ? "提交编辑" : "提交输入"}
        </button>
      </div>
    </>
  );
}
