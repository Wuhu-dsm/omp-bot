import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { hash } from "./rich-input.ts";
import { z } from "zod";

export type Wire = { source: string; body: unknown; calls?: unknown[] };
export type Sample = {
  lane: "tui" | "desktop";
  pid: number;
  roots: string[];
  fixture: unknown;
  input: unknown;
  requests: Wire[];
  events: unknown[];
  effects: unknown[];
  history: unknown;
  stops: (string | undefined)[];
  delivery?: unknown;
};

type JournalRow = { message?: { role: string; stopReason?: string } };

export function lastStop(rows: readonly JournalRow[]) {
  const tail = rows.findLast(r => r.message && ["assistant", "user", "toolResult"].includes(r.message.role))?.message;
  return tail?.role === "assistant" ? tail.stopReason : undefined;
}

export function terminal(stops: Sample["stops"]) {
  if (!stops.length || stops.some(stop => stop !== "stop")) throw Error("unconfirmed terminal");
  return "completed" as const;
}

const message = z.looseObject({ role: z.string(), content: z.union([z.string(),
  z.array(z.looseObject({ type: z.string() }))]) });
const messages = z.looseObject({
  messages: z.array(message).nonempty(), model: z.string(),
  metadata: z.looseObject({ user_id: z.string() }).optional(),
  system: z.array(z.unknown()).optional(), tools: z.array(z.unknown()).optional(),
  thinking: z.unknown(), output_config: z.unknown(),
});
const responses = z.looseObject({
  model: z.string(), stream: z.literal(true), store: z.boolean(),
  prompt_cache_key: z.string(), input: z.array(z.looseObject({})).nonempty(),
  instructions: z.string().optional(), tools: z.array(z.unknown()), reasoning: z.unknown().optional(),
});
const joins = z.record(z.string(), z.strictObject({
  at: z.number(), delta: z.boolean(), parent: z.string(), original: z.string().min(1), receipt: z.string().min(1),
}));

function canonical(value: unknown, normalize: (text: string) => string) {
  return JSON.stringify(value, (_, v) => typeof v === "string" ? normalize(v) :
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}

function capture(sample: Sample) {
  const { roots, requests, events, effects, history, input, fixture } = sample;
  if (!requests.length || !events.length || !history || !fixture || !input ||
      roots.some(s => !s.startsWith("/")) || new Set(roots).size !== roots.length) throw Error("incomplete live sample");
  const replacements = roots.map((s, i) => [s, "$root" + i] as const);
  for (const [path, name] of [...replacements]) {
    if (path.startsWith("/private/tmp/")) replacements.push([path.slice(8), name]);
  }
  const observed = requests.map(({ source, body, calls }) => {
    const response = source === "https://api.openai.com/v1/responses" ? responses.parse(body) : undefined;
    const message = response ? undefined : messages.parse(body);
    if (!source) throw Error("missing provider");
    const token = message?.metadata?.user_id;
    if (token || response) {
      const id = response?.prompt_cache_key ?? JSON.parse(token!).session_id;
      if (typeof id !== "string" || !/^[a-f0-9-]{32,36}$/i.test(id)) throw Error("missing session identifier");
      if (!replacements.some(([s]) => s === id)) replacements.push([id, "$session" + replacements.length]);
    }
    return { message, response, source, calls };
  });
  replacements.sort(([a], [b]) => b.length - a.length);
  const normalize = (text: string) => {
    for (const [value, marker] of replacements) text = text.replaceAll(value, marker);
    return text;
  };
  const digest = (value: unknown) => hash(Buffer.from(canonical(value, normalize)));
  const turns = observed.map(({ message, response, source, calls }) => {
    if (response) {
      const { model, input, instructions, reasoning, tools, ...parameters } = response;
      const blocks = input.flatMap(i => Array.isArray(i.content) ? i.content : []);
      return {
        provider: digest(source), model: digest(model), effort: digest([reasoning]),
        parameters: digest(parameters), system: instructions === undefined ? [] : [digest(instructions)],
        tools: tools.map(digest), context: input.map(digest), calls: (calls ?? []).map(digest),
        results: input.filter(i => i.type === "function_call_output").map(digest),
        attachments: blocks.filter(b => ["input_image", "input_file"].includes(b.type)).map(digest),
      };
    }
    const { model, thinking, output_config, system, tools, messages: context, ...parameters } = message!;
    const blocks = context.flatMap(({ role, content }) => typeof content === "string" ? [] :
      content.map(block => ({ role, block })));
    return {
      provider: digest(source), model: digest(model), effort: digest([thinking, output_config]),
      parameters: digest(parameters), system: (system ?? []).map(digest), tools: (tools ?? []).map(digest),
      context: context.map(digest), calls: (calls ?? []).map(digest),
      results: blocks.filter(m => m.block.type === "tool_result").map(digest),
      attachments: blocks.filter(m => ["image", "document"].includes(m.block.type)).map(digest),
    };
  });
  return {
    fixture: digest(fixture), input: digest(input), requests: turns, effects: effects.map(digest),
    events: events.map(digest), history: digest(history), terminal: terminal(sample.stops),
  };
}

export function comparePair(key: string, tui: Sample, desktop: Sample) {
  if (tui.lane !== "tui" || desktop.lane !== "desktop" || tui.pid === desktop.pid ||
      tui.roots.some(root => desktop.roots.includes(root))) throw Error("comparison must use independent entries");
  const left = capture(tui), right = capture(desktop);
  for (const field of Object.keys(left) as (keyof typeof left)[]) {
    if (field === "requests") {
      if (left.requests.length !== right.requests.length) throw Error(key + " different turn counts");
      for (const [i, request] of left.requests.entries()) {
        for (const name of Object.keys(request) as (keyof typeof request)[]) {
          const a = request[name], b = right.requests[i]![name];
          if (!Bun.deepEquals(a, b)) {
            const number = Array.isArray(a) ? a.findIndex((v, j) => v !== b[j]) : -1;
            throw Error(key + " request " + i + " differs at " + name + (number < 0 ? "" : "[" + number + "]"));
          }
        }
      }
    } else if (!Bun.deepEquals(left[field], right[field])) throw Error(key + " different " + field);
  }
  const { OMP_M30_DIR: dir, OMP_M30_NONCE: nonce, OMP_M30_RUN: run } = process.env;
  if (!dir && !nonce && !run) return left;
  if (!dir || !nonce || !run || !/^M3\.0\.[1-8]-\d\d$/.test(key)) throw Error("invalid comparison challenge");
  const git = Bun.spawnSync(["/usr/bin/git", "rev-parse", ":vendor/oh-my-pi"], {
    cwd: join(import.meta.dir, "../../.."), env: { GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", HOME: process.env.HOME },
  });
  if (git.exitCode !== 0) throw Error("cannot identify upstream revision");
  const revision = git.stdout.toString().trim();
  for (const [sample, outcome] of [[tui, left], [desktop, right]] as const) {
    const { lane, pid } = sample;
    const delivery = sample.delivery && Object.fromEntries(
      Object.entries(joins.parse(sample.delivery)).map(([mode, { original, receipt, ...row }]) =>
        [mode, { ...row, original: hash(Buffer.from(original)), receipt: hash(Buffer.from(receipt)) }]),
    );
    writeFileSync(join(dir, key + "." + lane + ".json"),
      JSON.stringify({ case: key, lane, nonce, run, revision, pid, ...outcome, delivery }), { flag: "wx", mode: 0o600 });
  }
  return left;
}
