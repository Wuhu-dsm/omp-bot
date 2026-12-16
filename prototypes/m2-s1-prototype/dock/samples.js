/** 交互评审只读样例。命令、路径和工具回执都是本地字符串，页面不执行命令。 */
window.ompDockSamples = (() => {
  const cwd = "D:\\AI-STUDY\\omp-bot";
  const command = "bun run build:worker && bun run verify:m1";
  const folder = "D:\\workspace\\sort-demo";
  const language = {
    title: "你希望在本地用哪种语言创建快速排序文件？",
    options: ["Python（保存为 quick_sort.py）", "JavaScript / TypeScript（保存为 quickSort.ts 或 quickSort.js）",
      "Go（保存为 quick_sort.go）", "C++（保存为 quick_sort.cpp）"],
    recommended: 0, other: true,
  };
  const questions = [
    // 多题示例保持相同的行数，桌面端翻页时不移动导航和提交区。
    { ...language, title: "你希望使用哪种编程语言在本地实现快速排序？",
      options: [language.options[0], "TypeScript（保存为 quickSort.ts）", language.options[2]] },
    { title: "你偏好哪种快速排序实现方式？",
      options: ["原地分区，减少额外内存", "递归拆分，便于阅读", "使用显式栈，避免深递归"],
      recommended: 0, other: true },
    { title: "需要附带哪些额外内容？", multiple: true,
      options: ["包含基础示例与边界测试用例", "支持自定义排序顺序（升序 / 降序）", "添加时间与空间复杂度说明"],
      recommended: 0, other: true },
  ];
  // 此类样例带有独立的选项契约。普通 confirm 没有会话级或长期授权。
  function approval(summary, cmd) {
    return {
      method: "select", summary, title: "允许" + summary + "？", command: cmd, cwd: folder,
      scopes: ["once", "session", "always", "deny"],
      options: ["仅允许这一次", "本次会话中始终允许", "始终允许", "拒绝"],
      alternative: true, sampleResult: { exit: 0 },
    };
  }
  const requests = {
    list: approval("列出工作区根目录", "Get-ChildItem -Force"),
    remove: approval("删除临时文件 quick_sort.py", `Remove-Item "${folder}\\quick_sort.py"`),
    check: approval("检查排序文件的语法", "python -m py_compile quick_sort.py"),
    single: { method: "form", questions: [language], sampleEnd: true },
    multiple: { method: "form", questions, sampleEnd: true },
    after: { method: "form", sampleEnd: true, questions: [{
      title: "接下来要怎样验证 quick_sort.py 的清理流程？",
      options: ["检查临时目录并结束测试", "再次生成示例并运行单元测试", "改用其他命令继续验证"],
      recommended: 0, other: true,
    }] },
    confirm: { method: "confirm", title: "允许重新编译并验证会话内核？", summary: "重新编译并验证会话内核", command, cwd },
    input: { method: "input", title: "将验证报告保存到哪里？", message: "输入项目内的文件路径…" },
    editor: {
      method: "editor", title: "确认变更说明",
      message: "修复 Windows 单文件模式下的租约超时\n\n在接收首条消息前注册租约处理函数。",
    },
    form: {
      method: "form", title: "设置回归测试",
      message: `<form>
        <label>测试平台<select name="platform" required>
          <option value="win">Windows</option><option value="all">全部平台</option>
        </select></label>
        <label>报告名称<input name="report" required placeholder="输入报告名称"></label>
        <label><input type="checkbox" name="logs" checked>保留测试日志</label>
      </form>`,
    },
    background: {
      method: "confirm", title: "允许校验迁移脚本？", summary: "校验迁移脚本",
      command: "bun run verify:migration --dry-run", cwd: "D:\\Projects\\payment-core",
    },
  };

  const scenarios = {
    approval: { title: "查看本地工作区", prompt: "在本地实现快速排序", requests: ["list"] },
    single: { title: "选择快速排序的实现语言", prompt: "在本地创建一个快速排序文件", requests: ["single"] },
    multiple: { title: "确认快速排序的实现方式", prompt: "请先问我几个问题", requests: ["multiple"] },
    answered: { title: "快速排序的实现要求", prompt: "请先问我几个问题", requests: [] },
    skipped: { title: "已跳过的问题", prompt: "请先问我几个问题", requests: [] },
    mixed: { title: "清理临时文件并验证", prompt: "清理临时的 quick_sort.py，再问我下一步怎么验证。", requests: ["remove", "after"] },
    approvals: { title: "逐条确认本地命令", prompt: "先看一下工作区，再检查快速排序文件的语法。", requests: ["list", "check"] },
  };

  /** 多题完成与跳过均复用实际答题后的只读结构。 */
  function receipt(interrupted) {
    const choices = [[language.options[0]], [questions[1].options[0]], questions[2].options.slice(0, 2)];
    return {
      kind: "answers", ended: true, stopped: interrupted,
      rows: questions.map((question, i) => ({
        title: question.title, values: interrupted ? [] : choices[i], skipped: interrupted && i === 2,
      })),
    };
  }

  function scenario(name) {
    const scene = scenarios[name];
    if (!scene) return;
    const blocks = [{ kind: "user", text: scene.prompt }];
    if (name === "answered" || name === "skipped") blocks.push(receipt(name === "skipped"));
    const queue = name === "approval" ? [
      { id: "queued-test", kind: "user", text: "补充一个空数组的测试用例", mode: "followUp", files: [] },
    ] : [];
    return { title: scene.title, queue, blocks, requests: scene.requests, streaming: !!scene.requests.length };
  }

  const queue = [
    ["steer", "顺便检查一下 main.ts 的行数"],
    ["steer", "对照这份日志确认超时发生的时间", ["worker.log"]],
    ["followUp", "整理复现步骤和验证结果"],
    ["steer", "保留原有的错误提示"],
  ];

  function example(count) {
    return {
      streaming: true,
      statusText: "深度思考中… 正在推演帧调度与验证策略",
      queue: queue.slice(0, count).map(([mode, text, files], i) => ({ id: "sample-" + i, kind: "user", mode, text, files })),
      blocks: [
        { kind: "user", text: "帮我排查 Windows 单文件模式下的租约超时，并检查双主题渲染管线切态抖动。" },
        { kind: "text", text: "已定位到租约注册顺序与离屏纹理切态波动，正在按模块收敛状态更新并复测：" },
        { kind: "tool", status: "done", name: "Read", arg: "packages/worker/src/worker-host.ts" },
        { kind: "tool", status: "done", name: "Edit", arg: "renderer/theme/tokens.css", diff: "+18 -6" },
        { kind: "tool", status: "running", name: "Bash", arg: "bun run verify:m1" },
        { kind: "log", title: "复现租约超时并检查启动顺序", duration: "10.4 秒",
          output: "$ bun run verify:m1\nSession lease claim timed out (10000ms)" },
        { kind: "text", streaming: true, text: "租约线程在注册监听之前就收到了初始化消息，导致主进程一直等不到回执。\n\n已调整 `worker-host.ts` 的注册顺序，正在同步双主题着色器参数并校验 `verify:m1` 回归结果" },
      ],
    };
  }
  return { scenario, scenarios, requests, example, command, cwd };
})();
