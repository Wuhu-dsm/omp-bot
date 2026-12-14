import type { AskDialogQuestion } from "@omp-bot/contracts";
import { expect, it } from "vitest";
import { answerQuestions } from "../ask-answers.js";
import type { SafeForm } from "../form-schema.js";
import { firstFormError, formData, initialFormDraft } from "../form-values.js";

it("保留手动多选及自填；超时采用推荐或首项而不是未确认草稿", () => {
  const questions: AskDialogQuestion[] = [
    {
      id: "模式",
      question: "如何运行？",
      recommended: 1,
      multi: true,
      options: [{ label: "快速" }, { label: "离线" }, { label: "记录" }],
    },
    { id: "目标", question: "运行位置？", options: [{ label: "本项目" }] },
  ];
  const drafts = [
    { selected: [2, 0], custom: " 本地模型 " },
    { selected: [], custom: " 隔离目录 " },
  ];
  expect(
    answerQuestions(questions, drafts).map(({ selectedOptions, customInput }) => [
      selectedOptions,
      customInput,
    ]),
  ).toEqual([
    [["快速", "记录"], "本地模型"],
    [[], "隔离目录"],
  ]);
  expect(answerQuestions(questions, drafts, true, true)).toEqual([
    {
      id: "模式",
      question: "",
      options: [],
      multi: true,
      selectedOptions: ["离线"],
      timedOut: true,
    },
    {
      id: "目标",
      question: "",
      options: [],
      multi: false,
      selectedOptions: ["本项目"],
      timedOut: true,
    },
  ]);
});

it("按字段原值提交多选、用户自填和判定，不继承或污染对象原型", () => {
  const form: SafeForm = {
    hidden: [["__proto__", "普通隐藏值"]],
    blocks: [
      {
        kind: "choice",
        name: "env",
        label: "位置",
        multi: true,
        select: false,
        required: true,
        options: [
          { value: "isolated", label: "隔离", checked: true, disabled: false },
          { value: "remote", label: "远程", checked: true, disabled: true },
        ],
      },
      {
        kind: "text",
        name: "count",
        label: "数量",
        type: "number",
        value: "",
        required: true,
        placeholder: "",
        rows: 2,
        min: 1,
      },
      {
        kind: "verdict",
        name: "ready",
        label: "就绪",
        context: "核对",
        yes: "已就绪",
        no: "未就绪",
        required: false,
      },
    ],
  };
  const draft = new Map(initialFormDraft(form));
  expect(firstFormError(form, draft)).toBe("请填写「数量」");
  expect(formData(form, draft)).toEqual({
    ["__proto__"]: "普通隐藏值",
    env: ["isolated"],
    count: "",
  });
  draft.set(0, { selected: [0, 1], other: " 临时目录 " });
  draft.set(1, "2");
  draft.set(2, false);
  expect(firstFormError(form, draft)).toBeUndefined();
  const data = formData(form, draft);
  expect(Object.getPrototypeOf(data)).toBeNull();
  expect(data).toEqual({
    ["__proto__"]: "普通隐藏值",
    env: ["isolated", "临时目录"],
    count: 2,
    ready: false,
  });
});
