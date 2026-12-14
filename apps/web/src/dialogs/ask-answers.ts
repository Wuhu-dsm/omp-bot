import type { AskDialogAnswerItem, AskDialogQuestion } from "@omp-bot/contracts";

/** 单道问题的临时选择，尚未提交工具。 */
export interface QuestionDraft {
  /** 用户选中的选项序号。 */
  readonly selected: readonly number[];
  /** 用户自填的答案。 */
  readonly custom: string;
}

/** 构造与当前原问题对应的答案；超时时丢弃未提交草稿，使用推荐项或首项。 */
export function answerQuestions(
  questions: readonly AskDialogQuestion[],
  drafts: readonly QuestionDraft[],
  timedOut = false,
  external = false,
): AskDialogAnswerItem[] {
  return questions.map((question, i) => {
    const draft = drafts[i];
    const options = question.options.map((option) => option.label);
    const recommended = options[question.recommended ?? 0];
    return {
      id: question.id,
      question: external ? "" : question.question,
      options: external ? [] : options,
      multi: question.multi === true,
      selectedOptions: timedOut
        ? recommended === undefined
          ? []
          : [recommended]
        : options.filter((_label, index) => draft?.selected.includes(index)),
      ...(timedOut
        ? { timedOut: true }
        : draft?.custom.trim()
          ? { customInput: draft.custom.trim() }
          : {}),
    };
  });
}
