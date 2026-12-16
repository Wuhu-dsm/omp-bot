/** 只从 SDK 已计算的原生视图提取可显示的文本、数字和色调。 */
import type { JobWidgetBlock as NativeBlock, JobWidgetView as NativeView } from "@oh-my-pi/pi-coding-agent/tools/details/job-widget";
import type { SessionJobItem } from "@omp-bot/protocol";

type JobWidgetView = NonNullable<SessionJobItem["widget"]>;

type Clean = (text: string) => string;

function projectBlock(block: NativeBlock, clean: Clean): JobWidgetView["blocks"][number] {
  switch (block.kind) {
    case "spark": return {
      kind: "spark", label: clean(block.label), values: block.values, min: block.min, max: block.max,
      last: clean(block.last), tone: block.tone, tips: block.tips?.map(clean),
      marks: block.marks?.map(({ value, label, tone }) => ({ value, label: clean(label), tone })),
    };
    case "bars": return {
      kind: "bars", label: clean(block.label), max: block.max,
      items: block.items.map(({ label, value, text, tone }) => ({ label: clean(label), value, text: clean(text), tone })),
    };
    case "meter": return {
      kind: "meter", label: clean(block.label), value: block.value, text: clean(block.text), tone: block.tone,
    };
    case "stat": return {
      kind: "stat", items: block.items.map(({ label, text, tone, trend }) => ({
        label: clean(label), text: clean(text), tone,
        trend: trend && { text: clean(trend.text), tone: trend.tone },
      })),
    };
    case "grid": return {
      kind: "grid", label: clean(block.label),
      items: block.items.map(({ label, text, tone }) => ({ label: clean(label), text: clean(text), tone })),
    };
    case "text": return { kind: "text", text: clean(block.text) };
  }
}

/** 保留 SDK 的已验证视图布局，不透传规则或其它执行语义。 */
export function projectJobWidget(view: NativeView, clean: Clean): JobWidgetView {
  const { headline, stage } = view;
  return {
    title: clean(view.title), stage: stage === undefined ? undefined : clean(stage),
    blocks: view.blocks.map(block => projectBlock(block, clean)), state: view.state, updatedAt: view.updatedAt,
    headline: headline && {
      text: clean(headline.text), label: headline.label === undefined ? undefined : clean(headline.label),
      trend: headline.trend && { text: clean(headline.trend.text), tone: headline.trend.tone },
    },
  };
}
