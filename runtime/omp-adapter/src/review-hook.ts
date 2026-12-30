// This is the full, fixed extension. There is no user-supplied module, template,
// command target or callback. The CLI can bind this same file in isolation.
type ReviewAPI = {
  on(name: "input", callback: (event: { text: string }, context: {
    hasUI: boolean; ui: { notify(text: string, severity: "info"): void };
  }) => { handled: true } | undefined): void;
  on(name: "before_agent_start", callback: (event: { systemPrompt: string[] }) => {
    systemPrompt: string[];
  }): void;
};

export default function review(api: ReviewAPI) {
  api.on("input", ({ text }, context) => {
    if (text !== "/cancel-review" && !text.startsWith("/cancel-review ")) return;
    if (context.hasUI) context.ui.notify("本次审阅已取消", "info");
    return { handled: true };
  });
  api.on("before_agent_start", ({ systemPrompt }) => ({
    systemPrompt: [...systemPrompt, "审阅时只检查用户指定的改动，并说明每项发现的位置、触发条件与后果。"],
  }));
}
