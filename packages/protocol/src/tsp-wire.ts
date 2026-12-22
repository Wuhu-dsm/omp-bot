import { z } from "zod";

export const TSP_VERSION = 1 as const;
export const TSP_APC_ID = "tsp" as const;
export const TSP_OSC_CODE = 877 as const;
export const TSP_DEFAULT_APC_LIMIT = 65_536;
export const TSP_DEFAULT_CREDITS = 2;

export const TSP_KINDS = [
  "col",
  "row",
  "card",
  "section",
  "rule",
  "spacer",
  "text",
  "md",
  "code",
  "diff",
  "ansi",
  "math",
  "image",
  "media",
  "web",
  "attachment",
  "kv",
  "table",
  "tree",
  "json",
  "badge",
  "kbd",
  "icon",
  "spinner",
  "shimmer",
  "elapsed",
  "progress",
  "rate",
  "list",
  "item",
  "tabs",
  "editor",
  "input",
  "button",
  "buttons",
  "menu",
  "doc",
  "status",
  "seg",
  "overlay",
  "toast",
  "rows",
  "picker",
  "prefs",
  "tool",
  "checklist",
  "agent",
  "chart",
  "meter",
  "effort",
  "shell",
  "el",
] as const;

export type TspKind = (typeof TSP_KINDS)[number];

export const TSP_REGION_IDS = {
  main: "main",
  dock: "dock",
  layer: "layer",
} as const;

export type TspRegionId = (typeof TSP_REGION_IDS)[keyof typeof TSP_REGION_IDS];

export const TSP_TEXT_KINDS = [
  "text",
  "md",
  "code",
  "ansi",
  "math",
  "editor",
  "input",
  "shimmer",
  "doc",
] as const;

export type TspTextKind = (typeof TSP_TEXT_KINDS)[number];

export const TSP_STANDARD_FEATURES = [
  "blobs",
  "send",
  "edit",
  "undo",
  "adopt",
  "styles",
  "scroll",
] as const;

export type TspServerVerb = "q" | "o" | "f" | "b" | "s" | "x" | "t";
export type TspClientVerb = "r" | "e";
export type TspVerb = TspServerVerb | TspClientVerb;
export type TspFraming = "apc" | "osc877";

export type TspScrollBy =
  | "line-up"
  | "line-down"
  | "page-up"
  | "page-down"
  | "start"
  | "end";

export interface TspNode {
  readonly id: string;
  readonly k: TspKind;
  readonly p?: Readonly<Record<string, unknown>>;
  readonly c?: readonly TspNode[];
}

export type TspOp =
  | readonly [op: "add", id: string, parent: string, before: string | null, node: TspNode]
  | readonly [op: "set", id: string, props: Readonly<Record<string, unknown>>]
  | readonly [op: "text", id: string, mode: "append" | "replace", text: string]
  | readonly [op: "splice", id: string, at: number, del: number, text: string]
  | readonly [op: "move", id: string, parent: string, before: string | null]
  | readonly [op: "del", id: string]
  | readonly [op: "settle", id: string]
  | readonly [op: "focus", id: string | null]
  | readonly [op: "reveal", id: string, where: "start" | "end" | "nearest"]
  | readonly [op: "scroll", id: string, by: TspScrollBy]
  | readonly [op: "suspend"]
  | readonly [op: "resume"];

export interface TspFrame {
  readonly sf: string;
  readonly s: number;
  readonly ops: readonly TspOp[];
}

export interface TspOpen {
  readonly id: string;
  readonly mode: "inline" | "screen";
  readonly title?: string;
  readonly role?: string;
  readonly adopt?: boolean;
  readonly inline?: boolean;
}

export interface TspClose {
  readonly id: string;
  readonly keep: boolean;
}

export interface TspStylesheet {
  readonly sf?: string;
  readonly name: string;
  readonly css: string | null;
}

export type TspQuery =
  | {
      readonly q: "hello";
      readonly v: readonly number[];
      readonly app: string;
      readonly ver?: string;
      readonly features?: readonly string[];
    }
  | { readonly q: "blobs"; readonly ids: readonly string[] }
  | { readonly q: "live-offer"; readonly call: string; readonly endpoint: string }
  | { readonly q: "live-answer"; readonly call: string; readonly sdp: string }
  | { readonly q: "live-mute"; readonly call: string; readonly muted: boolean }
  | { readonly q: "live-close"; readonly call: string };

export interface TspAudioEndpoint {
  readonly id: string;
  readonly label: string;
}

export interface TspCellSize {
  readonly w: number;
  readonly h: number;
}

export type TspReply =
  | {
      readonly r: "hello";
      readonly v: number;
      readonly term: string;
      readonly ver?: string;
      readonly kinds: readonly string[];
      readonly features?: readonly string[];
      readonly apc?: number;
      readonly credits?: number;
      readonly cols?: number;
      readonly cell?: TspCellSize;
      readonly dark?: boolean;
      readonly reduceMotion?: boolean;
      readonly hour12?: boolean;
    }
  | { readonly r: "blobs"; readonly have: readonly string[] }
  | { readonly r: "live-offer"; readonly call: string; readonly sdp?: string; readonly error?: string }
  | { readonly r: "live-answer"; readonly call: string; readonly error?: string }
  | { readonly r: "live-mute"; readonly call: string; readonly error?: string }
  | { readonly r: "live-close"; readonly call: string };

export type TspHelloReply = Extract<TspReply, { readonly r: "hello" }>;

export interface TspPicture {
  readonly mime: "image/png" | "image/jpeg";
  readonly data: string;
  readonly w: number;
  readonly h: number;
}

export type TspEvent =
  | { readonly ev: "ack"; readonly sf: string; readonly s: number }
  | {
      readonly ev: "resize";
      readonly sf?: string;
      readonly cols: number;
      readonly cell?: TspCellSize;
      readonly visible?: boolean;
    }
  | { readonly ev: "theme"; readonly dark: boolean }
  | { readonly ev: "motion"; readonly reduce: boolean }
  | { readonly ev: "features"; readonly features: readonly string[] }
  | { readonly ev: "visible"; readonly sf?: string; readonly visible: boolean }
  | { readonly ev: "checkout"; readonly sf?: string; readonly shown: boolean }
  | {
      readonly ev: "audio-endpoints";
      readonly endpoints: readonly TspAudioEndpoint[];
      readonly active?: string;
    }
  | { readonly ev: "live-levels"; readonly call: string; readonly input: number; readonly output: number }
  | { readonly ev: "live-ended"; readonly call: string; readonly error?: string }
  | { readonly ev: "toggle"; readonly sf: string; readonly id: string; readonly key?: string; readonly collapsed: boolean }
  | { readonly ev: "toggle"; readonly sf: string; readonly id: string; readonly open: boolean; readonly item?: string }
  | { readonly ev: "select"; readonly sf: string; readonly id: string; readonly item: string }
  | { readonly ev: "activate"; readonly sf: string; readonly id: string; readonly item: string }
  | { readonly ev: "range"; readonly sf: string; readonly id: string; readonly from: number; readonly to: number }
  | {
      readonly ev: "action";
      readonly sf: string;
      readonly id: string;
      readonly act: string;
      readonly value?: string;
      readonly mods?: readonly string[];
      readonly checked?: boolean;
    }
  | {
      readonly ev: "change";
      readonly sf: string;
      readonly id: string;
      readonly item: string;
      readonly value: boolean | number | string | readonly string[] | null;
    }
  | { readonly ev: "change"; readonly sf: string; readonly id: string; readonly value: TspPicture }
  | { readonly ev: "change"; readonly sf: string; readonly id: string; readonly value: string }
  | { readonly ev: "change"; readonly sf: string; readonly id: string; readonly text: string }
  | {
      readonly ev: "comment";
      readonly sf: string;
      readonly id: string;
      readonly quote: string;
      readonly at: number;
      readonly note: string;
    }
  | { readonly ev: "comment"; readonly sf: string; readonly id: string; readonly comment: string; readonly note: string }
  | { readonly ev: "uncomment"; readonly sf: string; readonly id: string; readonly comment: string }
  | { readonly ev: "editing"; readonly sf: string; readonly id: string; readonly on: boolean }
  | {
      readonly ev: "edit";
      readonly sf: string;
      readonly id: string;
      readonly from: number;
      readonly to: number;
      readonly text: string;
      readonly cursor: number;
      readonly len: number;
    }
  | { readonly ev: "undo"; readonly sf: string; readonly id: string }
  | { readonly ev: "send"; readonly sf: string; readonly id: string; readonly text: string }
  | { readonly ev: "hold"; readonly sf: string; readonly id: string; readonly key: string; readonly on: boolean }
  | { readonly ev: "focus"; readonly sf: string; readonly id: string }
  | { readonly ev: "error"; readonly sf?: string; readonly s?: number; readonly op?: number; readonly msg: string }
  | { readonly ev: "gone"; readonly sf?: string; readonly ids: readonly string[] };

export interface TspBlobMessage {
  readonly id: string;
  readonly mime: string;
  readonly dataBase64: string;
}

export type TspServerMessage =
  | { readonly verb: "q"; readonly payload: TspQuery }
  | { readonly verb: "o"; readonly payload: TspOpen }
  | { readonly verb: "f"; readonly payload: TspFrame }
  | { readonly verb: "b"; readonly payload: TspBlobMessage }
  | { readonly verb: "s"; readonly payload: TspStylesheet }
  | { readonly verb: "x"; readonly payload: TspClose }
  | { readonly verb: "t"; readonly payload: Readonly<Record<string, unknown>> };

export type TspClientMessage =
  | { readonly verb: "r"; readonly payload: TspReply }
  | { readonly verb: "e"; readonly payload: TspEvent };

export type TspMessage = TspServerMessage | TspClientMessage;

export interface RawTspMessage {
  readonly verb: string;
  readonly params: Readonly<Record<string, string>>;
  readonly body: string;
}

export type TspMalformedReason =
  | "invalid-header"
  | "invalid-json"
  | "invalid-message"
  | "chunk-limit-exceeded"
  | "chunk-bytes-exceeded"
  | "sequence-bytes-exceeded"
  | "chunk-verb-mismatch";

export type TspDecodeOutput =
  | {
      readonly kind: "message";
      readonly framing: TspFraming;
      readonly message: TspMessage;
      readonly raw: RawTspMessage;
    }
  | {
      readonly kind: "unknown";
      readonly framing: TspFraming;
      readonly raw: RawTspMessage;
    }
  | {
      readonly kind: "malformed";
      readonly framing?: TspFraming;
      readonly reason: TspMalformedReason;
      readonly detail: string;
      readonly raw?: RawTspMessage;
    };

export interface TspHelloReplyOptions {
  readonly term?: string;
  readonly ver?: string;
  readonly kinds?: readonly string[];
  readonly features?: readonly string[];
  readonly apc?: number;
  readonly credits?: number;
  readonly cols?: number;
  readonly cell?: TspCellSize;
  readonly dark?: boolean;
  readonly reduceMotion?: boolean;
  readonly hour12?: boolean;
}

export interface TspStreamDecoderOptions {
  readonly maxPendingChunks?: number;
  readonly maxPendingBytes?: number;
  readonly maxSequenceBytes?: number;
}

interface Utf8EncoderLike {
  encode(input?: string): Uint8Array;
}

interface Utf8DecoderLike {
  decode(input?: Uint8Array, options?: { readonly stream?: boolean }): string;
}

interface TextCodecGlobals {
  readonly TextEncoder: new () => Utf8EncoderLike;
  readonly TextDecoder: new (
    label?: string,
    options?: { readonly fatal?: boolean; readonly ignoreBOM?: boolean },
  ) => Utf8DecoderLike;
}

const textCodecs = globalThis as unknown as TextCodecGlobals;
const utf8Encoder = new textCodecs.TextEncoder();
const utf8StatelessDecoder = new textCodecs.TextDecoder("utf-8", { fatal: false });

export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export const TspKindSchema = z.enum(TSP_KINDS);

export const TspScrollBySchema = z.enum([
  "line-up",
  "line-down",
  "page-up",
  "page-down",
  "start",
  "end",
]);

const NonEmptyString = z.string().min(1);
const FiniteNumber = z.number().finite();

export const TspNodeSchema: z.ZodType<TspNode> = z.lazy(() =>
  z.looseObject({
    id: NonEmptyString,
    k: TspKindSchema,
    p: z.record(z.string(), z.unknown()).optional(),
    c: z.array(TspNodeSchema).optional(),
  }),
);

export const TspOpSchema: z.ZodType<TspOp> = z.union([
  z.tuple([z.literal("add"), NonEmptyString, NonEmptyString, NonEmptyString.nullable(), TspNodeSchema]),
  z.tuple([z.literal("set"), NonEmptyString, z.record(z.string(), z.unknown())]),
  z.tuple([z.literal("text"), NonEmptyString, z.enum(["append", "replace"]), z.string()]),
  z.tuple([z.literal("splice"), NonEmptyString, z.number().int().nonnegative(), z.number().int().nonnegative(), z.string()]),
  z.tuple([z.literal("move"), NonEmptyString, NonEmptyString, NonEmptyString.nullable()]),
  z.tuple([z.literal("del"), NonEmptyString]),
  z.tuple([z.literal("settle"), NonEmptyString]),
  z.tuple([z.literal("focus"), NonEmptyString.nullable()]),
  z.tuple([z.literal("reveal"), NonEmptyString, z.enum(["start", "end", "nearest"])]),
  z.tuple([z.literal("scroll"), NonEmptyString, TspScrollBySchema]),
  z.tuple([z.literal("suspend")]),
  z.tuple([z.literal("resume")]),
]);

export const TspFrameSchema: z.ZodType<TspFrame> = z.looseObject({
  sf: NonEmptyString,
  s: z.number().int().positive(),
  ops: z.array(TspOpSchema),
});

export const TspOpenSchema: z.ZodType<TspOpen> = z.looseObject({
  id: NonEmptyString,
  mode: z.enum(["inline", "screen"]),
  title: z.string().optional(),
  role: z.string().optional(),
  adopt: z.boolean().optional(),
  inline: z.boolean().optional(),
});

export const TspCloseSchema: z.ZodType<TspClose> = z.looseObject({
  id: NonEmptyString,
  keep: z.boolean(),
});

export const TspStylesheetSchema: z.ZodType<TspStylesheet> = z.looseObject({
  sf: NonEmptyString.optional(),
  name: NonEmptyString,
  css: z.string().nullable(),
});

export const TspQuerySchema: z.ZodType<TspQuery> = z.discriminatedUnion("q", [
  z.looseObject({
    q: z.literal("hello"),
    v: z.array(FiniteNumber).min(1),
    app: NonEmptyString,
    ver: z.string().optional(),
    features: z.array(z.string()).optional(),
  }),
  z.looseObject({
    q: z.literal("blobs"),
    ids: z.array(z.string()),
  }),
  z.looseObject({
    q: z.literal("live-offer"),
    call: NonEmptyString,
    endpoint: NonEmptyString,
  }),
  z.looseObject({
    q: z.literal("live-answer"),
    call: NonEmptyString,
    sdp: z.string(),
  }),
  z.looseObject({
    q: z.literal("live-mute"),
    call: NonEmptyString,
    muted: z.boolean(),
  }),
  z.looseObject({
    q: z.literal("live-close"),
    call: NonEmptyString,
  }),
]);

const TspCellSizeSchema: z.ZodType<TspCellSize> = z.looseObject({
  w: FiniteNumber,
  h: FiniteNumber,
});

const TspAudioEndpointSchema: z.ZodType<TspAudioEndpoint> = z.looseObject({
  id: NonEmptyString,
  label: z.string(),
});

const TspPictureSchema: z.ZodType<TspPicture> = z.looseObject({
  mime: z.enum(["image/png", "image/jpeg"]),
  data: z.string(),
  w: FiniteNumber,
  h: FiniteNumber,
});

export const TspReplySchema: z.ZodType<TspReply> = z.discriminatedUnion("r", [
  z.looseObject({
    r: z.literal("hello"),
    v: FiniteNumber,
    term: z.string(),
    ver: z.string().optional(),
    kinds: z.array(z.string()),
    features: z.array(z.string()).optional(),
    apc: FiniteNumber.optional(),
    credits: FiniteNumber.optional(),
    cols: FiniteNumber.optional(),
    cell: TspCellSizeSchema.optional(),
    dark: z.boolean().optional(),
    reduceMotion: z.boolean().optional(),
    hour12: z.boolean().optional(),
  }),
  z.looseObject({
    r: z.literal("blobs"),
    have: z.array(z.string()),
  }),
  z.looseObject({
    r: z.literal("live-offer"),
    call: NonEmptyString,
    sdp: z.string().optional(),
    error: z.string().optional(),
  }),
  z.looseObject({
    r: z.literal("live-answer"),
    call: NonEmptyString,
    error: z.string().optional(),
  }),
  z.looseObject({
    r: z.literal("live-mute"),
    call: NonEmptyString,
    error: z.string().optional(),
  }),
  z.looseObject({
    r: z.literal("live-close"),
    call: NonEmptyString,
  }),
]);

const TspChangeValueSchema = z.union([
  z.boolean(),
  FiniteNumber,
  z.string(),
  z.array(z.string()),
  z.null(),
]);

export const TspEventSchema: z.ZodType<TspEvent> = z.union([
  z.looseObject({ ev: z.literal("ack"), sf: NonEmptyString, s: FiniteNumber }),
  z.looseObject({
    ev: z.literal("resize"),
    sf: NonEmptyString.optional(),
    cols: FiniteNumber,
    cell: TspCellSizeSchema.optional(),
    visible: z.boolean().optional(),
  }),
  z.looseObject({ ev: z.literal("theme"), dark: z.boolean() }),
  z.looseObject({ ev: z.literal("motion"), reduce: z.boolean() }),
  z.looseObject({ ev: z.literal("features"), features: z.array(z.string()) }),
  z.looseObject({ ev: z.literal("visible"), sf: NonEmptyString.optional(), visible: z.boolean() }),
  z.looseObject({ ev: z.literal("checkout"), sf: NonEmptyString.optional(), shown: z.boolean() }),
  z.looseObject({
    ev: z.literal("audio-endpoints"),
    endpoints: z.array(TspAudioEndpointSchema),
    active: NonEmptyString.optional(),
  }),
  z.looseObject({ ev: z.literal("live-levels"), call: NonEmptyString, input: FiniteNumber, output: FiniteNumber }),
  z.looseObject({ ev: z.literal("live-ended"), call: NonEmptyString, error: z.string().optional() }),
  z.looseObject({
    ev: z.literal("toggle"),
    sf: NonEmptyString,
    id: NonEmptyString,
    collapsed: z.boolean(),
    key: z.string().optional(),
    open: z.undefined(),
  }),
  z.looseObject({
    ev: z.literal("toggle"),
    sf: NonEmptyString,
    id: NonEmptyString,
    open: z.boolean(),
    item: z.string().optional(),
  }),
  z.looseObject({ ev: z.literal("select"), sf: NonEmptyString, id: NonEmptyString, item: z.string() }),
  z.looseObject({ ev: z.literal("activate"), sf: NonEmptyString, id: NonEmptyString, item: z.string() }),
  z.looseObject({
    ev: z.literal("range"),
    sf: NonEmptyString,
    id: NonEmptyString,
    from: FiniteNumber,
    to: FiniteNumber,
  }),
  z.looseObject({
    ev: z.literal("action"),
    sf: NonEmptyString,
    id: NonEmptyString,
    act: z.string(),
    value: z.string().optional(),
    mods: z.array(z.string()).optional(),
    checked: z.boolean().optional(),
  }),
  z.looseObject({
    ev: z.literal("change"),
    sf: NonEmptyString,
    id: NonEmptyString,
    item: z.string(),
    value: TspChangeValueSchema,
    text: z.undefined(),
  }),
  z.looseObject({
    ev: z.literal("change"),
    sf: NonEmptyString,
    id: NonEmptyString,
    value: TspPictureSchema,
    item: z.undefined(),
    text: z.undefined(),
  }),
  z.looseObject({
    ev: z.literal("change"),
    sf: NonEmptyString,
    id: NonEmptyString,
    value: z.string(),
    item: z.undefined(),
    text: z.undefined(),
  }),
  z.looseObject({ ev: z.literal("change"), sf: NonEmptyString, id: NonEmptyString, text: z.string() }),
  z.looseObject({
    ev: z.literal("comment"),
    sf: NonEmptyString,
    id: NonEmptyString,
    quote: z.string(),
    at: FiniteNumber,
    note: z.string(),
    comment: z.undefined(),
  }),
  z.looseObject({
    ev: z.literal("comment"),
    sf: NonEmptyString,
    id: NonEmptyString,
    comment: z.string(),
    note: z.string(),
  }),
  z.looseObject({ ev: z.literal("uncomment"), sf: NonEmptyString, id: NonEmptyString, comment: z.string() }),
  z.looseObject({ ev: z.literal("editing"), sf: NonEmptyString, id: NonEmptyString, on: z.boolean() }),
  z.looseObject({
    ev: z.literal("edit"),
    sf: NonEmptyString,
    id: NonEmptyString,
    from: FiniteNumber,
    to: FiniteNumber,
    text: z.string(),
    cursor: FiniteNumber,
    len: FiniteNumber,
  }),
  z.looseObject({ ev: z.literal("undo"), sf: NonEmptyString, id: NonEmptyString }),
  z.looseObject({ ev: z.literal("send"), sf: NonEmptyString, id: NonEmptyString, text: z.string() }),
  z.looseObject({ ev: z.literal("hold"), sf: NonEmptyString, id: NonEmptyString, key: z.string(), on: z.boolean() }),
  z.looseObject({ ev: z.literal("focus"), sf: NonEmptyString, id: NonEmptyString }),
  z.looseObject({
    ev: z.literal("error"),
    sf: NonEmptyString.optional(),
    s: FiniteNumber.optional(),
    op: FiniteNumber.optional(),
    msg: z.string(),
  }),
  z.looseObject({
    ev: z.literal("gone"),
    sf: NonEmptyString.optional(),
    ids: z.array(z.string()),
  }),
]);

const APC_START = "\x1b_";
const ST = "\x1b\\";
const BEL = "\x07";
const APC_PREFIX = `${APC_START}${TSP_APC_ID};`;
const OSC_PREFIX = `\x1b]${TSP_OSC_CODE};${TSP_APC_ID};`;
const SURROGATE_ESCAPE = /\\ud[89a-f][0-9a-f]{2}/g;
const PARAM_KEY_RE = /^[A-Za-z0-9_]+$/;
const VERB_RE = /^[a-z]+$/;
const PARAM_SEGMENT_RE = /^([A-Za-z0-9_]+)=([^;]*);/;

let nextChunkId = 0;

function isKeyByte(byte: number): boolean {
  return (
    (byte >= 0x30 && byte <= 0x39) ||
    (byte >= 0x41 && byte <= 0x5a) ||
    (byte >= 0x61 && byte <= 0x7a) ||
    byte === 0x5f
  );
}

function formatParams(params: Readonly<Record<string, string>> | undefined): string {
  if (!params) return "";
  let out = "";
  for (const [key, value] of Object.entries(params)) {
    if (!PARAM_KEY_RE.test(key)) {
      throw new RangeError(`Invalid TSP parameter key: ${key}`);
    }
    if (value.includes(";")) {
      throw new RangeError(`TSP parameter value for ${key} must not contain ';'`);
    }
    out += `${key}=${value};`;
  }
  return out;
}

function apcHeader(verb: string, params: Readonly<Record<string, string>> | undefined): string {
  if (!VERB_RE.test(verb)) {
    throw new RangeError(`Invalid TSP verb: ${verb}`);
  }
  return `${APC_PREFIX}${verb};${formatParams(params)}`;
}

export function stringifyTspJson(value: unknown): string {
  const json = JSON.stringify(value);
  if (json === undefined) {
    return "null";
  }
  const slash = json.indexOf("\\");
  if (slash < 0 || !json.includes("\\ud", slash)) {
    return json;
  }

  SURROGATE_ESCAPE.lastIndex = slash;
  let start = 0;
  let out = "";
  while (SURROGATE_ESCAPE.test(json)) {
    const at = SURROGATE_ESCAPE.lastIndex - 6;
    let first = at;
    while (first > 0 && json.charCodeAt(first - 1) === 0x5c) {
      first--;
    }
    if ((at - first) % 2 !== 0) {
      continue;
    }
    out += `${json.slice(start, at)}\\ufffd`;
    start = SURROGATE_ESCAPE.lastIndex;
  }
  return start === 0 ? json : out + json.slice(start);
}

export function encodeTspOsc877(
  verb: "r" | "e",
  payload: unknown,
  params?: Readonly<Record<string, string>>,
): string {
  return `${OSC_PREFIX}${verb};${formatParams(params)}${stringifyTspJson(payload)}${BEL}`;
}

export function encodeTspApc(
  verb: string,
  body: string,
  params?: Readonly<Record<string, string>>,
  limit = Number.POSITIVE_INFINITY,
): string {
  if (!(limit > 0)) {
    throw new RangeError(`TSP APC limit must be positive, got ${limit}`);
  }
  const size = body.length * 3 <= limit ? body.length : utf8ByteLength(body);
  if (size <= limit) {
    return `${apcHeader(verb, params)}${body}${ST}`;
  }

  const bytes = size === body.length ? undefined : utf8Encoder.encode(body);
  const actualSize = bytes ? bytes.length : body.length;
  if (actualSize <= limit) {
    return `${apcHeader(verb, params)}${body}${ST}`;
  }

  const byteAt = (at: number): number => (bytes ? (bytes[at] ?? 0) : body.charCodeAt(at));
  const id = (nextChunkId++).toString(36);
  const step = Math.max(1, Math.floor(limit));
  let out = "";
  let start = 0;
  let first = true;
  let checkedTo = 0;
  let lastSemicolon: number | undefined;

  while (start < actualSize) {
    let end = actualSize;
    if (actualSize - start > step) {
      end = start + step;
      if (bytes) {
        while (end > start && ((bytes[end] ?? 0) & 0xc0) === 0x80) {
          end--;
        }
        if (end === start) {
          end = start + step + 1;
          while (end < actualSize && ((bytes[end] ?? 0) & 0xc0) === 0x80) {
            end++;
          }
        }
      }

      if (end >= checkedTo) {
        let keyEnd = end;
        while (keyEnd < actualSize && isKeyByte(byteAt(keyEnd))) {
          keyEnd++;
        }
        const hasEquals = keyEnd > end && keyEnd < actualSize && byteAt(keyEnd) === 0x3d;
        if (
          hasEquals &&
          (lastSemicolon ??= bytes ? bytes.lastIndexOf(0x3b) : body.lastIndexOf(";")) > keyEnd
        ) {
          while (end > start && isKeyByte(byteAt(end))) {
            end--;
          }
          if (bytes) {
            while (end > start && ((bytes[end] ?? 0) & 0xc0) === 0x80) {
              end--;
            }
          }
          if (end === start) {
            end = keyEnd;
          }
        } else {
          checkedTo = keyEnd;
        }
      }
    }

    const last = end >= actualSize;
    const chunkParams: Record<string, string> = first && params ? { ...params, c: id } : { c: id };
    if (!last) {
      chunkParams.m = "1";
    }
    const chunk = bytes
      ? utf8StatelessDecoder.decode(bytes.subarray(start, end))
      : body.slice(start, end);
    out += `${apcHeader(verb, chunkParams)}${chunk}${ST}`;
    first = false;
    start = end;
  }

  return out;
}

export function encodeTspJson(
  verb: TspVerb,
  value: unknown,
  limit = Number.POSITIVE_INFINITY,
): string {
  return encodeTspApc(verb, stringifyTspJson(value), undefined, limit);
}

export function buildHelloReply(options: TspHelloReplyOptions = {}): TspHelloReply {
  return {
    r: "hello",
    v: TSP_VERSION,
    term: options.term ?? "omp-bot",
    ...(options.ver === undefined ? {} : { ver: options.ver }),
    kinds: options.kinds ? [...options.kinds] : [...TSP_KINDS],
    features: options.features ? [...options.features] : [...TSP_STANDARD_FEATURES],
    apc: options.apc ?? TSP_DEFAULT_APC_LIMIT,
    credits: options.credits ?? TSP_DEFAULT_CREDITS,
    ...(options.cols === undefined ? {} : { cols: options.cols }),
    ...(options.cell === undefined ? {} : { cell: options.cell }),
    ...(options.dark === undefined ? {} : { dark: options.dark }),
    ...(options.reduceMotion === undefined ? {} : { reduceMotion: options.reduceMotion }),
    ...(options.hour12 === undefined ? {} : { hour12: options.hour12 }),
  };
}

export function splitTspPayload(payload: string): RawTspMessage | null {
  const semi = payload.indexOf(";");
  if (semi <= 0) {
    return null;
  }
  const verb = payload.slice(0, semi);
  if (!VERB_RE.test(verb)) {
    return null;
  }
  let rest = payload.slice(semi + 1);
  const params: Record<string, string> = {};
  for (;;) {
    const match = PARAM_SEGMENT_RE.exec(rest);
    if (!match) {
      break;
    }
    const key = match[1];
    const value = match[2];
    if (key !== undefined && value !== undefined) {
      params[key] = value;
    }
    rest = rest.slice(match[0].length);
  }
  return { verb, params, body: rest };
}

interface ActiveSequence {
  readonly framing: TspFraming;
  payload: string;
  bytes: number;
  overflowed: boolean;
}

interface PendingChunkEntry {
  readonly verb: string;
  readonly params: Readonly<Record<string, string>>;
  readonly parts: string[];
  bytes: number;
}

const DEFAULT_MAX_PENDING_CHUNKS = 256;
const DEFAULT_MAX_PENDING_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_SEQUENCE_BYTES = 1 * 1024 * 1024;

const JsonRecordSchema = z.record(z.string(), z.unknown());

function decodeStructuredMessage(framing: TspFraming, raw: RawTspMessage): TspDecodeOutput {
  if (raw.verb === "b") {
    const id = raw.params.id;
    if (!id || id.length === 0) {
      return {
        kind: "malformed",
        framing,
        reason: "invalid-message",
        detail: "TSP blob message is missing required 'id' parameter",
        raw,
      };
    }
    const mime = raw.params.mime && raw.params.mime.length > 0
      ? raw.params.mime
      : "application/octet-stream";
    return {
      kind: "message",
      framing,
      message: {
        verb: "b",
        payload: {
          id,
          mime,
          dataBase64: raw.body,
        },
      },
      raw,
    };
  }

  if (
    raw.verb !== "q" &&
    raw.verb !== "o" &&
    raw.verb !== "f" &&
    raw.verb !== "s" &&
    raw.verb !== "x" &&
    raw.verb !== "t" &&
    raw.verb !== "r" &&
    raw.verb !== "e"
  ) {
    return { kind: "unknown", framing, raw };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw.body);
  } catch (error) {
    return {
      kind: "malformed",
      framing,
      reason: "invalid-json",
      detail: error instanceof Error ? error.message : "Malformed JSON body",
      raw,
    };
  }

  switch (raw.verb) {
    case "q": {
      const result = TspQuerySchema.safeParse(parsedJson);
      if (!result.success) {
        return { kind: "malformed", framing, reason: "invalid-message", detail: result.error.message, raw };
      }
      return { kind: "message", framing, message: { verb: "q", payload: result.data }, raw };
    }
    case "o": {
      const result = TspOpenSchema.safeParse(parsedJson);
      if (!result.success) {
        return { kind: "malformed", framing, reason: "invalid-message", detail: result.error.message, raw };
      }
      return { kind: "message", framing, message: { verb: "o", payload: result.data }, raw };
    }
    case "f": {
      const result = TspFrameSchema.safeParse(parsedJson);
      if (!result.success) {
        return { kind: "malformed", framing, reason: "invalid-message", detail: result.error.message, raw };
      }
      return { kind: "message", framing, message: { verb: "f", payload: result.data }, raw };
    }
    case "s": {
      const result = TspStylesheetSchema.safeParse(parsedJson);
      if (!result.success) {
        return { kind: "malformed", framing, reason: "invalid-message", detail: result.error.message, raw };
      }
      return { kind: "message", framing, message: { verb: "s", payload: result.data }, raw };
    }
    case "x": {
      const result = TspCloseSchema.safeParse(parsedJson);
      if (!result.success) {
        return { kind: "malformed", framing, reason: "invalid-message", detail: result.error.message, raw };
      }
      return { kind: "message", framing, message: { verb: "x", payload: result.data }, raw };
    }
    case "t": {
      const result = JsonRecordSchema.safeParse(parsedJson);
      if (!result.success) {
        return { kind: "malformed", framing, reason: "invalid-message", detail: result.error.message, raw };
      }
      return { kind: "message", framing, message: { verb: "t", payload: result.data }, raw };
    }
    case "r": {
      const result = TspReplySchema.safeParse(parsedJson);
      if (!result.success) {
        return { kind: "malformed", framing, reason: "invalid-message", detail: result.error.message, raw };
      }
      return { kind: "message", framing, message: { verb: "r", payload: result.data }, raw };
    }
    case "e": {
      const result = TspEventSchema.safeParse(parsedJson);
      if (!result.success) {
        return { kind: "malformed", framing, reason: "invalid-message", detail: result.error.message, raw };
      }
      return { kind: "message", framing, message: { verb: "e", payload: result.data }, raw };
    }
  }
}

export class TspStreamDecoder {
  readonly #maxPendingChunks: number;
  readonly #maxPendingBytes: number;
  readonly #maxSequenceBytes: number;
  #utf8: Utf8DecoderLike;
  #buf = "";
  #active: ActiveSequence | null = null;
  readonly #pending = new Map<string, PendingChunkEntry>();
  #pendingChunkTotal = 0;
  #pendingByteTotal = 0;

  constructor(options: TspStreamDecoderOptions = {}) {
    this.#maxPendingChunks = options.maxPendingChunks ?? DEFAULT_MAX_PENDING_CHUNKS;
    this.#maxPendingBytes = options.maxPendingBytes ?? DEFAULT_MAX_PENDING_BYTES;
    this.#maxSequenceBytes = options.maxSequenceBytes ?? DEFAULT_MAX_SEQUENCE_BYTES;
    this.#utf8 = new textCodecs.TextDecoder("utf-8", { fatal: false });
  }

  pendingChunkCount(): number {
    return this.#pendingChunkTotal;
  }

  reset(): void {
    this.#utf8 = new textCodecs.TextDecoder("utf-8", { fatal: false });
    this.#buf = "";
    this.#active = null;
    this.#pending.clear();
    this.#pendingChunkTotal = 0;
    this.#pendingByteTotal = 0;
  }

  feed(chunk: string | Uint8Array): TspDecodeOutput[] {
    const text = typeof chunk === "string" ? chunk : this.#utf8.decode(chunk, { stream: true });
    if (text.length === 0) {
      return [];
    }
    this.#buf += text;
    const outputs: TspDecodeOutput[] = [];

    for (;;) {
      if (this.#active === null) {
        const escIdx = this.#buf.indexOf("\x1b");
        if (escIdx < 0) {
          this.#buf = "";
          break;
        }
        if (escIdx > 0) {
          this.#buf = this.#buf.slice(escIdx);
        }
        if (this.#buf.startsWith(APC_PREFIX)) {
          this.#active = { framing: "apc", payload: "", bytes: 0, overflowed: false };
          this.#buf = this.#buf.slice(APC_PREFIX.length);
          continue;
        }
        if (this.#buf.startsWith(OSC_PREFIX)) {
          this.#active = { framing: "osc877", payload: "", bytes: 0, overflowed: false };
          this.#buf = this.#buf.slice(OSC_PREFIX.length);
          continue;
        }
        if (APC_PREFIX.startsWith(this.#buf) || OSC_PREFIX.startsWith(this.#buf)) {
          break;
        }
        this.#buf = this.#buf.slice(1);
        continue;
      }

      const active = this.#active;
      const stIdx = this.#buf.indexOf(ST);
      const belIdx = active.framing === "osc877" ? this.#buf.indexOf(BEL) : -1;

      let termIdx = -1;
      let termLen = 0;
      if (belIdx >= 0 && (stIdx < 0 || belIdx < stIdx)) {
        termIdx = belIdx;
        termLen = 1;
      } else if (stIdx >= 0) {
        termIdx = stIdx;
        termLen = 2;
      }

      if (termIdx < 0) {
        const keepEsc = this.#buf.endsWith("\x1b");
        const segment = keepEsc ? this.#buf.slice(0, -1) : this.#buf;
        this.#buf = keepEsc ? "\x1b" : "";
        if (segment.length > 0 && !active.overflowed) {
          active.bytes += utf8ByteLength(segment);
          if (active.bytes > this.#maxSequenceBytes) {
            active.overflowed = true;
            active.payload = "";
          } else {
            active.payload += segment;
          }
        }
        break;
      }

      const tailSegment = this.#buf.slice(0, termIdx);
      this.#buf = this.#buf.slice(termIdx + termLen);
      this.#active = null;

      const totalBytes = active.bytes + utf8ByteLength(tailSegment);
      if (active.overflowed || totalBytes > this.#maxSequenceBytes) {
        outputs.push({
          kind: "malformed",
          framing: active.framing,
          reason: "sequence-bytes-exceeded",
          detail: `TSP sequence exceeded ${this.#maxSequenceBytes} byte limit`,
        });
        continue;
      }

      const payload = active.payload + tailSegment;
      const output = this.#processPayload(active.framing, payload);
      if (output !== null) {
        outputs.push(output);
      }
    }

    return outputs;
  }

  #processPayload(framing: TspFraming, payload: string): TspDecodeOutput | null {
    const raw = splitTspPayload(payload);
    if (!raw) {
      return {
        kind: "malformed",
        framing,
        reason: "invalid-header",
        detail: "Invalid TSP message header",
      };
    }

    const chunkId = raw.params.c;
    if (chunkId === undefined) {
      return decodeStructuredMessage(framing, raw);
    }
    if (chunkId.length === 0) {
      return {
        kind: "malformed",
        framing,
        reason: "invalid-header",
        detail: "TSP chunk parameter 'c' must be non-empty",
        raw,
      };
    }

    const existing = this.#pending.get(chunkId);
    if (existing && existing.verb !== raw.verb) {
      this.#dropPending(chunkId);
      return {
        kind: "malformed",
        framing,
        reason: "chunk-verb-mismatch",
        detail: `Chunk '${chunkId}' changed verb from '${existing.verb}' to '${raw.verb}'`,
        raw,
      };
    }

    const bodyBytes = utf8ByteLength(raw.body);
    if (this.#pendingChunkTotal + 1 > this.#maxPendingChunks) {
      if (existing) {
        this.#dropPending(chunkId);
      }
      return {
        kind: "malformed",
        framing,
        reason: "chunk-limit-exceeded",
        detail: `Pending TSP chunk count exceeded limit of ${this.#maxPendingChunks}`,
        raw,
      };
    }

    if (this.#pendingByteTotal + bodyBytes > this.#maxPendingBytes) {
      if (existing) {
        this.#dropPending(chunkId);
      }
      return {
        kind: "malformed",
        framing,
        reason: "chunk-bytes-exceeded",
        detail: `Pending TSP chunk bytes exceeded limit of ${this.#maxPendingBytes}`,
        raw,
      };
    }

    let entry = existing;
    if (!entry) {
      const { c: _c, m: _m, ...baseParams } = raw.params;
      entry = {
        verb: raw.verb,
        params: baseParams,
        parts: [],
        bytes: 0,
      };
      this.#pending.set(chunkId, entry);
    }

    entry.parts.push(raw.body);
    entry.bytes += bodyBytes;
    this.#pendingChunkTotal += 1;
    this.#pendingByteTotal += bodyBytes;

    if (raw.params.m === "1") {
      return null;
    }

    this.#dropPending(chunkId);
    const assembled: RawTspMessage = {
      verb: entry.verb,
      params: entry.params,
      body: entry.parts.join(""),
    };
    return decodeStructuredMessage(framing, assembled);
  }

  #dropPending(chunkId: string): void {
    const entry = this.#pending.get(chunkId);
    if (!entry) {
      return;
    }
    this.#pending.delete(chunkId);
    this.#pendingChunkTotal -= entry.parts.length;
    this.#pendingByteTotal -= entry.bytes;
  }
}
