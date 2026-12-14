/** 只取惰性 HTML 中的文案与白名单控件参数；任何原始节点都不会挂载。 */

interface BaseField {
  /** SDK 结果中的字段名。 */
  readonly name: string;
  /** 控件面向用户的文案。 */
  readonly label: string;
  /** 是否要求手动提供有效答案。 */
  required: boolean;
}

export interface TextField extends BaseField {
  /** 文本类控件。 */
  readonly kind: "text";
  /** 允许以 React 重建的输入类型。 */
  readonly type: "text" | "email" | "url" | "number" | "tel" | "date" | "textarea";
  /** 普通输入的安全初始值。 */
  readonly value: string;
  /** 文本框的提示。 */
  readonly placeholder: string;
  /** 多行文本的可见行数。 */
  readonly rows: number;
  /** 数值最小值。 */
  readonly min?: number;
  /** 数值最大值。 */
  readonly max?: number;
  /** 手动提交时要求的最少字符。 */
  readonly minLength?: number;
  /** 允许输入的最大字符数。 */
  readonly maxLength?: number;
}

export interface ChoiceOption {
  /** SDK 收到的普通值。 */
  readonly value: string;
  /** 用户可阅读的选项标签。 */
  readonly label: string;
  /** 是否禁用。 */
  readonly disabled: boolean;
  /** 是否预选。 */
  checked: boolean;
}

export interface ChoiceField extends BaseField {
  /** 由单选、多选或下拉菜单构成的控件。 */
  readonly kind: "choice";
  /** 是否允许同时勾选多项。 */
  readonly multi: boolean;
  /** 是否由原下拉菜单生成。 */
  readonly select: boolean;
  /** 按原文顺序排列的选项。 */
  readonly options: ChoiceOption[];
}

export interface VerdictField extends BaseField {
  /** 二选一判定卡，可跳过。 */
  readonly kind: "verdict";
  /** 补充说明，按原文展示。 */
  readonly context: string;
  /** 肯定选项文案。 */
  readonly yes: string;
  /** 否定选项文案。 */
  readonly no: string;
}

/** 可交由 React 重新构建的表单控件。 */
export type SafeField = TextField | ChoiceField | VerdictField;

type Block = SafeField | { kind: "copy" | "heading" | "pre"; text: string };

export interface SafeForm {
  /** 原文顺序中的静态文本与控件。 */
  readonly blocks: readonly Block[];
  /** 提交时原样带回的隐藏键值；永远不用于 DOM 属性。 */
  readonly hidden: readonly (readonly [string, string])[];
}

const omitted =
  "script, style, template, noscript, iframe, frame, object, embed, link, meta, head, title, button, svg, math, audio, video, img, picture, source, track, canvas, base, portal";
const copyTags =
  "legend, p, h1, h2, h3, h4, h5, h6, summary, li, pre, caption, td, th, label, small";
const trustedTypes: Record<TextField["type"], true> = {
  text: true,
  email: true,
  url: true,
  number: true,
  tel: true,
  date: true,
  textarea: true,
};

/** 惰性解析并仅提取允许字段；含密码控件时拒绝原表单，不返回任何内容。 */
export function parseSafeForm(html: string): SafeForm | undefined {
  const template = document.createElement("template");
  template.innerHTML = html;
  if (containsPasswordControl(template.content)) return;
  const root = template.content.querySelector("form") ?? template.content;
  for (const node of root.querySelectorAll(omitted)) node.remove();
  const blocks: Block[] = [];
  const hidden: [string, string][] = [];
  const groups = new Map<string, ChoiceField>();
  const labels = new Map<string, string>();
  for (const label of root.querySelectorAll("label[for]")) {
    const target = label.getAttribute("for");
    if (target && !labels.has(target)) labels.set(target, labelText(label));
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element) {
      const block = visitElement(node, labels, hidden, groups);
      if (block) blocks.push(block);
    } else if (
      node.parentElement?.closest(`input,select,textarea,card,[hidden],${copyTags}`) == null
    ) {
      const text = node.textContent?.trim();
      if (text) blocks.push({ kind: "copy", text });
    }
  }
  return { blocks, hidden };
}

function containsPasswordControl(content: DocumentFragment): boolean {
  for (const control of content.querySelectorAll("input, textarea, select, template")) {
    if (control instanceof HTMLTemplateElement) {
      if (containsPasswordControl(control.content)) return true;
      continue;
    }
    const type = control.getAttribute("type")?.trim().toLowerCase();
    const autocomplete = control
      .getAttribute("autocomplete")
      ?.toLowerCase()
      .split(/[\t\n\f\r ]+/);
    if (
      (control.localName === "input" && type === "password") ||
      autocomplete?.includes("current-password") ||
      autocomplete?.includes("new-password")
    )
      return true;
  }
  return false;
}

function visitElement(
  element: Element,
  labels: ReadonlyMap<string, string>,
  hidden: [string, string][],
  groups: Map<string, ChoiceField>,
): Block | undefined {
  const tag = element.localName;
  if (element.closest("[hidden]")) return;
  if (tag === "card" && element.closest("booldeck")) return verdictField(element);
  if (element.closest("card")) return;
  if (tag === "input" || tag === "select" || tag === "textarea") {
    return controlField(element, labels, hidden, groups);
  }
  if (!element.matches(copyTags) || element.closest("select,textarea")) return;
  if (
    tag === "label" &&
    (element.hasAttribute("for") || element.querySelector("input,select,textarea"))
  )
    return;
  if (element.parentElement?.closest(copyTags)) return;
  const text = tag === "pre" ? (element.textContent ?? "") : plain(element);
  if (text)
    return {
      kind: tag === "pre" ? "pre" : /^h[1-6]$|^legend$/.test(tag) ? "heading" : "copy",
      text,
    };
}

function controlField(
  element: Element,
  labels: ReadonlyMap<string, string>,
  hidden: [string, string][],
  groups: Map<string, ChoiceField>,
): SafeField | undefined {
  const name = element.getAttribute("name");
  if (!name) return;
  const type =
    element.localName === "input"
      ? (element.getAttribute("type") ?? "text").toLowerCase()
      : element.localName;
  const value = element.getAttribute("value") ?? "";
  const disabled = element.closest("[disabled]") !== null;
  if (type === "hidden") {
    if (!disabled) hidden.push([name, value]);
    return;
  }
  const label =
    labels.get(element.id) ||
    labelText(element.closest("label")) ||
    element.getAttribute("aria-label") ||
    "";
  const required = !disabled && element.hasAttribute("required");
  const base = { name, label, required };
  if (type === "radio" || type === "checkbox")
    return groupedChoice(element, type, base, groups, disabled);
  if (disabled || ["submit", "reset", "button", "file", "image"].includes(type)) return;
  if (type === "select") return selectField(element, base);
  const min = numberAttr(element, "min");
  const max = numberAttr(element, "max");
  const minLength = lengthAttr(element, "minlength");
  const maxLength = lengthAttr(element, "maxlength");
  return {
    ...base,
    label: label || "填写内容",
    kind: "text",
    type: Object.hasOwn(trustedTypes, type)
      ? (type as TextField["type"])
      : type === "range"
        ? "number"
        : "text",
    value: type === "textarea" ? (element.textContent ?? "") : value,
    placeholder: element.getAttribute("placeholder") ?? "",
    rows: Math.min(12, Math.max(2, lengthAttr(element, "rows") ?? 3)),
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    ...(minLength === undefined ? {} : { minLength }),
    ...(maxLength === undefined ? {} : { maxLength }),
  };
}

function groupedChoice(
  element: Element,
  type: string,
  base: BaseField,
  groups: Map<string, ChoiceField>,
  disabled: boolean,
): ChoiceField | undefined {
  const key = `${type}\0${base.name}`;
  const value = element.getAttribute("value") ?? "on";
  const option = {
    value,
    label: base.label || (type === "checkbox" && value === "on" ? "启用" : value),
    disabled,
    checked: !disabled && element.hasAttribute("checked"),
  };
  const group = groups.get(key);
  if (group) {
    if (option.checked && !group.multi)
      for (const existing of group.options) existing.checked = false;
    group.options.push(option);
    group.required ||= base.required;
    return;
  }
  const legend = plain(element.closest("fieldset")?.querySelector(":scope > legend") ?? null);
  const field: ChoiceField = {
    ...base,
    label: legend || (type === "checkbox" ? "选择适用项" : "选择一项"),
    kind: "choice",
    multi: type === "checkbox",
    select: false,
    options: [option],
  };
  groups.set(key, field);
  return field;
}

function selectField(element: Element, base: BaseField): ChoiceField {
  const multi = element.hasAttribute("multiple");
  const options = Array.from(element.querySelectorAll("option"), (option) => ({
    value: option.getAttribute("value") ?? plain(option),
    label: option.getAttribute("label") || plain(option),
    checked: option.hasAttribute("selected"),
    disabled: option.closest("[disabled]") !== null,
  }));
  if (!multi) {
    const chosen = options.findLastIndex((option) => option.checked);
    const fallback = chosen >= 0 ? chosen : options.findIndex((option) => !option.disabled);
    for (const [index, option] of options.entries()) option.checked = index === fallback;
  }
  return {
    ...base,
    label: base.label || (multi ? "选择适用项" : "选择一项"),
    kind: "choice",
    select: true,
    multi,
    options,
  };
}

function verdictField(element: Element): VerdictField {
  const name = element.getAttribute("name") ?? "";
  const context = plain(element);
  const deck = element.closest("booldeck");
  return {
    kind: "verdict",
    name,
    context,
    label: "判定",
    required: false,
    yes: element.getAttribute("yes") || deck?.getAttribute("yes") || "是",
    no: element.getAttribute("no") || deck?.getAttribute("no") || "否",
  };
}

function labelText(label: Element | null): string {
  if (!label) return "";
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest("input,select,textarea,[hidden]"))
      text += node.textContent ?? "";
  }
  return text.replace(/\s+/g, " ").trim();
}

function plain(element: Element | null): string {
  return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
}

function numberAttr(element: Element, name: string): number | undefined {
  const raw = element.getAttribute(name)?.trim();
  const value = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(value) ? value : undefined;
}

function lengthAttr(element: Element, name: string): number | undefined {
  const length = numberAttr(element, name);
  return length !== undefined && Number.isSafeInteger(length) && length >= 0 ? length : undefined;
}
