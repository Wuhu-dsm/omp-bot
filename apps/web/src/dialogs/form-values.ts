import type { JsonRecord, JsonValue } from "@omp-bot/contracts";
import type { ChoiceField, SafeField, SafeForm, TextField } from "./form-schema.js";

interface ChoiceDraft {
  /** 按原选项序号存储勾选状态，值相同的选项仍然互相独立。 */
  readonly selected: readonly number[];
  /** 响应「其他」时用户填入的内容。 */
  readonly other: string;
}

/** 卡内当前值，不跨会话或请求缓存。 */
export type FormDraft = ReadonlyMap<number, string | boolean | ChoiceDraft>;

/** 保留已核对的普通表单默认值。 */
export function initialFormDraft(form: SafeForm): FormDraft {
  const draft = new Map<number, string | ChoiceDraft>();
  for (const [index, block] of form.blocks.entries()) {
    if (block.kind === "text") draft.set(index, block.value);
    if (block.kind === "choice") {
      const selected = block.options.flatMap((option, i) =>
        option.checked && !option.disabled ? [i] : [],
      );
      draft.set(index, { selected, other: "" });
    }
  }
  return draft;
}

/** 与上游一致：约定的自填答案仅出现在两项以上的单选或勾选组中。 */
export function offersOther(field: ChoiceField): boolean {
  return (
    !field.select &&
    field.options.length > 1 &&
    !field.options.some((option) => /^\s*(?:other\b|其他)/i.test(option.label))
  );
}

/** 把安全控件恢复成 SDK 的原语值；按字段名收集，不信任原型属性。 */
export function formData(form: SafeForm, draft: FormDraft): JsonRecord {
  const values: Record<string, JsonValue> = Object.create(null);
  for (const [name, value] of form.hidden) values[name] = value;
  for (const [index, block] of form.blocks.entries()) {
    if (!("name" in block) || !block.name) continue;
    const value = fieldValue(block, draft.get(index));
    if (value !== undefined) values[block.name] = value;
  }
  return values;
}

/** 手动提交校验安全约束；超时提交则保留当前值，即使尚未补齐必填项。 */
export function firstFormError(form: SafeForm, draft: FormDraft): string | undefined {
  for (const [index, block] of form.blocks.entries()) {
    if (!("name" in block)) continue;
    const value = fieldValue(block, draft.get(index));
    if (
      value === undefined ||
      (typeof value === "string" && !value.trim()) ||
      (Array.isArray(value) && !value.length)
    ) {
      if (block.required) return `请填写「${block.label}」`;
    } else if (block.kind === "text" && !validText(block, value)) {
      return `请核对「${block.label}」的格式、长度或数值范围`;
    }
  }
}

function fieldValue(
  field: SafeField,
  value: string | boolean | ChoiceDraft | undefined,
): string | boolean | number | string[] | undefined {
  switch (field.kind) {
    case "verdict":
      return typeof value === "boolean" ? value : undefined;
    case "text": {
      const text = typeof value === "string" ? value : "";
      if (field.type !== "number" || !text.trim()) return text;
      const numeric = Number(text);
      return Number.isFinite(numeric) ? numeric : text;
    }
    case "choice": {
      const selected = typeof value === "object" ? value.selected : [];
      const other = typeof value === "object" && offersOther(field) ? value.other.trim() : "";
      const options = field.options.flatMap((option, i) =>
        !option.disabled && selected.includes(i) ? [option.value] : [],
      );
      if (field.multi && field.options.length > 1) return other ? [...options, other] : options;
      return other || options[0];
    }
  }
}

function validText(field: TextField, value: string | boolean | number | string[]): boolean {
  if (field.type === "number") {
    return (
      typeof value === "number" &&
      (field.min === undefined || field.min <= value) &&
      (field.max === undefined || field.max >= value)
    );
  }
  if (
    typeof value !== "string" ||
    (field.minLength !== undefined && field.minLength > value.length) ||
    (field.maxLength !== undefined && field.maxLength < value.length)
  )
    return false;
  if (field.type === "email") return /^[^\s@]+@[^\s@]+$/.test(value);
  if (field.type === "url") return URL.canParse(value);
  return true;
}
