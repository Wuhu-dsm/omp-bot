---
name: omp-bot-cr
description: Review omp-bot changes before commit, merge or PR, or when asked for CR, 代码审查 or 走偏检查. Use diff-first review and the Mock Illusion Guard.
---

# omp-bot 代码评审

先看 `git diff --stat $base` 和实际差异，另查相关未跟踪文件，排除并发改动。按风险读上下文。静态门禁已查的机械项只在规则本身变动或有漏检迹象时复查。禁开可见窗口、改上游或另写证明脚本。

## 回答三个问题

1. **越界了吗？** 对照用户目标、[开发约定](../../../AGENTS.md)、原型状态和架构边界。核对实际交付版本与当期证据。可见 UI 在合入前看独立 L3.5a，发包前看 L3.5b 和包内自检，无可见变化不要求真窗。
2. **哪条断言能拦住原错？** Mock Illusion Guard 要求跨层变更能沿实际入口到达结果。核对 `rune-headless → SupervisorEngine / winsqlite3 → Worker --stdio → Loopback SSE` 的相关动作、反例和终态。直接调内部回调、仅看预置回复或进程退出码都不足以证明这条链路。审批、锁或生命周期缺少真实端到端验证按 P0 处理。
3. **通过后还可能错在哪里？** 从下表挑选受影响的轴。尤其检查竞争、旧事件晚到、漏跑、错误候选、未清理和失败被局部成功覆盖。

| 风险 | 核对重点 |
| --- | --- |
| 多轮 | 追加而不覆盖，消息 ID 与正文对应 |
| 切换 | A→B→A 归属、草稿、后台审批与只读边界 |
| 中断与审批 | 中断 <1 s、切回重计 500 ms、拒绝零副作用、允许恰好一次 |
| 持久化 | 实流、MTP、JSONL 和重启同会话追问一致 |
| 打包 | 区分源码、实际包内 `omp-engine.exe` 和兼容 `bun.exe + cli.js`，按交付入口验证 |
| 资源 | 零孤儿、隔离路径、读平面 <16 ms，内存实测三列与阈值 |

发现按 P0 阻断、P1 必改、P2 建议排序，给出 `file:line`、触发条件、实际影响和最短复验。P2 不阻断。无阻断时一句结论，点出最能抓漏的检查与未证实范围即可。
