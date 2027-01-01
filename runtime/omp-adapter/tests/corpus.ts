// Ground truth comes from the pinned SDK, in an isolated writer separate from the Server.
import { createHash } from "node:crypto";
import { basename, join, relative } from "node:path";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const env = process.env,
  base = realpathSync(env.V5_ROOT!);
const agent = join(base, "agent"),
  sessions = join(agent, "sessions"),
  dir = join(sessions, "v5");
if (
  env.PI_CODING_AGENT_DIR !== agent ||
  env.HOME !== join(base, "home") ||
  realpathSync(process.cwd()) !== join(base, "workspace")
)
  throw Error("isolated_fixture_required");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const sdkRoot = env.V5_SDK_ROOT!;
const load = (path: string) => import(pathToFileURL(join(sdkRoot, "packages", path)).href);
const { SessionManager } = await load("coding-agent/src/index.ts");
const { getBlobsDir, getTranscriptIndexDbPath } = await load("utils/src/dirs.ts");
const fts = await load("coding-agent/src/session/transcript-index.ts");
const { wordQuery } = await load("coding-agent/src/session/search-query.ts");
if (getBlobsDir() !== join(agent, "blobs")) throw Error("unexpected_blob_root");

const rows: { conversation: string; sdk: string; file: string; ids: string[] }[] = [];
let timestamp = 1700000000000;
const create = () => SessionManager.create(process.cwd(), dir);
const text = (text: string) => ({ type: "text", text });
const user = (content: unknown) => ({ role: "user", content, timestamp: timestamp++ });
const answer = (s: string, content?: unknown[]) => ({
  role: "assistant",
  content: content ?? [text(s)],
  api: "openai-completions",
  provider: "validation",
  model: "loopback",
  stopReason: "stop",
  timestamp: timestamp++,
  usage: {
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 2,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});
const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
async function close(conversation: string, mgr: ReturnType<typeof create>) {
  await mgr.flush();
  const file = mgr.getSessionFile();
  rows.push({
    conversation,
    sdk: mgr.getSessionId(),
    file: basename(file),
    ids: mgr.getBranch().map((e: { id: string }) => e.id),
  });
  await mgr.close();
  return SessionManager.open(file, dir, undefined, { throwIfMissing: true, suppressBreadcrumb: true });
}

const shaking = process.argv.includes("shake");
if (process.argv.includes("soft") || shaking) {
  const sdk = await load("coding-agent/src/index.ts");
  const authStorage = await sdk.AuthStorage.create(join(agent, "validation-auth.db"));
  const modelRegistry = new sdk.ModelRegistry(authStorage, join(agent, "models.yml"));
  const model = modelRegistry.find("validation", "loopback");
  const endpoint = model && URL.parse(model.baseUrl);
  if (endpoint?.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || !endpoint.port ||
      endpoint.pathname !== "/v1" || endpoint.username || endpoint.password) throw Error("expected_loopback");
  const manager = create();
  const ids: string[] = [];
  const media = readFileSync(join(sdkRoot, "packages/collab-web/public/og-image.png"));
  const pic = { type: "image", mimeType: "image/png", data: media.toString("base64") };
  const original =
    "initial line\n" +
    "source example\n".repeat(2000) +
    "REDUCED_TOOL_MIDDLE\n" +
    "closing line\n".repeat(2000);
  if (shaking) {
    ids.push(manager.appendMessage(user("ROOT_PROMPT")));
    ids.push(manager.appendMessage(answer("ROOT_REDUCTION")));
    ids.push(manager.appendMessage(user([text("ATTACHMENT_INPUT"), pic])));
    ids.push(
      manager.appendMessage({
        ...answer("", [
          { type: "toolCall", name: "read", id: "fixture_read", arguments: { path: "example" } },
        ]),
        stopReason: "toolUse",
      }),
    );
    ids.push(
      manager.appendMessage({
        role: "toolResult",
        toolCallId: "fixture_read",
        toolName: "read",
        isError: false,
        timestamp: timestamp++,
        content: [text(original), pic],
      }),
    );
    ids.push(manager.appendMessage(answer("TOOL_RECEIVED")));
    for (let j = 0; j < 8; j++) {
      ids.push(manager.appendMessage(user("RECENT_QUESTION_" + j)));
      ids.push(manager.appendMessage(answer("RECENT_RESPONSE_" + j + " synthetic history".repeat(520))));
    }
  } else
    for (let i = 0; i < 48; i++) {
      ids.push(manager.appendMessage(user("PROMPT_" + i + "_START " + "synthetic text ".repeat(360))));
      ids.push(manager.appendMessage(answer("RESPONSE_" + i + "_STOP " + "response ".repeat(280))));
    }
  await manager.flush();
  const { session } = await sdk.createAgentSession({
    cwd: process.cwd(),
    agentDir: agent,
    sessionManager: manager,
    authStorage,
    modelRegistry,
    model,
    agentRegistry: new sdk.AgentRegistry(),
    agentId: "v5-soft",
    bindProcessState: false,
    settings: sdk.Settings.isolated({ "compaction.methodOrder": ["soft"] }),
    cacheWarming: "off",
    disableExtensionDiscovery: true,
    skills: [],
    contextFiles: [],
    promptTemplates: [],
    slashCommands: [],
    enableMCP: false,
    enableLsp: false,
    skipPythonPreflight: true,
    spawns: "",
    toolNames: [],
    restrictToolNames: true,
  });
  if (shaking) {
    const images = await session.shake("images");
    const tools = await session.shake("elide", {
      requireArtifact: true,
      toolResultsOnly: true,
      useSpotlight: false,
    });
    await manager.flush();
    const tip = manager.getLeafId();
    const file = manager.getSessionFile();
    const sdk = manager.getSessionId();
    rows.push({ conversation: "reduced", sdk, file: basename(file), ids });
    await session.dispose();
    const again = await SessionManager.open(file, dir, undefined, {
      throwIfMissing: true,
      suppressBreadcrumb: true,
    });
    const modelView = JSON.stringify(again.buildSessionContext().messages);
    const physical = JSON.stringify(again.buildSessionContext({ transcript: true }).messages);
    const kind = again.getEntry(tip)?.customType;
    await again.close();
    console.log(
      JSON.stringify({
        rows,
        tip,
        kind,
        images: images.imagesDropped,
        removed: tools.toolResultsDropped + (tools.toolResultsCompacted ?? 0),
        mediaHash: digest(media),
        textHash: digest(original),
        modelHasTool: modelView.includes("REDUCED_TOOL_MIDDLE"),
        modelHasImage: modelView.includes(pic.data),
        originalHasTool: physical.includes("REDUCED_TOOL_MIDDLE"),
        originalHasImage: physical.includes(pic.data),
        usedArtifact: !!tools.artifactId,
      }),
    );
    process.exit(0);
  }
  const saved = await session.compact("V5_COMPRESS", { mode: "soft", suppressContinuation: true });
  await manager.flush();
  rows.push({
    conversation: "soft",
    sdk: manager.getSessionId(),
    file: basename(manager.getSessionFile()),
    ids,
  });
  await session.dispose();
  console.log(JSON.stringify({ rows, kept: saved.firstKeptEntryId, summary: saved.summary }));
  process.exit(0);
}

const compact = create();
compact.appendMessage(user("BEFORE_ARCHIVE NeedleProbe 中文，重复"));
compact.appendMessage(answer("OLD_ANSWER"));
const kept = compact.appendMessage(user("KEPT_USER needleprobe Café"));
compact.appendMessage(answer("KEPT_REPLY"));
compact.appendCompaction("SUMMARY_MARK 归档概要", "简要", kept, 12000);
compact.appendMessage(user("AFTER_ARCHIVE 中文"));
compact.appendMessage(answer("AFTER_REPLY"));
const reloaded = await close("compact", compact);
const context = JSON.stringify(reloaded.buildSessionContext().messages);
const transcript = JSON.stringify(reloaded.buildSessionContext({ transcript: true }).messages);
await reloaded.close();

const reset = create();
reset.appendMessage(user("EARLY_MARK 中文"));
reset.appendMessage(answer("NEEDLEPROBE early"));
reset.appendResetBoundary();
reset.appendMessage(user("RESET_KEPT"));
reset.appendMessage(answer("RESET_NEW"));
const resetReader = await close("reset", reset);
const resetContext = JSON.stringify(resetReader.buildSessionContext().messages);
await resetReader.close();

const rich = create();
const inline = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const png = readFileSync(join(sdkRoot, "packages/collab-web/public/og-image.png"));
const pcm = Buffer.alloc(144000);
const image = (b: Buffer) => ({ type: "image", mimeType: "image/png", data: b.toString("base64") });
const sound = {
  type: "audio",
  mimeType: "audio/pcm",
  data: pcm.toString("base64"),
  format: { type: "pcm", sampleRate: 24000 },
};
const fork = rich.appendMessage(user("RICH_BEGIN"));
const media = rich.appendMessage(user([text("ATTACHED_MARK 重复"), image(inline), image(png), sound]));
const call = rich.appendMessage({
  ...answer("", [
    { type: "thinking", thinking: "HIDDEN_NOTE" },
    { type: "toolCall", id: "call_fixture", name: "read", arguments: { path: "ARG_MARK" } },
  ]),
  stopReason: "toolUse",
});
const chunks = Array.from({ length: 5 }, (_, i) => "段" + i + " " + "汉字🌿".repeat(12000) + "_END_" + i);
const result = rich.appendMessage({
  role: "toolResult",
  toolCallId: "call_fixture",
  toolName: "read",
  isError: false,
  timestamp: timestamp++,
  content: [...chunks.map(text), image(png)],
  details: { internal: "HIDDEN_NOTE" },
});
rich.appendMessage(answer("RESULT_MARK [a.*] 中文 repeated repeated"));
rich.appendCustomMessageEntry("fixture", "PUBLIC_CUSTOM", true);
rich.appendCustomMessageEntry("internal", "HIDDEN_NOTE", false);
rich.appendCustomEntry("fixture", { internal: "HIDDEN_NOTE" });
const side = rich.appendMessageToBranch(answer("SIDE_ONLY"), fork);
const richReader = await close("rich", rich);
const decoded = richReader.getEntry(media).message.content;
const blobs = [inline, png, pcm].map((b, i) => {
  if (decoded[i + 1].data !== b.toString("base64")) throw Error("SDK media mismatch");
  return { size: b.length, hash: digest(b) };
});
await richReader.close();

const artifact = create();
artifact.appendMessage(user("STORED_MATERIAL"));
artifact.appendMessage({
  ...answer("", [{ type: "toolCall", name: "read", id: "call_spill", arguments: {} }]),
  stopReason: "toolUse",
});
await artifact.flush();
const spill = "artifact 中文🌿 ".repeat(16384) + "FINAL_SPILL_CONTENT";
const spillId = await artifact.saveArtifact(spill);
const spillPath = await artifact.getArtifactPath(spillId);
if (!spillId || !spillPath || readFileSync(spillPath, "utf8") !== spill) throw Error("unexpected_spill");
const spillFile = relative(dir, spillPath);
if (spillFile.startsWith("..")) throw Error("unexpected_spill_path");
const spillEntry = artifact.appendMessage({
  role: "toolResult",
  toolCallId: "call_spill",
  toolName: "read",
  content: [text("Short output")],
  isError: false,
  timestamp: timestamp++,
  details: { meta: { truncation: { artifactId: spillId } } },
});
artifact.appendMessage(answer("SPILL_DONE"));
artifact.appendMessage({
  role: "fileMention",
  timestamp: timestamp++,
  files: [
    { path: "/NOT_A_REAL_SOURCE/document.txt", content: "MENTION_BODY", image: image(inline) },
    {
      path: "/NOT_A_REAL_SOURCE/video.mp4",
      content: "",
      video: {
        type: "video",
        videoId: "local",
        sourcePath: "/NOT_A_REAL_SOURCE/video.mp4",
        mimeType: "video/mp4",
        preview: image(inline),
      },
    },
  ],
});
artifact.appendMessage({
  role: "bashExecution",
  command: "fixture",
  output: "COMMAND_CAPTURE",
  exitCode: 0,
  cancelled: false,
  truncated: false,
  timestamp: timestamp++,
  images: [image(png)],
});
artifact.appendMessage({
  role: "pythonExecution",
  code: "fixture",
  output: "PY_CAPTURE",
  exitCode: 1,
  cancelled: false,
  truncated: true,
  timestamp: timestamp++,
});
artifact.appendMessage({
  role: "custom",
  content: "PUBLIC_LEGACY",
  display: true,
  customType: "fixture",
  timestamp: timestamp++,
});
artifact.appendMessage({
  role: "hookMessage",
  content: "HIDDEN_NOTE",
  display: false,
  customType: "hidden",
  timestamp: timestamp++,
});
const archived = await close("artifact", artifact);
await archived.close();

const sync = await fts.syncTranscriptIndex({ sessionsRoot: sessions });
const ids = rows.map((r) => r.sdk);
const index = (query: string) =>
  fts
    .transcriptMatches(wordQuery(query), ids, 100)
    .map(
      (hit: { sessionId: string; role: string }) =>
        rows.find((r) => r.sdk === hit.sessionId)!.conversation + "/" + hit.role,
    )
    .sort();
const hits = index("needleprobe"),
  omitted = index("END_4"),
  inactive = index("SIDE_ONLY");
fts.closeTranscriptIndex();
const indexFile = relative(agent, getTranscriptIndexDbPath());
if (!indexFile || indexFile.startsWith("..")) throw Error("unexpected_index_directory");
console.log(
  JSON.stringify({
    rows,
    context,
    transcript,
    resetContext,
    kept,
    media,
    call,
    result,
    side,
    blobs,
    textHash: digest(chunks.join("\n")),
    spillHash: digest(spill),
    spillFile,
    spillEntry,
    sync,
    hits,
    omitted,
    inactive,
    indexFile,
  }),
);
