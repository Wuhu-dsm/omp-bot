# 玻璃感原型截图

分支 `prototype/glass-ui`，基线 `fe25c09a2b090be3a41aa35cada036a16f562ed8`。只改视图，不合入 `dev` / `main`。

欢迎页保留「OMP Bot」品牌字，改成更大的棱镜渐变字标，并放大 π 雕塑。

本轮按复验意见统一剩余控件的圆角、边框和半透明底色。输入框与下拉框使用 `rounded-[8px]`，按钮、标签和列表行使用 `rounded-[9px]` 或 `rounded-[10px]`，小徽标使用 `rounded-[6px]`。带边框输入控件使用半透明填充。

## 运行

```bash
bun install
bun run build:worker
bun run build:desktop
```

离屏验收需隐藏窗口：`OMP_BOT_E2E_HIDDEN=1`。Linux 上还要保留 `DISPLAY` 与 `XAUTHORITY`。

## 截图

| 场景 | 深色 | 浅色 |
|---|---|---|
| 欢迎页 | welcome-dark.png | welcome-light.png |
| 欢迎页（减少动态） | welcome-dark-reduced-motion.png | welcome-light-reduced-motion.png |
| 右侧抽屉「文件」 | drawer-dark.png | drawer-light.png |
| 会话气泡 | session-bubble-dark.png | session-bubble-light.png |
| 全局搜索 | search-dark.png | search-light.png |
| 搜索（减少动态） | — | search-light-reduced-motion.png |
| 设置 | settings-dark.png | settings-light.png |
| 设置页缩略预览 | settings-mini-preview-dark.png | settings-mini-preview-light.png |
| 供应商设置 | provider-settings-dark.png | provider-settings-light.png |
| 供应商登录输入框 | provider-settings-login-dark.png | provider-settings-login-light.png |
| 自定义供应商 | custom-providers-dark.png | custom-providers-light.png |
| 计划抽屉 | plan-drawer-dark.png | plan-drawer-light.png |
| 审阅 | review-drawer-dark.png | review-drawer-light.png |
| 斜杠命令补全 | slash-completion-dark.png | slash-completion-light.png |
| 提示 | tooltip-dark.png | tooltip-light.png |
| 模型菜单 | model-menu-dark.png | model-menu-light.png |
| 会话悬停气泡 | hover-bubble-dark.png | hover-bubble-light.png |
