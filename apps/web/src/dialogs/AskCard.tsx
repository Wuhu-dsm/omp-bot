import type { ExtensionUIRequest } from "@omp-bot/contracts";
import { useState } from "react";
import { answerQuestions, type QuestionDraft } from "./ask-answers.js";
import type { CardSubmit } from "./card-types.js";
import { useDialogTimeout } from "./use-dialog-timeout.js";

interface AskCardProps {
  /** 已经核验的原问答。 */
  readonly request: Extract<ExtensionUIRequest, { primitive: "askDialog" }>;
  /** 是否允许发送答复。 */
  readonly enabled: boolean;
  /** 是否以已核验的外置原文作为答复回显的依据。 */
  readonly external: boolean;
  /** 答复汇入当前锁定卡。 */
  readonly submit: CardSubmit;
}

/** 多道问题支持选择、自填与转回对话；只有超时才自动采用推荐。 */
export function AskCard({ request, enabled, external, submit }: AskCardProps) {
  const [drafts, setDrafts] = useState<readonly QuestionDraft[]>(() =>
    request.questions.map(() => ({ selected: [], custom: "" })),
  );
  const send = (timedOut: boolean) => {
    void submit({
      kind: "submit",
      answers: answerQuestions(request.questions, drafts, timedOut, external),
      ...(timedOut ? { timedOut: true } : {}),
    });
  };
  useDialogTimeout(enabled, request.timeoutMs, 0, () => send(true));
  const complete =
    drafts.length > 0 && drafts.every((draft) => draft.selected.length || draft.custom.trim());

  return (
    <>
      <div className="locked-content">
        {request.questions.map((question, i) => {
          const draft = drafts[i];
          if (!draft) return null;
          const change = (next: QuestionDraft) =>
            setDrafts((previous) => previous.map((entry, index) => (index === i ? next : entry)));
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: 同一请求中的问题顺序固定，原始 ID 可能重复。
            <fieldset key={i} className="locked-question">
              <legend>
                {question.header && <small>{question.header}</small>}
                {question.question}
              </legend>
              {question.multi && <small className="locked-muted">可选多项</small>}
              <ol className="locked-options">
                {question.options.map((option, optionIndex) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 原选项顺序固定，标签并不保证唯一。
                  <li key={optionIndex}>
                    <button
                      type="button"
                      aria-pressed={draft.selected.includes(optionIndex)}
                      onClick={() => {
                        const selected = question.multi
                          ? draft.selected.includes(optionIndex)
                            ? draft.selected.filter((index) => index !== optionIndex)
                            : [...draft.selected, optionIndex]
                          : [optionIndex];
                        change({ selected, custom: question.multi ? draft.custom : "" });
                      }}
                    >
                      <span className="locked-option-index" aria-hidden="true">
                        {optionIndex + 1}
                      </span>
                      <span>
                        {option.label}
                        {optionIndex === question.recommended && (
                          <span className="locked-recommended">推荐</span>
                        )}
                        {option.description && <small>{option.description}</small>}
                        {option.preview && (
                          <code className="locked-option-preview">{option.preview}</code>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              <input
                autoComplete="off"
                type="text"
                aria-label={`第 ${i + 1} 题自填回答`}
                placeholder="自行填写回答…"
                value={draft.custom}
                onChange={(event) =>
                  change({
                    selected: question.multi || !event.currentTarget.value ? draft.selected : [],
                    custom: event.currentTarget.value,
                  })
                }
              />
            </fieldset>
          );
        })}
      </div>
      <div className="locked-footer">
        {request.timeoutMs !== undefined && (
          <small className="locked-muted">超时后采用推荐选项；未标推荐时采用首项。</small>
        )}
        <div className="locked-actions">
          <button type="button" onClick={() => void submit({ kind: "cancelled" })}>
            取消
          </button>
          <button type="button" onClick={() => void submit({ kind: "chat" })}>
            转到对话
          </button>
          <button
            type="button"
            className="locked-primary"
            disabled={!complete}
            onClick={() => send(false)}
          >
            提交回答
          </button>
        </div>
      </div>
    </>
  );
}
