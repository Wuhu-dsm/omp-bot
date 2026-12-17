/** 将宿主显式提供的交互结构转换成卡片；选项始终按原始协议值回传。 */
import type { Answer, Request, UiResponseBody } from '../model';
import type { DelegationPreview } from '@omp-bot/protocol';
import { effortLabels } from '../model-options';

export type Scope = 'once' | 'session' | 'always' | 'deny';
export interface Question {
  /** 题干。 */ title: string;
  /** 按来源顺序保持的原始选项。 */ options: string[];
  /** 允许多选。 */ multi?: boolean;
  /** 推荐位置，不默认应用。 */ recommended?: number;
  /** 允许用户输入自定义答案。 */ custom?: boolean;
}
export interface Prompt {
  /** 来源方法决定回传值类型。 */ method: 'confirm' | 'select' | 'form';
  /** 区分授权与普通提问。 */ approval: boolean;
  /** 来源语义分类（如普通审批、提问或额度回退确认）。 */ kind?: NonNullable<Request['request']['meta']>['kind'];
  /** 额度预留回退结构化摘要。 */ usageFallback?: NonNullable<Request['request']['meta']>['usageFallback'];
  /** 只能由来源通过元数据声明批准范围。 */ scopes?: Scope[];
  /** 仅明确拒绝时随原始选项回传说明。 */ alternative: boolean;
  /** 用于对照重复授权范围的可见目标。 */ target?: string;
  /** 显式提供的命令，不从文案猜测。 */ command?: string;
  /** 命令工作目录。 */ cwd?: string;
  /** 请求发来的普通提示。 */ message?: string;
  /** 对话中依次展示的题目。 */ questions: Question[];
}
export interface Selection {
  /** 勾选的原始选项序号。 */ selected: number[];
  /** 是否要提交自填项。 */ custom: boolean;
  /** 暂存自填内容，即使取消勾选仍保留。 */ text: string;
  /** 用户明确跳过本题。 */ skipped: boolean;
}
export interface PromptDraft {
  /** 当前题目序号。 */ page: number;
  /** 是否暂时收起卡片。 */ folded: boolean;
  /** 各题尚未提交的选择。 */ answers: Selection[];
}

function isQuestion(value: unknown): value is Question {
  if (!value || typeof value !== 'object') return false;
  const { title, options, multi, recommended, custom } = value as Record<string, unknown>;
  return typeof title === 'string' && Array.isArray(options) && options.every((option) => typeof option === 'string') &&
    (multi === undefined || typeof multi === 'boolean') && (custom === undefined || typeof custom === 'boolean') &&
    (recommended === undefined || typeof recommended === 'number' && Number.isInteger(recommended));
}

/** 逐项列出权限范围；批准派发不等同于授予其中所列工具的执行权。 */
function delegationMessage(preview: DelegationPreview): string {
  const lines = preview.context ? [`共同说明：${preview.context}`] : [];
  for (const [index, item] of (preview.tasks ?? [preview]).entries()) {
    if (lines.length) lines.push('');
    const role = item.agent || '默认代理';
    lines.push(`${index + 1}. ${item.name ? `${item.name} · ${role}` : role}`);
    if (item.model) lines.push(`模型：${item.model}`);
    if (item.effort) lines.push(`思考：${effortLabels.get(item.effort) ?? item.effort}`);
    if (item.tools) lines.push(`请求工具：${item.tools.join('、') || '无'}`);
    if (item.isolated) lines.push('请求独立工作树');
    if (item.solutionSpace) lines.push(`范围：${item.solutionSpace}`);
    if (item.task) lines.push(item.task);
    item.steps?.forEach((step, i) => lines.push(`步骤 ${i + 1}：${step}`));
  }
  return lines.join('\n');
}

/** 只解析来源声明的问卷，不把普通确认扩大为多档授权。 */
export function parsePrompt(request: Request['request']): Prompt | undefined {
  const { method, meta } = request;
  const message = meta?.delegation ? delegationMessage(meta.delegation) : request.message;
  const command = typeof meta?.command === 'string' ? meta.command : undefined;
  const cwd = typeof meta?.cwd === 'string' ? meta.cwd : undefined;
  const kind = meta?.kind;
  const usageFallback = meta?.usageFallback;
  if (method === 'confirm') return {
    method, approval: true, kind, usageFallback, scopes: ['once', 'deny'], alternative: false, command, cwd, message,
    questions: [{ title: request.title || '确认操作', options: ['仅允许这一次', '拒绝'] }],
  };
  if (method === 'select') {
    const options = request.options ?? [];
    const raw = meta?.scopes;
    const scopes = Array.isArray(raw) && raw.length === options.length && raw.every((scope: unknown): scope is Scope =>
      scope === 'once' || scope === 'session' || scope === 'always' || scope === 'deny') ? raw as Scope[] : undefined;
    const approval = meta?.approval === true || scopes !== undefined;
    return { method, approval, kind, usageFallback, scopes, command, cwd, message,
      target: typeof meta?.target === 'string' ? meta.target : command,
      alternative: meta?.alternative === true && Boolean(scopes?.includes('deny')),
      questions: [{ title: request.title || (approval ? '确认操作' : '请选择答案'), options,
        recommended: typeof meta?.recommended === 'number' ? meta.recommended : undefined,
        custom: !approval && meta?.custom === true }],
    };
  }
  const questions = meta?.questions;
  if (method === 'form' && Array.isArray(questions) && questions.length && questions.every(isQuestion)) {
    return { method, approval: false, kind, usageFallback, alternative: false, questions };
  }
}

/** 审批只预选单次授权，键盘或鼠标仍需明确提交。 */
export function initialDraft(prompt: Prompt): PromptDraft {
  const once = prompt.scopes?.indexOf('once') ?? -1;
  return { page: 0, folded: false, answers: prompt.questions.map(() => ({
    selected: once < 0 ? [] : [once], custom: false, text: '', skipped: false,
  })) };
}

/** 获取将实际送出的答案，避免未勾选的自填草稿混入回复。 */
export function chosenValues(question: Question, selection: Selection): string[] {
  const values = selection.selected.map((index) => question.options[index]!);
  if (selection.custom && selection.text.trim()) values.push(selection.text.trim());
  return values;
}

/** 将卡片选择变为协议答复和独立的对话记录。 */
export function promptReply(prompt: Prompt, selections: Selection[], cancelled: boolean): [UiResponseBody, Answer[]] {
  const values = prompt.questions.map((question, index) => chosenValues(question, selections[index]!));
  const first = selections[0]!;
  const scope = prompt.scopes?.[first.selected[0]!];
  const alternative = !cancelled && !first.skipped && prompt.alternative && scope === 'deny' ? first.text.trim() : '';
  const rows = prompt.questions.map(({ title }, index) => {
    const selection = selections[index]!;
    const answers = values[index]!;
    let text = selection.skipped ? '已跳过' : cancelled ? (prompt.questions.length === 1 ? '已取消' : '未作答') : answers.join('、') || '未作答';
    if (!prompt.approval) return { title, text };
    if (!cancelled && !selection.skipped) {
      if (scope === 'once') text = '已允许本次操作';
      else if (scope === 'deny') text = alternative ? `已拒绝；替代做法：${alternative}` : '已拒绝';
      else if (scope === 'session' || scope === 'always') text = `已授权：${text}`;
    }
    const operation = [prompt.command, prompt.cwd && `工作目录：${prompt.cwd}`, prompt.message].filter(Boolean).join('\n');
    return { title, text, operation };
  });
  if (cancelled) return [{ cancelled: true }, rows];
  const value = prompt.method === 'confirm' ? scope === 'once' :
    prompt.method === 'select' ? values[0]?.[0] : { answers: values };
  return [alternative ? { cancelled: false, value, alternative } : { cancelled: false, value }, rows];
}
