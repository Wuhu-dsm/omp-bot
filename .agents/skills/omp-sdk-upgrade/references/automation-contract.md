# 面向自动化监听与升级 Agent 的运行契约

本参考文档定义未来独立自动化 Agent（定期监听 `@oh-my-pi/*` 新版本 → 自动审计与升级 → 门禁验通 → 触发发包/PR）调用本技能时的标准接口、产物契约与安全闸门。

---

## 1. 触发与轮询循环

自动化 Agent 建议以独立 worktree 或新建分支（如 `chore/upgrade-omp-<targetVersion>`）执行，每次周期运行：

```bash
bun .agents/skills/omp-sdk-upgrade/scripts/fetch-changelog.ts --check
```

解析标准输出 JSON：
- `updateAvailable === false`：无新版本，直接正常退出，不产生任何提交或通知。
- `updateAvailable === true` 且 `lockstepMissing.length > 0`：上游正在发布中途（部分子包或 `pi-natives` 尚未同步），记为 `DEFERRED_INCOMPLETE_PUBLISH`，下个周期再试，不启动升级。
- `updateAvailable === true` 且 `lockstepMissing.length === 0`：进入完整升级 SOP（阶段 1–5）。

---

## 2. 必须落盘的标准化证据目录

所有中间产物与结论统一写入 `out/upgrade-omp/<fromVersion>-to-<targetVersion>/`：

| 文件 | 产生阶段 | 用途 |
| --- | --- | --- |
| `changelog-audit.md` | 阶段 0 / 1 | 全量中间版本 Release Notes、风险信号标签与人工/Agent 审计结论 |
| `changelog-audit.json` | 阶段 0 | 机器可读的中间版本清单、锁步核查与命中信号标签（传 `--json-out` 生成） |
| `report.json` | 阶段 2 / 4 | `upgrade:omp` 输出的 5 阶段计时、补丁审计（行数/文件列表）、静态/运行时差异与总结果 |
| `rollback.json` | 阶段 5 | `verify-omp-rollback.mjs` 输出的双二进制错配拦截、跨版本冷读与零重放结果 |

---

## 3. 自动放行 vs 强制转人工决策矩阵

自动化 Agent 在决定是否自动提交 PR / 触发下一步发包前，按以下硬规则裁决：

| 判定场景 | 动作 |
| --- | --- |
| 全部门禁通过，补丁 `< 600` 行且零 Rust，无新增安全敏感权限或用户可见 UI 结构变化，差异仅含版本号/文案哈希/已覆盖适配 | **可自动生成升级 PR**（附 `changelog-audit.md`、`report.json`、`rollback.json` 摘要） |
| 命中 `computer-use` / `approval-rpc` 新增敏感确认类别、新增未分类选择器、工具准入面扩大或需新增前端交互文案 | **必须暂停并转人工复核**（可保留草案分支与审计报告，禁止静默放行或直接发包） |
| 补丁增删合计 `≥ 600` 行、出现 Rust 修改、或任何门禁（`arch:guard` / `typecheck` / `test` / `verify:s15:upgrade` / `verify:m0` / `verify:m1` / `rollback`）失败 | **强制阻断并告警**，保留失败日志与未合并分支 |
| 小版本全链路演练总耗时超过 30 分钟 SLO | 允许提交但必须在报告中标注 **SLO 超时告警**，排查是否为冷缓存或编译回归 |

---

## 4. 阶段 6（自动构建与 Release 发包）预留扩展位

当前仓库尚未完善桌面端签名、安装包构建（NSIS/DMG/AppImage）与 GitHub Release 自动发布流程，因此自动化 Agent 现阶段在 **阶段 5 验通并产出分支/PR 报告后即止**。

后续接入正式发包时，只需在阶段 5 成功后追加独立步骤（不改前 5 阶段契约）：
1. 读取 `out/upgrade-omp/<from>-to-<to>/report.json` 与 `rollback.json`，校验两者均为 `passed: true`；
2. 校验 `dist/worker/build-manifest.json` 的 `ompVersion === LOCKED_OMP_VERSION`；
3. 调用未来新增的 `bun run release:package`（桌面多端打包与签名）与 `release:publish`（打 tag、上传产物、附带 `changelog-audit.md` 摘要生成 Release Notes）。
