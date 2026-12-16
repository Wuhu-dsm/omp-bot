/** 一次性工作树内核的输入；工作目录由主进程指定，不从消息读取。 */
export interface WorktreeRequest {
  /** 选中的本地分支，或当前游离提交。 */ base: string;
  /** 打开菜单时所在分支或短提交，创建前重验。 */ head: string;
  /** 已有会话使用 /wt 指定的新分支名；省略时按 TUI 命名。 */ branch?: string;
  /** 已核验且没有活动写者的待迁移会话。 */ sessionPath?: string;
}

/** 已创建的工作树及实际迁移结果，不含配置档信息。 */
export interface WorktreeResult {
  /** 工作树的规范目录。 */ cwd: string;
  /** 新工作树检出的分支。 */ branch: string;
  /** 迁移后唯一的会话文件；首发尚无历史。 */ sessionPath?: string;
  /** 已完成创建但附加操作未成功时的说明。 */ warning?: string;
}
