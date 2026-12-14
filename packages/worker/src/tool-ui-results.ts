/** 验证渲染端的答案并转换为受管 SDK 的结果，不允许用响应重写原问题。 */
import type {
  ExtensionAskDialogResult,
  ExtensionFormDialogResult,
  HtmlFormData,
} from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type {
  AskDialogAnswerItem,
  AskDialogQuestion,
  ExtensionUIRequest,
  ExtensionUIResponse,
} from "@omp-bot/contracts";

type Ask = Extract<ExtensionUIResponse, { primitive: "askDialog" }>["result"];
type Form = Extract<ExtensionUIResponse, { primitive: "formDialog" }>["result"];
type FormSubmit = Extract<Form, { kind: "submit" }>;

/** 问答使用上游结果键，保留「转到对话」和每题超时标记。 */
export function askResult(
  questions: readonly AskDialogQuestion[],
  result: Ask,
): ExtensionAskDialogResult | undefined {
  if (result.kind === "cancelled") return;
  if (result.kind === "chat") return { kind: "chat" };
  return {
    kind: "submit",
    results: result.answers.map(
      ({ id, multi, selectedOptions, customInput, note, noteOption, timedOut }, index) => ({
        id,
        question: questions[index]?.question ?? "",
        options: questions[index]?.options.map((option) => option.label) ?? [],
        multi,
        selectedOptions: [...selectedOptions],
        ...(customInput === undefined ? {} : { customInput }),
        ...(note === undefined ? {} : { note }),
        ...(noteOption === undefined ? {} : { noteOption }),
        ...(timedOut === undefined ? {} : { timedOut }),
      }),
    ),
  };
}

/** 按上游字段类型还原表单结果；此处仅接收已核对的数据。 */
export function formResult(result: FormSubmit): ExtensionFormDialogResult {
  return {
    data: result.data as HtmlFormData,
    ...(result.timedOut === undefined ? {} : { timedOut: result.timedOut }),
    ...(result.notes && {
      notes: result.notes.map(({ name, question, option, value, text }) => ({
        name,
        question,
        option,
        text,
        ...(value === undefined ? {} : { value }),
      })),
    }),
  };
}

/** 附加原语约束：答案必须来自原选项，超时答案不能由渲染端自定。 */
export function matchesToolAnswer(
  request: ExtensionUIRequest,
  response: ExtensionUIResponse,
  external: boolean,
): boolean {
  if (response.result.kind !== "submit") return true;
  switch (response.primitive) {
    case "approve":
      return (
        response.result.answer === "deny" ||
        (response.result.answer === "once" &&
          request.primitive === "approve" &&
          Boolean(request.prompt.full.trim()))
      );
    case "select": {
      const value = response.result.value;
      return (
        request.primitive === "select" &&
        request.options.some(
          (option) => (typeof option === "string" ? option : option.label) === value,
        )
      );
    }
    case "askDialog":
      return request.primitive === "askDialog" && matchesAsk(request, response.result, external);
    case "formDialog":
    case "declinableFormDialog":
      return (
        (!response.result.timedOut || request.timeoutMs !== undefined) &&
        isFormResult(response.result)
      );
    default:
      return true;
  }
}

function matchesAsk(
  request: Extract<ExtensionUIRequest, { primitive: "askDialog" }>,
  result: Extract<Ask, { kind: "submit" }>,
  external: boolean,
): boolean {
  const timedOut = result.timedOut === true;
  return (
    (!timedOut || request.timeoutMs !== undefined) &&
    result.answers.length === request.questions.length &&
    result.answers.every((answer, index) => {
      const question = request.questions[index];
      return question !== undefined && matchesAskItem(question, answer, timedOut, external);
    })
  );
}

function matchesAskItem(
  question: AskDialogQuestion,
  answer: AskDialogAnswerItem,
  timedOut: boolean,
  external: boolean,
): boolean {
  // 外置卡无需把超限原问题再塞回控制帧；实际选值仍与原选项逐项核对。
  const compact = external && answer.question === "" && answer.options.length === 0;
  const exact =
    answer.question === question.question &&
    answer.options.length === question.options.length &&
    answer.options.every((label, index) => question.options[index]?.label === label);
  if (
    answer.id !== question.id ||
    (!compact && !exact) ||
    answer.multi !== (question.multi === true) ||
    answer.customInputImages !== undefined ||
    answer.noteImages !== undefined ||
    (answer.timedOut === true) !== timedOut
  )
    return false;
  const selected = answer.selectedOptions;
  if (timedOut) {
    const fallback = question.options[question.recommended ?? 0]?.label;
    return (
      answer.customInput === undefined &&
      answer.note === undefined &&
      answer.noteOption === undefined &&
      (fallback === undefined
        ? selected.length === 0
        : selected.length === 1 && selected[0] === fallback)
    );
  }
  if (!question.multi && selected.length + Number(Boolean(answer.customInput?.trim())) !== 1)
    return false;
  if (question.multi && !selected.length && !answer.customInput?.trim()) return false;
  if (answer.noteOption !== undefined && (!answer.note || !selected.includes(answer.noteOption)))
    return false;
  // 标签可以重复，按原选项出现次数消费，不能伪造额外的勾选。
  const remaining = new Map<string, number>();
  for (const { label } of question.options) remaining.set(label, (remaining.get(label) ?? 0) + 1);
  return selected.every((label) => {
    const count = remaining.get(label) ?? 0;
    remaining.set(label, count - 1);
    return count > 0;
  });
}

function isFormResult(result: FormSubmit): boolean {
  // 尚未提供对话附件上传；渲染端不可引用其他工件来伪造内联图片。
  return (
    result.images === undefined &&
    !result.notes?.some((note) => note.images !== undefined) &&
    Object.values(result.data).every(
      (value) =>
        typeof value === "string" ||
        typeof value === "boolean" ||
        typeof value === "number" ||
        (Array.isArray(value) && value.every((item) => typeof item === "string")),
    )
  );
}
