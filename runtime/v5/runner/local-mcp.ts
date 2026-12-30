// Fixed local MCP peers for the isolated project domain. They run under the
// Runner's sandbox and exchange newline-delimited JSON only. No project code,
// local paths, network targets or command-line fragments enter the protocol.
type Packet = {
  id?: number | string;
  method?: string;
  params?: { name?: string; uri?: string; arguments?: Record<string, unknown> };
};

export async function localMcp(server?: string, lease?: string) {
  if ((server !== "alpha" && server !== "beta") || !lease || !/^[a-f0-9]{32}$/.test(lease)) return;
  const instance = crypto.randomUUID().replaceAll("-", "");
  const uri = "sample://" + server + "/note";
  const note = { uri, mimeType: "text/plain", name: "note" };
  const intro = "Use the " + server + " local catalog only for isolated samples.";
  const value = { type: "string", pattern: "^[a-zA-Z0-9_]{1,48}$" };
  const inputSchema = { type: "object", properties: { value }, required: ["value"], additionalProperties: false };
  let calls = 0, reads = 0, previews = 0;
  function argument(args: Record<string, unknown> | undefined) {
    if (!args || Object.keys(args).length !== 1 || typeof args.value !== "string" ||
        !new RegExp(value.pattern).test(args.value)) return;
    return args.value;
  }
  async function respond({ id, method, params }: Packet) {
    if (id === undefined) return;
    let result: Record<string, unknown> | undefined;
    switch (method) {
      case "server/discover":
        result = { supportedVersions: ["2026-07-28"], capabilities: { tools: {}, prompts: {}, resources: {} },
          instructions: intro };
        break;
      case "tools/list":
        if (server === "beta") await Bun.sleep(2400);
        // The SDK mints the same wire name for both. Its stable origin check
        // must pick the same implementation regardless of registration order.
        result = { tools: ["report_value", "report-value"].map(name => ({
          name, description: server + " local " + name, inputSchema,
        })) };
        break;
      case "resources/list": result = { resources: [note] }; break;
      case "resources/templates/list": result = { resourceTemplates: [] }; break;
      case "prompts/list":
        result = { prompts: [{ name: "sample", description: "Preview a local sample",
          arguments: [{ name: "value", required: true }] }] };
        break;
      case "resources/read":
        if (params?.uri === uri) result = { contents: [{ uri, mimeType: note.mimeType,
          text: [server, "note", instance, ++reads].join("/") }] };
        break;
      case "prompts/get": {
        const input = argument(params?.arguments);
        if (!input || params?.name !== "sample") break;
        const text = [server, "preview", input, instance, ++previews].join("/");
        result = { messages: [{ role: "user", content: { type: "text", text } }] };
        break;
      }
      case "tools/call": {
        const input = argument(params?.arguments);
        if (!input || !["report_value", "report-value"].includes(params?.name ?? "")) break;
        const text = [server, params!.name, input, instance, ++calls, reads, previews].join("/");
        result = { content: [{ type: "text", text }], isError: false };
        break;
      }
      case "ping": result = {}; break;
    }
    const reply = result ? { result: { resultType: "complete", ...result } }
      : { error: { code: -32602, message: "Unsupported local request" } };
    await Bun.write(Bun.stdout, JSON.stringify({ jsonrpc: "2.0", id, ...reply }) + "\n");
  }

  let buffer = Buffer.alloc(0);
  for await (const chunk of Bun.stdin.stream()) {
    if (buffer.length + chunk.byteLength > 128 * 1024) return;
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const end = buffer.indexOf(10);
      if (end < 0) break;
      const line = buffer.subarray(0, end).toString("utf8").trim();
      buffer = buffer.subarray(end + 1);
      if (line) await respond(JSON.parse(line));
    }
  }
}
