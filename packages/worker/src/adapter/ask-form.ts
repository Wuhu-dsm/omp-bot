import type { UiQuestion } from "@omp-bot/protocol";
import {
  cardQuestion, choiceValue, fieldError, fieldQuestions, isArrayChoice, textValue,
  type HtmlFormData, type HtmlFormValue,
} from "@oh-my-pi/pi-coding-agent/tools/html-form/data";
import { parseHtmlForm, spansText, type FormField } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";

interface Control {
  /** 提交到 SDK 的字段名称。 */
  name: string;
  /** 映射给桌面的一道题。 */
  question: UiQuestion;
  /** 由桌面文案还原 SDK 字段值。 */
  decode: (values: string[]) => HtmlFormValue | undefined;
  /** SDK 字段约束。 */
  field?: FormField;
}

function toControl(field: FormField, title: string, sanitize: (text: string) => string): Control {
  if (field.kind === "text") {
    return {
      name: field.name, field, question: { title, options: [], custom: true },
      decode: ([value]) => value === undefined ? undefined : textValue(field, value),
    };
  }
  const choices = field.options.flatMap((option, index) => option.disabled ? [] : [{ option, index }]);
  // 表单值不必等于可见标签；标签重复时使答案可逆，不暴露隐藏值。
  const labels = choices.map(({ option }, i) => sanitize(spansText(option.label)) || `选项 ${i + 1}`);
  const seen = new Set<string>();
  const unique = labels.map(label => {
    let display = label;
    for (let nth = 2; seen.has(display); nth++) display = `${label}（${nth}）`;
    seen.add(display);
    return display;
  });
  const recommended = choices.findIndex(({ option }) => option.checked);
  const question: UiQuestion = {
    title, options: unique, multi: isArrayChoice(field), custom: field.other,
    recommended: recommended >= 0 ? recommended : undefined,
  };
  return {
    name: field.name, field, question,
    decode: values => {
      const selected = new Set<number>();
      let other: string | undefined;
      for (const value of values) {
        const index = unique.indexOf(value);
        if (index >= 0) selected.add(choices[index]!.index);
        else if (other === undefined) other = value;
      }
      return values.length ? choiceValue(field, selected, other) : undefined;
    },
  };
}

/** 解析 SDK 的 HTML 表单；仅向桌面发送文本题目，不传递 HTML、隐藏值或媒体。 */
export function projectAskForm(html: string, sanitize: (text: string) => string) {
  const form = parseHtmlForm(html);
  // 结构化问卷会回显答案，不能用来索取密码。
  if (form.fields.some(field => field.kind === "text" && field.type === "password")) return undefined;
  const titles = fieldQuestions(form);
  const controls = form.fields.filter(field => field.name).map(field =>
    toControl(field, sanitize(titles.get(field) ?? field.name), sanitize));
  for (const card of form.cards) {
    if (!card.name) continue;
    const yes = sanitize(card.yes);
    const no = sanitize(card.no);
    controls.push({
      name: card.name, question: { title: sanitize(cardQuestion(card)), options: [yes, no === yes ? `${no}（否）` : no] },
      decode: ([value]) => value === undefined ? undefined : value === yes,
    });
  }
  return {
    questions: controls.map(control => control.question),
    decode(value: unknown): HtmlFormData | undefined {
      const answers = value && typeof value === "object" && "answers" in value ? value.answers : undefined;
      if (!Array.isArray(answers) || answers.length !== controls.length) return undefined;
      const data: HtmlFormData = Object.assign(Object.create(null), Object.fromEntries(form.hidden));
      for (const [index, control] of controls.entries()) {
        const row: unknown = answers[index];
        if (!Array.isArray(row) || row.some(answer => typeof answer !== "string") ||
          (!control.question.multi && row.length > 1)) return undefined;
        if (!control.question.custom && row.some(answer => !control.question.options.includes(answer))) return undefined;
        const answer = control.decode(row);
        // 不替用户提交默认答案；非空回答仍按 SDK 控件约束验证。
        if (row.length && control.field && fieldError(control.field, answer)) return undefined;
        if (answer !== undefined) data[control.name] = answer;
      }
      return data;
    },
  };
}
