export {};

// A fixed stdin/stdout language server for the isolated project. It parses a
// TypeScript sample received in didOpen; it never opens files or evaluates code.
type Packet = {
  id?: number | string;
  method?: string;
  params?: { textDocument?: { uri?: string; text?: string } };
};

function syntax(text: string) {
  try {
    // Scan syntax without compiling imports or expanding Bun macros.
    if (/\b(?:import|require|export)\b|\\/u.test(text)) throw Error("Imports are disabled for syntax samples");
    new Bun.Transpiler({ loader: "ts", allowBunRuntime: false }).scan(text);
    return [];
  } catch (e) {
    const error = e instanceof AggregateError ? e.errors[0] : e;
    const line = Math.max((error?.position?.line ?? 1) - 1, 0);
    const character = Math.max(error?.position?.column ?? 0, 0);
    const range = { start: { line, character }, end: { line, character: character + 1 } };
    const message = String(error?.message || "Invalid TypeScript").split("\n")[0]!.slice(0, 200);
    return [{ range, message, severity: 1, source: "omp-ts" }];
  }
}

async function diagnostics() {
  const limit = 1024 * 1024;
  const deadline = setTimeout(() => process.exit(1), 20000);
  let document: { uri: string; items: ReturnType<typeof syntax> } | undefined;
  async function handle(packet: Packet) {
    const offered = packet.params?.textDocument;
    if (packet.method === "exit") return false;
    if (packet.method === "textDocument/didOpen") {
      if (typeof offered?.uri !== "string" || !offered.uri.endsWith(".ompdiag") ||
          typeof offered.text !== "string" || offered.text.length > 131072) return false;
      document = { uri: offered.uri, items: syntax(offered.text) };
    }
    if (packet.id === undefined) return true;
    let result: unknown = null;
    if (packet.method === "initialize") {
      result = { capabilities: { textDocumentSync: 1,
        diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false } } };
    } else if (packet.method === "textDocument/diagnostic") {
      if (!document || document.uri !== offered?.uri) return false;
      result = { kind: "full", items: document.items };
    }
    const body = JSON.stringify({ jsonrpc: "2.0", id: packet.id, result });
    await Bun.write(Bun.stdout, "Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body);
    return true;
  }
  try {
    let buffer = Buffer.alloc(0);
    for await (const chunk of Bun.stdin.stream()) {
      if (chunk.byteLength + buffer.length > limit) return;
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const head = buffer.indexOf("\r\n\r\n");
        if (head < 0) break;
        const size = Number(/^Content-Length: *(\d+)/im.exec(buffer.toString("ascii", 0, head))?.[1]);
        if (!Number.isSafeInteger(size) || size < 1 || size > limit) return;
        const end = head + 4 + size;
        if (buffer.length < end) break;
        if (!await handle(JSON.parse(buffer.toString("utf8", head + 4, end)))) return;
        buffer = buffer.subarray(end);
      }
    }
  } finally { clearTimeout(deadline); }
}

await diagnostics();
