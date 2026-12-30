import { diagnosticUnavailable } from "./tool-events.ts";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath, readdir } from "node:fs/promises";
import { join } from "node:path";
import { current, stamp } from "./journal.ts";
import { displayPrompt, promptChips } from "./prompt-chips.ts";

/** Keep bounded previews decodable by Swift when the cut crosses a surrogate pair. */
export function prefix(value: string, limit: number) {
  const last = value.charCodeAt(limit - 1);
  return value.slice(0, value.length > limit && last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit);
}

export type Row = {
  type: string;
  id: string;
  customType?: string;
  attribution?: string;
  details?: { prompt?: unknown };
  data?: unknown;
  summary?: string;
  firstKeptEntryId?: string;
  display?: boolean;
  content?: unknown;
  message?: {
    role: string;
    content?: unknown;
    stopReason?: string;
    richText?: unknown; ompBotPromptChips?: unknown;
    toolName?: string;
    toolCallId?: string;
    isError?: boolean;
    display?: boolean;
    details?: { meta?: { truncation?: { artifactId?: string } }; action?: string; serverName?: string };
    command?: string;
    code?: string;
    output?: string;
    exitCode?: number;
    cancelled?: boolean;
    truncated?: boolean;
    images?: unknown[];
    files?: {
      path: string;
      content?: string;
      skippedReason?: string;
      image?: unknown;
      audio?: unknown;
      video?: unknown;
    }[];
  };
};
type Attachment = { type: "image" | "audio" | "artifact"; mimeType: string; data: string };
type Part =
  | { type: "text"; text: string }
  | { type: "toolCall"; id: string; name: string; arguments: unknown }
  | { type: "attachment"; index: number; media: Attachment["type"]; mimeType: string }
  | { type: "video"; hasPreview: boolean; originalStored: false }
  | { type: "unsupported" };

// The pinned SDK journals model-only edits as custom entries. Treating them as
// decorative metadata rewinds the model view when restoring an inactive branch.
// Only expose a navigable boundary. No operation or saved text crosses the wire.
export function isReduction(row: Row) {
  if (row.type !== "custom" || row.customType !== "shake-delta-v1") return false;
  const data = row.data as { at?: number; ops?: unknown } | undefined;
  return (
    typeof data?.at === "number" &&
    data.at >= 0 &&
    Array.isArray(data.ops) &&
    data.ops.length > 0 &&
    data.ops.every((op) => typeof op?.entryId === "string" && typeof op?.kind === "string")
  );
}

export function canSelect(r: Row) {
  return (
    r.type === "compaction" ||
    isReduction(r) ||
    (r.type === "message" && r.message?.role === "assistant" && r.message.stopReason === "stop")
  );
}

export function publicSummary(content: unknown) {
  if (!Array.isArray(content)) return;
  return content
    .filter((p) => p?.type === "thinking" && p.summary === true && typeof p.thinking === "string")
    .map((p) => p.thinking).join("\n") || undefined;
}

function category(role: string, tool?: string, args?: unknown) {
  if (!tool && (role === "assistant" || role === "user")) return "MarkdownText";
  const key = (tool ?? role).trim().toLowerCase();
  if (key === "lsp") {
    const action = args && typeof args === "object" && "action" in args ? String(args.action).trim().toLowerCase() : "";
    return /^(rename|code_?action|apply_?edit|format|formatting|refactor)$/.test(action) ? "FileEdit" : "FileRead";
  }
  if (/^(think|thinking)$/.test(key)) return "Thinking";
  if (/^(read|glob|grep|search|find|ast_grep|context_notes|filemention)$/.test(key)) return "FileRead";
  if (/^(edit|write|ast_edit|checkpoint|rewind)$/.test(key)) return "FileEdit";
  if (/^(bash|bashexecution|pythonexecution|eval|debug|security_scan|browser|computer|archive|commit|dsm|ratchet)$/.test(key)) return "ShellExec";
  if (/^(web_search|github|gitlab|video_read)$/.test(key)) return "WebAndSearch";
  if (/^(task|wait|todo|ask|goal|yield|resolve|reject|propose|new_context|vibe_.+)$/.test(key)) return "AgentAndPlan";
  return "MemoryAndMeta";
}

// User skills persist as custom entries. The SDK stores the visible,
// masked draft separately from the model-only skill body and file path.
export function skillDraft(row: Row) {
  if (row.type !== "custom_message" || row.customType !== "skill-prompt" || row.attribution !== "user" ||
      !row.display || typeof row.details?.prompt !== "string") return;
  const images = Array.isArray(row.content) ? row.content.filter(block => block?.type === "image") : [];
  return { role: "user", content: [{ type: "text", text: row.details.prompt }, ...images] };
}

export function display(row: Row) {
  const attachments: Attachment[] = [];
  const parts: Part[] = [];
  const msg: Row["message"] = row.type === "message" ? row.message : skillDraft(row);
  let content: unknown, role: string;
  if (msg && ["assistant", "user", "toolResult"].includes(msg.role)) {
    role = msg.role;
    content = msg.content;
  } else if (msg && (msg.role === "custom" || msg.role === "hookMessage") && msg.display === true) {
    role = "custom";
    content = msg.content;
  } else if (msg && (msg.role === "bashExecution" || msg.role === "pythonExecution")) {
    role = msg.role;
    content = [
      { type: "text", text: msg.command ?? msg.code ?? "" },
      { type: "text", text: msg.output ?? "" },
      ...(msg.images ?? []),
    ];
  } else if (msg?.role === "fileMention") {
    role = "fileMention";
    content = msg.files?.flatMap((file) => [
      { type: "text", text: file.path.split(/[\\/]/).pop() ?? "" },
      { type: "text", text: file.content ?? file.skippedReason ?? "" },
      ...[file.image, file.audio, file.video].filter(Boolean),
    ]);
  } else if (row.type === "custom_message" && row.customType !== "skill-prompt" && row.display === true) {
    role = "custom";
    content = row.content;
  } else if (row.type === "compaction" || (row.type === "branch_summary" && row.summary)) {
    role = row.type;
    content = row.summary;
  } else if (isReduction(row)) {
    role = "contextReduction";
  } else if (row.type === "reset_boundary") {
    role = "reset";
  } else return;

  const addText = (text: string) => parts.push({
    type: "text", text: role === "user" && !parts.length ? displayPrompt(text, msg) : text,
  });
  const attach = (type: Attachment["type"], mimeType: string, data: string) => {
    parts.push({ type: "attachment", index: attachments.length, media: type, mimeType });
    attachments.push({ type, data, mimeType });
  };
  if (typeof content === "string") addText(content);
  else if (Array.isArray(content)) {
    for (const item of content) {
      if (item?.type === "text" && typeof item.text === "string") addText(item.text);
      else if (item?.type === "toolCall" && typeof item.name === "string" && typeof item.id === "string") {
        parts.push({ type: "toolCall", id: item.id, name: item.name, arguments: item.arguments });
      } else if ((item?.type === "image" || item?.type === "audio") && typeof item.data === "string") {
        const { type, data } = item;
        const mimeType = typeof item.mimeType === "string" ? item.mimeType : "application/octet-stream";
        attach(type, mimeType, data);
      } else if (item?.type === "video") {
        const preview = item.preview;
        const hasPreview = preview?.type === "image" && typeof preview.data === "string";
        parts.push({ type: "video", hasPreview, originalStored: false });
        if (hasPreview) attach("image", preview.mimeType ?? "image/png", preview.data);
      } else if (item?.type !== "thinking" && item?.type !== "redactedThinking") {
        parts.push({ type: "unsupported" });
      }
    }
  }
  // Spill IDs only come from the SDK tool record. Neither a string in output nor
  // an arbitrary local:// or file path supplied by a peer is a read capability.
  const spill = role === "toolResult" ? msg?.details?.meta?.truncation?.artifactId : undefined;
  if (typeof spill === "string") attach("artifact", "text/plain", spill);
  const text = parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
  const call = parts.find((p) => p.type === "toolCall");
  const thinking = role === "assistant" ? publicSummary(content) : undefined;
  const detail = {
    category: thinking && !text && !call ? "Thinking" : category(role, call?.name ?? msg?.toolName, call?.arguments),
    ...(thinking && { thinking }),
    ...(role === "user" ? { chips: promptChips(msg?.ompBotPromptChips, text.length) } : {}),
    id: row.id,
    role,
    text,
    parts,
    canSelect: canSelect(row),
    ...(row.type === "compaction" ? { firstKeptEntryId: row.firstKeptEntryId } : {}),
    ...(role === "toolResult"
      ? {
          tool: {
            name: msg!.toolName,
            call: msg!.toolCallId,
            isError: msg!.isError === true,
            ...(diagnosticUnavailable(msg!.toolName, msg!.details) && { unavailable: true }),
          },
        }
      : {}),
    ...(role === "bashExecution" || role === "pythonExecution"
      ? {
          execution: { exitCode: msg!.exitCode, cancelled: msg!.cancelled, truncated: msg!.truncated },
        }
      : {}),
    ...(role === "assistant" ? { stop: msg!.stopReason } : {}),
  };
  return { detail, attachments };
}

export type Detail = NonNullable<ReturnType<typeof display>>["detail"];
export const fold = (s: string) => s.normalize("NFC").toLowerCase();

export function matches(item: Detail, query: string) {
  if (!query || fold(item.text).includes(query)) return true;
  if (item.tool?.name && fold(item.tool.name).includes(query)) return true;
  return item.parts.some(
    (p) => p.type === "toolCall" && fold(p.name + "\n" + JSON.stringify(p.arguments)).includes(query),
  );
}

export const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

// Large public records and media have a separate byte cursor. Byte slices are base64 on
// the wire so a frame can end in the middle of any UTF-8 code point without loss.
export function sliceBytes(bytes: Buffer, offset: number, mimeType: string) {
  if (offset >= bytes.length || offset < 0 || !Number.isSafeInteger(offset)) throw Error("bad_offset");
  const end = Math.min(offset + 128 * 1024, bytes.length);
  return {
    offset,
    total: bytes.length,
    next: end < bytes.length ? end : null,
    mimeType,
    sha256: digest(bytes),
    data: bytes.toString("base64", offset, end),
  };
}

const spillId = /^(?:0|[1-9][0-9]{0,15})$/;
const spillDirectory = (journal: string) => join(journal.slice(0, -".jsonl".length), "local");

// The journal can stay unchanged while an external log is replaced. Only use
// metadata of SDK-numbered logs as a conservative search invalidation signal.
// Opening content still requires a reference from the selected SDK record.
export async function spillVersion(journal: string) {
  const dir = spillDirectory(journal);
  try {
    const info = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (!info) return null;
    if (!info.isDirectory() || (await realpath(dir)) !== dir) throw Error();
    const hash = createHash("sha256");
    const names = (await readdir(dir))
      .filter((name) => name.endsWith(".log") && spillId.test(name.slice(0, -4)))
      .sort();
    for (let i = 0; i < names.length; i += 16) {
      const slice = names.slice(i, i + 16);
      const entries = await Promise.all(
        slice.map(async (name) => [name, stamp(await lstat(join(dir, name), { bigint: true }))]),
      );
      hash.update(JSON.stringify(entries));
    }
    return hash.digest("hex");
  } catch {
    throw Error("attachment_unavailable");
  }
}

export async function contentBytes(agent: string, journal: string, ref: Attachment) {
  let bytes: Buffer;
  const hash = /^blob:sha256:([a-f0-9]{64})$/.exec(ref.data)?.[1];
  const spill = ref.type === "artifact";
  if (spill && !spillId.test(ref.data)) throw Error("attachment_unavailable");
  if (hash || spill) {
    const dir = spill ? spillDirectory(journal) : join(agent, "blobs");
    const path = join(dir, spill ? ref.data + ".log" : hash!);
    try {
      if ((await realpath(dir)) !== dir) throw Error("unexpected_directory");
      const before = current(path);
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const st = await file.stat({ bigint: true });
        if (stamp(st) !== before || st.size > 32n * 1024n * 1024n) throw Error("unexpected_size");
        bytes = await file.readFile();
        if (current(path) !== before || (hash && digest(bytes) !== hash)) throw Error("corrupt_blob");
      } finally {
        await file.close();
      }
    } catch {
      throw Error("attachment_unavailable");
    }
  } else {
    bytes = Buffer.from(ref.data, "base64");
    if (!bytes.length || bytes.toString("base64") !== ref.data) throw Error("attachment_unavailable");
  }
  if (ref.mimeType.length > 128 || /[\r\n]/.test(ref.mimeType)) throw Error("attachment_unavailable");
  return bytes;
}
