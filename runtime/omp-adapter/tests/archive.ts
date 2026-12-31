// Construct synthetic histories using the pinned writer, without opening an AgentSession.
import { basename, join } from "node:path";
import { mkdirSync, statSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
const env = process.env;
const base = realpathSync(env.V5_ROOT!);
const agent = join(base, "agent"),
  directory = join(agent, "sessions", "v5");
if (
  env.PI_CODING_AGENT_DIR !== agent ||
  env.HOME !== join(base, "home") ||
  realpathSync(process.cwd()) !== join(base, "workspace")
)
  throw Error("isolated_fixture_required");
mkdirSync(directory, { recursive: true, mode: 0o700 });
const entry = join(env.V5_SDK_ROOT!, "packages/coding-agent/src/index.ts");
const { SessionManager } = await import(pathToFileURL(entry).href);
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
const bound = [];
const dashboard = process.argv.includes("dashboard");
const windowCase = process.argv.includes("window");
const cold = process.argv.includes("cold");
const padded = process.argv.includes("padded");
for (const n of padded ? [100] : [100, 1000, 10000]) {
  const manager = SessionManager.create(process.cwd(), directory);
  if (padded) {
    // Upstream bounds an individual custom string. Keep each fixture below that limit.
    for (let i = 0; i < 3; i++) manager.appendCustomEntry("fixture", { padding: "x".repeat(384 * 1024) });
  }
  for (let i = 0; i < n; i++) {
    let text = "line-" + n + "-" + i + " " + "本机历史记录 ".repeat(15);
    if (windowCase && n === 100 && i === 52) text += "长文".repeat(9000) + "完整尾部";
    const summary = windowCase && n === 100 && i === 99
      ? [{ type: "thinking", thinking: "可见摘要", summary: true }, { type: "thinking", thinking: "PRIVATE_STEP" }]
      : [];
    const back = n === 100 ? [1, 1, 2, 3][(i - 1) / 2] : n === 1000 && i === 1 ? 31 : undefined;
    const day = new Date();
    day.setHours(12, 0, 0, 0);
    const timestamp = dashboard && back !== undefined ? day.setDate(day.getDate() - back) : 1700000000000 + i;
    manager.appendMessage(
      i % 2 === 0
        ? { role: "user", content: text, timestamp }
        : {
            role: "assistant",
            content: [...summary, { type: "text", text }],
            api: "openai-completions",
            provider: "validation",
            model: dashboard && n === 1000 ? "second" : "loopback",
            stopReason: "stop",
            timestamp,
            usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
              cost: dashboard && back !== undefined ? { ...cost, total: 0.25 } : cost },
          },
    );
  }
  await manager.flush();
  const path = manager.getSessionFile(),
    sdk = manager.getSessionId();
  const truth = cold && n === 10000 ? manager.getBranch().filter((r: { type: string }) => r.type === "message")
    .map(({ id, message }: {id: string; message: { role: string; content: string | {text: string}[] }}) =>
      [id, message.role, typeof message.content === "string" ? message.content : message.content[0]!.text]) : undefined;
  await manager.close();
  bound.push({ count: n, sdk, file: basename(path), bytes: statSync(path).size, truth });
}
console.log(JSON.stringify(bound));
