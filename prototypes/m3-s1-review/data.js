/* M3-S1 独立交互原型离线样例（纯静态数据，不触碰内核或真实网络） */
window.M3_S1_SCENES = {
  concurrent: {
    sessionTitle: '并发审批与策略校验',
    warming: true,
    compaction: null,
    sessions: [
      { id: 'main', title: '并发审批与策略校验', time: '刚刚', status: 'attention', active: true },
      { id: 's2', title: '重构协议编解码单测', time: '24m', status: 'idle' },
      { id: 's3', title: '核对 19.7.1 补丁清单', time: '2h', status: 'idle' },
    ],
    turns: [
      {
        id: 't1', finished: true, duration: '8.4 秒', usage: '输入 6,420 词元 · 输出 1,180 词元 · 42.3 词元/秒',
        user: '先读取权限策略和集成测试配置，确认当前并发调用审批的边界。',
        summary: '读取了 2 个文件',
        reply: '已核对 <code>tool-policy.ts</code> 与 <code>approval-scope.ts</code>。当前并发工具通过 <code>AsyncLocalStorage</code> 隔离调用链，下一步我将并行运行集成测试、更新策略配置，并在 Eval 中交叉检查引用。',
      },
      {
        id: 't2', finished: false, elapsed: '24 秒',
        user: '好，现在并行跑集成测试、更新 schema/policy.json，并用 Eval 检查历史引用是否一致。',
        groupTitle: '等待你的答复',
        tools: [
          { id: 'call-read-1', kind: 'read', verb: '读取了', target: 'packages/worker/src/adapter/tool-policy.ts', short: 'tool-policy.ts 全文（148 行）', status: 'done' },
          { id: 'call-bash-1', kind: 'bash', verb: '运行命令', target: 'bun test packages/worker/src/__tests__/approval.test.ts', short: '运行审批集成测试', status: 'running' },
          { id: 'call-write-1', kind: 'write', verb: '写入文件', target: 'schema/policy.json', short: 'schema/policy.json', status: 'running' },
          {
            id: 'call-eval-1', kind: 'eval', verb: '执行代码', target: '交叉比对历史策略并修订缺失字段', short: '交叉比对历史策略并修订缺失字段', status: 'running',
            nested: [
              { id: 'nest-1', origin: 'tool.read', verb: '读取了', target: 'rules.ts', status: 'done', time: '0.1s' },
              { id: 'nest-2', origin: 'tool.glob', verb: '匹配文件', target: 'packages/**/*.ts（18 项）', status: 'done', time: '0.2s' },
              { id: 'nest-3', origin: 'tool.edit', verb: '编辑文件', target: 'schema/policy.json', status: 'running' },
              { id: 'nest-4', origin: 'archive', verb: '归档检索', target: '策略变更历史', status: 'error', error: '当前隔离根未授权 archive' },
            ],
          },
        ],
        receipts: [],
      },
    ],
    requests: [
      {
        id: 'req-1', kind: 'approval', toolCallId: 'call-bash-1',
        tabLabel: '命令 · 审批测试', sourceLabel: '来自主工具 · Bash',
        title: '是否允许运行这条命令？',
        code: 'bun test packages/worker/src/__tests__/approval.test.ts',
        options: ['仅允许这一次', '本次会话中始终允许此命令', '始终允许此命令', '拒绝'],
        targetBold: 'approval.test.ts',
      },
      {
        id: 'req-2', kind: 'approval', toolCallId: 'call-write-1',
        tabLabel: '写入 · policy.json', sourceLabel: '来自主工具 · Write',
        title: '是否允许写入 schema/policy.json？',
        code: '写入目标：schema/policy.json（新增 12 行，修改 2 行）',
        options: ['仅允许这一次', '本次会话中始终允许写入', '始终允许写入', '拒绝'],
        targetBold: 'schema/policy.json',
      },
      {
        id: 'req-3', kind: 'approval', toolCallId: 'nest-3', parentToolCallId: 'call-eval-1',
        tabLabel: 'Eval → Edit', sourceLabel: '来自嵌套调用 · Eval → tool.edit',
        title: '是否允许 Eval 内部编辑 schema/policy.json？',
        code: 'tool.edit("schema/policy.json") · 替换 strictMode 默认项',
        options: ['仅允许这一次', '本次会话中始终允许编辑', '始终允许编辑', '拒绝'],
        targetBold: 'schema/policy.json',
      },
      {
        id: 'req-4', kind: 'approval', toolCallId: null, subagent: 'scout',
        tabLabel: '子代理 · scout', sourceLabel: '来自子代理 · scout',
        title: '子代理 scout 请求执行只读搜索命令，是否允许？',
        code: 'rg -n "toolCallId" packages/worker/src/adapter',
        options: ['仅允许这一次', '本次会话中始终允许', '始终允许', '拒绝'],
        targetBold: 'rg -n "toolCallId"',
      },
    ],
  },

  fallback: {
    sessionTitle: '长轮次压缩与额度预留回退',
    warming: false,
    compaction: '已自动压缩上下文 · 142K → 38K 词元（保留关键摘要）',
    sessions: [
      { id: 'main', title: '长轮次压缩与额度预留回退', time: '刚刚', status: 'attention', active: true },
      { id: 's2', title: '重构协议编解码单测', time: '24m', status: 'idle' },
    ],
    turns: [
      {
        id: 't1', finished: true, duration: '14.2 秒', usage: '输入 38,120 词元 · 输出 940 词元 · 39.6 词元/秒',
        user: '继续分析全部 18 个适配文件的并发锁边界并汇总修订方案。',
        summary: '读取了 5 个文件，执行了 1 条命令',
        reply: '前序上下文已触达桥接压缩阈值，系统已保留摘要继续推进。下一步将进入最终回归校验。',
      },
      {
        id: 't2', finished: false, elapsed: '11 秒',
        user: '执行最终回归并输出修改摘要。',
        groupTitle: '等待你的答复',
        tools: [
          { id: 'call-fb-bash', kind: 'bash', verb: '运行命令', target: 'bun run typecheck', short: '运行全仓类型检查', status: 'running' },
        ],
        receipts: [],
      },
    ],
    requests: [
      {
        id: 'req-fallback', kind: 'usage_fallback', toolCallId: null,
        tabLabel: '额度预留回退', sourceLabel: '模型额度保护 · 确认切换',
        title: '当前模型额度已触及预留阈值，是否切换备用模型？',
        info: [
          { label: '触发原因', value: '当前账号 5 小时窗口已达 90% 预留阈值' },
          { label: '当前模型', value: 'anthropic/claude-opus-4-6' },
          { label: '建议备用模型', value: 'anthropic/claude-sonnet-4-6' },
        ],
        options: ['本轮切换到备用模型继续', '保持原模型继续', '停止本轮'],
      },
      {
        id: 'req-fb-tool', kind: 'approval', toolCallId: 'call-fb-bash',
        tabLabel: '命令 · typecheck', sourceLabel: '来自主工具 · Bash',
        title: '是否允许运行全仓类型检查？',
        code: 'bun run typecheck',
        options: ['仅允许这一次', '本次会话中始终允许此命令', '始终允许此命令', '拒绝'],
        targetBold: 'bun run typecheck',
      },
    ],
  },

  single: {
    sessionTitle: '单条请求对照（无冗余切换栏）',
    warming: false,
    compaction: null,
    sessions: [
      { id: 'main', title: '单条请求对照（无冗余切换栏）', time: '刚刚', status: 'attention', active: true },
      { id: 's2', title: '重构协议编解码单测', time: '24m', status: 'idle' },
    ],
    turns: [
      {
        id: 't1', finished: false, elapsed: '9 秒',
        user: '检查工作区脚本并运行依赖边界守卫。',
        groupTitle: '等待你的答复',
        tools: [
          {
            id: 'call-s-eval', kind: 'eval', verb: '执行代码', target: '扫描脚本目录并统计依赖边', short: '扫描脚本目录并统计依赖边', status: 'done',
            nested: [
              { id: 'sn-1', origin: 'tool.glob', verb: '匹配文件', target: 'scripts/*.ts（6 项）', status: 'done', time: '0.1s' },
              { id: 'sn-2', origin: 'tool.read', verb: '读取了', target: 'arch-guard.ts', status: 'done', time: '0.1s' },
              { id: 'sn-3', origin: 'tool.grep', verb: '搜索内容', target: '@oh-my-pi/（命中 14 处）', status: 'done', time: '0.2s' },
            ],
          },
          { id: 'call-s-bash', kind: 'bash', verb: '运行命令', target: 'bun run arch:guard', short: '运行架构边界守卫', status: 'running' },
        ],
        receipts: [],
      },
    ],
    requests: [
      {
        id: 'req-single', kind: 'approval', toolCallId: 'call-s-bash',
        tabLabel: '命令 · arch:guard', sourceLabel: '来自主工具 · Bash',
        title: '是否允许运行架构边界守卫？',
        code: 'bun run arch:guard',
        options: ['仅允许这一次', '本次会话中始终允许此命令', '始终允许此命令', '拒绝'],
        targetBold: 'bun run arch:guard',
      },
    ],
  },

  branched: {
    sessionTitle: '并发审批与策略校验',
    warming: true,
    compaction: null,
    branchedToast: true,
    sessions: [
      { id: 'main', title: '并发审批与策略校验', time: '刚刚', status: 'active', active: true },
      { id: 'branch-1', title: '分支 · 第 1 轮（独立探索）', time: '刚刚', status: 'idle', isBranch: true },
      { id: 's2', title: '重构协议编解码单测', time: '24m', status: 'idle' },
    ],
    turns: [
      {
        id: 't1', finished: true, duration: '8.4 秒', usage: '输入 6,420 词元 · 输出 1,180 词元 · 42.3 词元/秒',
        user: '先读取权限策略和集成测试配置，确认当前并发调用审批的边界。',
        summary: '读取了 2 个文件',
        reply: '已核对 <code>tool-policy.ts</code> 与 <code>approval-scope.ts</code>。你可以随时从本轮分叉尝试另一套方案，不影响下一轮正在进行的任务。',
      },
      {
        id: 't2', finished: false, elapsed: '17 秒',
        user: '继续执行当前方案的测试与策略修订。',
        groupTitle: '等待你的答复',
        tools: [
          { id: 'call-b-1', kind: 'bash', verb: '运行命令', target: 'bun test packages/worker/src/__tests__/approval.test.ts', short: '运行审批集成测试', status: 'running' },
          { id: 'call-b-2', kind: 'write', verb: '写入文件', target: 'schema/policy.json', short: 'schema/policy.json', status: 'running' },
        ],
        receipts: [],
      },
    ],
    requests: [
      {
        id: 'req-b-1', kind: 'approval', toolCallId: 'call-b-1',
        tabLabel: '命令 · 审批测试', sourceLabel: '来自主工具 · Bash',
        title: '是否允许运行这条命令？',
        code: 'bun test packages/worker/src/__tests__/approval.test.ts',
        options: ['仅允许这一次', '本次会话中始终允许此命令', '始终允许此命令', '拒绝'],
        targetBold: 'approval.test.ts',
      },
      {
        id: 'req-b-2', kind: 'approval', toolCallId: 'call-b-2',
        tabLabel: '写入 · policy.json', sourceLabel: '来自主工具 · Write',
        title: '是否允许写入 schema/policy.json？',
        code: '写入目标：schema/policy.json',
        options: ['仅允许这一次', '本次会话中始终允许写入', '始终允许写入', '拒绝'],
        targetBold: 'schema/policy.json',
      },
    ],
  },
};
