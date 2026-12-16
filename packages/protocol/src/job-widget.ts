/** 原生作业进度的纯数据显示契约；不携带规则、脚本、标记或资源地址。 */
export type JobWidgetTone = "neutral" | "accent" | "info" | "success" | "warning" | "error" | "pending" | "muted" | "user";

/** 一项数值近期变化的显示方向。 */
export interface JobWidgetTrend {
  /** 已格式化的变化量。 */
  text: string;
  /** 变化方向的语义色。 */
  tone: "success" | "error" | "muted";
}

/** 组件中最值得关注的数值。 */
export interface JobWidgetHeadline {
  /** 已格式化的数值及单位。 */
  text: string;
  /** 可选指标名。 */
  label?: string;
  /** 可选近期变化。 */
  trend?: JobWidgetTrend;
}

/** 一组按时间先后顺序排列的原生样本。 */
export interface JobWidgetSparkBlock {
  /** 图表类型。 */
  kind: "spark";
  /** 序列的指标名。 */
  label: string;
  /** 原生组件降采样后的数值。 */
  values: number[];
  /** 图表纵轴下界。 */
  min: number;
  /** 图表纵轴上界。 */
  max: number;
  /** 图表的基线或目标。 */
  marks?: {
    /** 参考线数值。 */
    value: number;
    /** 参考线名称。 */
    label: string;
    /** 参考线语义色。 */
    tone?: JobWidgetTone;
  }[];
  /** 已格式化的最新数值。 */
  last: string;
  /** 与样本对应的可选提示。 */
  tips?: string[];
  /** 序列语义色。 */
  tone?: JobWidgetTone;
}

/** 使用统一上限的横向条目。 */
export interface JobWidgetBarsBlock {
  /** 图表类型。 */
  kind: "bars";
  /** 图表名称。 */
  label: string;
  /** 按原生顺序排列的条目。 */
  items: {
    /** 条目名称。 */
    label: string;
    /** 实际数值。 */
    value: number;
    /** 已格式化的数值。 */
    text: string;
    /** 条目语义色。 */
    tone?: JobWidgetTone;
  }[];
  /** 所有数值的公共显示上限。 */
  max: number;
}

/** 只有作业提供明确的总量时才展示的进度。 */
export interface JobWidgetMeterBlock {
  /** 图表类型。 */
  kind: "meter";
  /** 指标名称。 */
  label: string;
  /** 归一化进度，0–1。 */
  value: number;
  /** 已格式化的进度说明。 */
  text: string;
  /** 进度语义色。 */
  tone?: JobWidgetTone;
}

/** 并排显示的若干状态数值。 */
export interface JobWidgetStatBlock {
  /** 图表类型。 */
  kind: "stat";
  /** 原生选定的数值。 */
  items: {
    /** 指标名称。 */
    label: string;
    /** 已格式化的数值。 */
    text: string;
    /** 数值语义色。 */
    tone?: JobWidgetTone;
    /** 可选近期变化。 */
    trend?: JobWidgetTrend;
  }[];
}

/** 网格中各单元的最新状态。 */
export interface JobWidgetGridBlock {
  /** 图表类型。 */
  kind: "grid";
  /** 图表名称。 */
  label: string;
  /** 原生选定的各单元。 */
  items: {
    /** 单元名称。 */
    label: string;
    /** 单元状态的显示文本。 */
    text: string;
    /** 单元状态的语义色。 */
    tone: JobWidgetTone;
  }[];
}

/** 作业当前阶段或最新捕获的文本。 */
export interface JobWidgetTextBlock {
  /** 图表类型。 */
  kind: "text";
  /** 已脱敏的显示文本。 */
  text: string;
}

/** 组件允许呈现的闭合图表集合。 */
export type JobWidgetBlock = JobWidgetSparkBlock | JobWidgetBarsBlock | JobWidgetMeterBlock |
  JobWidgetStatBlock | JobWidgetGridBlock | JobWidgetTextBlock;

/** Worker 从原生渲染视图投影的有限数值和文本。 */
export interface JobWidgetView {
  /** 组件简短标题。 */
  title: string;
  /** 可选关键指标。 */
  headline?: JobWidgetHeadline;
  /** 可选阶段描述。 */
  stage?: string;
  /** 从上到下的组件块，首块用于紧凑概览。 */
  blocks: JobWidgetBlock[];
  /** 正在生成规则、由规则更新或仅显示无模型回退。 */
  state: "authoring" | "live" | "fallback";
  /** 此视图所用最新数据的毫秒时间戳。 */
  updatedAt: number;
}
