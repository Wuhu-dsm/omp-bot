import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const sentinel = "printf 'OMP_APPROVED\\n' >> approval-sentinel.txt && printf 'sentinel written\\n'";
export const sample = "ONLY_ISOLATED_NOTE_3b07";
export const longDelta = "x".repeat(16_383) + "🐈" + "快".repeat(19_000) + "【首段结束】";
type Message = { role: string; content: unknown };
type Post = { messages: Message[]; model: string; tools?: { function: { name: string } }[] };

/** Only the remote model is simulated. All prompt, tool, storage and process paths are real. */
export class Loopback {
  posts: Post[] = [];
  private draining = false;
  private held = new Map<string, () => void>();
  private http = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 60,
    fetch: async (req: Request) => {
      if (req.method !== "POST") return Response.json({});
      if (!req.url.endsWith("/chat/completions")) return new Response("invalid path", { status: 404 });
      const body = (await req.json()) as Post;
      if (body.model !== "loopback") return new Response("invalid model", { status: 400 });
      this.posts.push(body);
      const last = JSON.stringify(body.messages.findLast((m) => m.role === "user")?.content);
      const tag = last?.match(/V5_[A-Z0-9]+/)?.[0] ?? "OTHER";
      const previous = body.messages.slice(0, -1).findLast((m) =>
        m.role === "user" && JSON.stringify(m.content).includes("记住编号"),
      );
      const memory = JSON.stringify(previous?.content ?? "").match(/记住编号 (A[0-9]{6})/)?.[1];
      const reply = tag === "V5_RECALL" ? "上次的编号是 " + (memory ?? "未提供") : "REPLY_" + tag;
      const shell = /^V5_WRITE[0-9]+$/.test(tag);
      const useTool = (shell || /^V5_READ[0-9]+$/.test(tag)) && body.messages.at(-1)?.role !== "tool";
      const incomplete = tag === "V5_CUTOFF" && this.posts.length === 1;
      const hold = tag.startsWith("V5_HOLD");
      const deferText = tag.startsWith("V5_HOLDPRE");
      const run = this.posts.length;
      return new Response(
        new ReadableStream<Uint8Array>({
          start: (sink) => {
            const chunk = (value: unknown) =>
              sink.enqueue(new TextEncoder().encode("data: " + JSON.stringify(value) + "\n\n"));
            const emit = (delta: unknown, stop: string | null = null) =>
              chunk({
                id: "chatcmpl-" + run,
                object: "chat.completion.chunk",
                model: "loopback",
                created: Math.floor(Date.now() / 1000),
                choices: [{ index: 0, delta, finish_reason: stop }],
                ...(stop ? { usage: { prompt_tokens: 35, completion_tokens: 10, total_tokens: 45 } } : {}),
              });
            const finish = () => {
              try {
                if (deferText) emit({ role: "assistant", content: reply });
                if (!useTool) emit({ content: incomplete ? " PARTIAL_ATTEMPT" : " FINISH_" + tag });
                emit({}, incomplete ? "length" : useTool ? "tool_calls" : "stop");
                sink.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
                sink.close();
              } catch {
                /* cancelled request */
              }
            };
            if (useTool)
              emit({
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: shell ? "call_bash" : "call_read",
                    index: 0,
                    type: "function",
                    function: shell
                      ? {
                          name: "bash",
                          arguments: JSON.stringify({
                            command: tag === "V5_WRITE9" ? sentinel + " && touch extra" : sentinel,
                          }),
                        }
                      : { name: "read", arguments: '{"path":"note.txt"}' },
                  },
                ],
              });
            else if (!deferText) emit({ role: "assistant", content: tag === "V5_HOLDBURST" ? longDelta : reply });
            if (hold && !this.draining) this.held.set(tag, finish);
            else finish();
          },
          cancel: () => {
            this.held.delete(tag);
          },
        }),
        { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } },
      );
    },
  });
  get port() {
    return this.http.port!;
  }
  configure(agent: string, workspace: string) {
    writeFileSync(join(workspace, "note.txt"), sample, { mode: 0o600 });
    writeFileSync(join(agent, "config.yml"), "tools:\n  commands: false\n  approval:\n    bash: prompt\n    read: prompt\n", { mode: 0o600 });
    const model = {
      id: "loopback",
      name: "Local validation",
      reasoning: false,
      input: ["text", "image"],
      contextWindow: 128000,
      maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    const validation = {
      baseUrl: "http://127.0.0.1:" + this.port + "/v1",
      api: "openai-completions",
      auth: "none",
      models: [model],
    };
    writeFileSync(join(agent, "models.yml"), JSON.stringify({ providers: { validation } }), {
      mode: 0o600,
    });
  }
  release(tag: string) {
    this.held.get(tag)?.();
    this.held.delete(tag);
  }
  drain() {
    this.draining = true;
    for (const tag of this.held.keys()) this.release(tag);
  }
  stop() {
    this.drain();
    this.http.stop(true);
  }
}
