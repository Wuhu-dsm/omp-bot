/** 工作流互斥模式槽位守卫（零上游 SDK 依赖，预留后续模式扩展位）。 */

/** 受互斥守卫管辖的会话模式枚举。 */
export type WorkflowMode = "none" | "plan" | "goal" | "vibe" | "precise";

const MODE_LABELS: Readonly<Record<Exclude<WorkflowMode, "none">, string>> = {
  plan: "计划模式",
  goal: "目标模式",
  vibe: "宽松编辑模式",
  precise: "精确编辑模式",
};

/** 保证同一会话在任一时刻至多激活一种互斥工作流模式。 */
export class WorkflowModeGuard {
  private current: WorkflowMode = "none";

  /** 当前活跃的工作流模式。 */
  public get active(): WorkflowMode {
    return this.current;
  }

  /** 校验能否进入目标模式；若已有其他互斥模式运行则抛出中文说明。 */
  public assertCanEnter(target: Exclude<WorkflowMode, "none">): void {
    if (this.current !== "none" && this.current !== target) {
      throw new Error(`当前正处于${MODE_LABELS[this.current]}，请先退出后再进入${MODE_LABELS[target]}`);
    }
  }

  /** 占位进入目标模式（同模式重复进入保持幂等）。 */
  public enter(target: Exclude<WorkflowMode, "none">): void {
    this.assertCanEnter(target);
    this.current = target;
  }

  /** 退出指定模式；仅当当前模式匹配时归零，避免误清其他模式。 */
  public leave(target: Exclude<WorkflowMode, "none">): void {
    if (this.current === target) this.current = "none";
  }

  /** 会话重置或销毁时强制清空模式槽位。 */
  public reset(): void {
    this.current = "none";
  }
}
