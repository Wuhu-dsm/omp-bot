/** 单轮全树文件改动摘要与迟到追记条目协议。 */
import type { ToolSnapshot } from "./turn-payloads.ts";

/** 主轮结算后由迟到后台任务或子代理追记的最新轮次文件改动条目。 */
export const DESKTOP_TURN_DIFF = "omp-bot.turn-diff.v1";

/** 单轮中一个被修改文件的脱敏摘要与可选前后快照。 */
export interface TurnDiffFile {
  /** 已脱敏的文件路径（优先绝对路径）。 */
  path: string;
  /** 本轮净变动类型。 */
  state: "created" | "updated" | "deleted" | "unverified";
  /** 可核验的新增行数；脱敏、二进制或超大文件省略。 */
  added?: number;
  /** 可核验的删除行数；脱敏、二进制或超大文件省略。 */
  removed?: number;
  /** 内容经秘密脱敏处理，不宣称未脱敏前的真实行数。 */
  redacted?: true;
  /** 缺少完整前后文本快照时的明确原因。 */
  reason?: "binary" | "too_large" | "unverified";
  /** 参与写入本文件的工具类别（如 edit、write、bash、eval、task）。 */
  tools?: string[];
  /** 已脱敏的前后文本快照，供右侧抽屉与冷重开只读审阅。 */
  snapshot?: ToolSnapshot;
}

/** 单轮由主 Agent、后台任务与递归子代理共同产生的净文件改动摘要。 */
export interface TurnDiffSummary {
  /** 归属主轮的运行时标识，供实时更新与结算后追记定位原轮。 */
  turnId?: string;
  /** 结算后的首条用户消息锚点，供冷读与迟到追记关联。 */
  anchorId?: string;
  /** 采集来源：OMP 原生 ChangeJournal 或无持久目录时的工具事件快照回退。 */
  source: "journal" | "tool-snapshots";
  /** 本轮净改动文件列表。 */
  files: TurnDiffFile[];
  /** 本轮可核验增删总计；无任何可核验计数时省略。 */
  totals?: {
    /** 新增总行数。 */
    added: number;
    /** 删除总行数。 */
    removed: number;
  };
  /** 存在脱敏、二进制、超大或未核验项导致总计仅为部分统计。 */
  partial?: true;
}
