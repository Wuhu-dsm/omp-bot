import type { ExtensionUIRequest } from "@omp-bot/contracts";
import { useId, useMemo, useState } from "react";
import type { CardSubmit } from "./card-types.js";
import { type ChoiceField, parseSafeForm, type SafeForm, type TextField } from "./form-schema.js";
import {
  type FormDraft,
  firstFormError,
  formData,
  initialFormDraft,
  offersOther,
} from "./form-values.js";
import { useDialogTimeout } from "./use-dialog-timeout.js";

type FormRequest = Extract<
  ExtensionUIRequest,
  { primitive: "formDialog" | "declinableFormDialog" }
>;
type DraftValue = FormDraft extends ReadonlyMap<number, infer V> ? V : never;

interface FormCardProps {
  /** 通过校验的表单请求。 */
  readonly request: FormRequest;
  /** 是否等待展示端答复。 */
  readonly enabled: boolean;
  /** 答复汇入当前锁定卡。 */
  readonly submit: CardSubmit;
}

/** 由 React 重建交互控件，绝不将原始表单接入活动 DOM。 */
export function FormCard({ request, enabled, submit }: FormCardProps) {
  const form = useMemo(() => parseSafeForm(request.html), [request.html]);
  if (!form) {
    const declinable = request.primitive === "declinableFormDialog";
    return (
      <div className="locked-footer">
        <p role="alert">普通表单不能采集密码，已拒绝整张表单。</p>
        <button
          type="button"
          onClick={() => void submit({ kind: declinable ? "declined" : "cancelled" })}
        >
          {declinable ? "拒绝表单" : "取消"}
        </button>
      </div>
    );
  }
  return <ActiveFormCard form={form} request={request} enabled={enabled} submit={submit} />;
}

interface ActiveFormCardProps extends FormCardProps {
  /** 已通过检查、可以创建草稿的普通表单。 */
  readonly form: SafeForm;
}

function ActiveFormCard({ form, request, enabled, submit }: ActiveFormCardProps) {
  const baseId = useId();
  const [draft, setDraft] = useState(() => initialFormDraft(form));
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const change = (index: number, value: DraftValue | undefined) => {
    setDraft((previous) => {
      const next = new Map(previous);
      if (value === undefined) next.delete(index);
      else next.set(index, value);
      return next;
    });
    setRevision((previous) => previous + 1);
    setError(undefined);
  };
  const send = (timedOut: boolean) => {
    const problem = timedOut ? undefined : firstFormError(form, draft);
    if (problem) {
      setError(problem);
      return;
    }
    void submit({
      kind: "submit",
      data: formData(form, draft),
      ...(timedOut ? { timedOut: true } : {}),
    });
  };
  useDialogTimeout(enabled, request.timeoutMs, revision, () => send(true));

  return (
    <>
      <div className="locked-content locked-form-content">
        {form.blocks.length === 0 && <p>此表单没有可填写的字段。</p>}
        {form.blocks.map((block, index) => {
          const id = `${baseId}-${index}`;
          const current = draft.get(index);
          if (block.kind === "heading") return <h3 key={id}>{block.text}</h3>;
          if (block.kind === "copy") return <p key={id}>{block.text}</p>;
          if (block.kind === "pre") return <pre key={id}>{block.text}</pre>;
          if (block.kind === "text") {
            return (
              <FormText
                key={id}
                field={block}
                value={typeof current === "string" ? current : ""}
                change={(value) => change(index, value)}
              />
            );
          }
          if (block.kind === "choice") {
            const value = typeof current === "object" ? current : { selected: [], other: "" };
            return (
              <FormChoice
                key={id}
                id={id}
                field={block}
                value={value}
                change={(next) => change(index, next)}
              />
            );
          }
          if (block.kind !== "verdict") return null;
          return (
            <fieldset key={id} className="locked-question">
              <legend>{block.label}</legend>
              {block.context && <p>{block.context}</p>}
              <div className="locked-actions">
                <button
                  type="button"
                  aria-pressed={current === true}
                  onClick={() => change(index, true)}
                >
                  {block.yes}
                </button>
                <button
                  type="button"
                  aria-pressed={current === false}
                  onClick={() => change(index, false)}
                >
                  {block.no}
                </button>
                <button
                  type="button"
                  aria-pressed={current === undefined}
                  onClick={() => change(index, undefined)}
                >
                  跳过此项
                </button>
              </div>
            </fieldset>
          );
        })}
      </div>
      {error && (
        <p className="locked-error" role="alert">
          {error}
        </p>
      )}
      <div className="locked-footer">
        {request.timeoutMs !== undefined && (
          <small className="locked-muted">超时后提交当前答案；修改答案会重新计时。</small>
        )}
        <div className="locked-actions">
          <button type="button" onClick={() => void submit({ kind: "cancelled" })}>
            取消
          </button>
          {request.primitive === "declinableFormDialog" && (
            <button
              type="button"
              className="locked-danger"
              onClick={() => void submit({ kind: "declined" })}
            >
              拒绝提交
            </button>
          )}
          <button type="button" className="locked-primary" onClick={() => send(false)}>
            提交表单
          </button>
        </div>
      </div>
    </>
  );
}

interface FormTextProps {
  /** 从惰性原文摘取的文本控件。 */
  readonly field: TextField;
  /** 当前输入。 */
  readonly value: string;
  /** 记录编辑只为本次表单。 */
  readonly change: (value: string) => void;
}

function FormText({ field, value, change }: FormTextProps) {
  const id = useId();
  const text = {
    id,
    value,
    placeholder: field.placeholder,
    maxLength: field.maxLength,
    "aria-required": field.required,
  };
  return (
    <label htmlFor={id} className="locked-field">
      <span>
        {field.label}
        {field.required && <small>（必填）</small>}
      </span>
      {field.type === "textarea" ? (
        <textarea
          {...text}
          rows={field.rows}
          onChange={(event) => change(event.currentTarget.value)}
        />
      ) : (
        <input
          {...text}
          type={field.type}
          min={field.min}
          max={field.max}
          autoComplete="off"
          onChange={(event) => change(event.currentTarget.value)}
        />
      )}
    </label>
  );
}

interface FormChoiceProps {
  /** 用于原生单选键盘行为的本地标识，不使用 HTML 的原标识。 */
  readonly id: string;
  /** 从原文摘取的安全选项。 */
  readonly field: ChoiceField;
  /** 当前选择。 */
  readonly value: Extract<DraftValue, object>;
  /** 更新本卡实例的勾选或自填文字。 */
  readonly change: (value: Extract<DraftValue, object>) => void;
}

function FormChoice({ id, field, value, change }: FormChoiceProps) {
  const label = `${field.label}${field.required ? "（必填）" : ""}`;
  return field.select ? (
    <label className="locked-field">
      <span>{label}</span>
      <select
        aria-required={field.required}
        multiple={field.multi}
        value={field.multi ? value.selected.map(String) : String(value.selected[0] ?? "")}
        onChange={(event) =>
          change({
            selected: Array.from(event.currentTarget.selectedOptions, (option) => option.value)
              .filter(Boolean)
              .map(Number),
            other: "",
          })
        }
      >
        {!field.multi && <option value="">请选择</option>}
        {field.options.map((option, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 同一请求中的顺序固定，选项值可重复。
          <option key={index} value={index} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  ) : (
    <fieldset className="locked-question">
      <legend>{label}</legend>
      <ul className="locked-form-choices">
        {field.options.map((option, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 同一请求中的顺序固定，选项值可重复。
          <li key={i}>
            <label>
              <input
                name={id}
                type={field.multi ? "checkbox" : "radio"}
                disabled={option.disabled}
                checked={value.selected.includes(i)}
                onChange={(event) =>
                  change(
                    field.multi
                      ? {
                          ...value,
                          selected: event.currentTarget.checked
                            ? [...value.selected, i]
                            : value.selected.filter((index) => index !== i),
                        }
                      : { selected: [i], other: "" },
                  )
                }
              />
              {option.label}
            </label>
          </li>
        ))}
      </ul>
      {offersOther(field) && (
        <input
          type="text"
          aria-label={`${field.label}的其他答案`}
          placeholder="自行填写其他答案…"
          value={value.other}
          autoComplete="off"
          onChange={(event) =>
            change({
              selected: field.multi || !event.currentTarget.value ? value.selected : [],
              other: event.currentTarget.value,
            })
          }
        />
      )}
    </fieldset>
  );
}
