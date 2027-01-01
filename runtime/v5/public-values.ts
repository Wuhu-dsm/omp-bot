import { z } from "zod";

export const name = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
export const count = z.number().int().nonnegative();
export const positive = z.number().int().positive();
export const uuid = z.string().uuid();
export const model = z.string().min(1).max(128);
export const effort = z.string().regex(/^[a-z][a-z_-]{0,31}$/);
export const localServer = z.enum(["alpha", "beta"]);

export const providerHandle = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
export const providerList = z.strictObject({
  providers: z.array(z.strictObject({
    id: providerHandle, origin: z.string().max(256).url().refine(value => {
      const url = URL.parse(value);
      return url && url.origin === value && (url.protocol === "https:" ||
        url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
    }),
    method: z.enum(["key", "isolated", "accounts"]),
    accounts: z.array(z.strictObject({
      id: providerHandle, state: z.enum(["available", "expired", "unavailable"]), expiresAt: positive.optional(),
      pinnable: z.literal(false).optional(),
    })),
  })),
  provider: providerHandle.optional(), account: providerHandle.optional(),
});

const loginText = z.string().min(1).max(240).regex(/^[^\u0000-\u001f]+$/);
const loginMethod = z.strictObject({
  id: providerHandle, provider: providerHandle, name: loginText, available: z.boolean(),
  mark: z.strictObject({
    icon: z.string().regex(/^provider:[a-z0-9][a-z0-9-]{0,63}$/),
    text: z.string().regex(/^[a-zA-Z0-9]{1,2}$/),
  }),
  kind: z.enum(["oauth-code", "device-code", "api-key", "custom"]),
  browser: z.literal(true).optional(), interactive: z.literal(true).optional(),
  accounts: z.array(z.strictObject({
    id: providerHandle, state: z.enum(["signedIn", "signedOut", "expired"]),
  })),
});
export const loginGroups = z.array(z.strictObject({
  title: loginText, label: loginText, methods: z.array(loginMethod).min(1).max(64),
})).max(256);
export const loginChoice = {
  conversation: name, method: providerHandle, account: providerHandle,
  revision: z.string().regex(/^[a-f0-9]{64}$/), confirm: z.literal(true),
};
export const signedIn = z.strictObject({ account: providerHandle, state: z.literal("signedIn") });
export const authorizing = z.strictObject({ account: providerHandle, attempt: uuid, state: z.literal("authorizing") });
export const deviceChallenge = z.strictObject({
  state: z.literal("browser"),
  url: z.string().min(1).max(2048).regex(/^[^\u0000-\u0020\u007f]+$/u).refine(value => {
    const url = URL.parse(value);
    return url?.protocol === "https:" && !url.username && !url.password && !url.port;
  }),
  instructions: loginText.optional(),
});
export const signInInput = z.strictObject({
  state: z.literal("input"), id: uuid, secret: z.boolean(),
  message: z.string().min(1).max(8192).regex(/^[^\u0000-\u0008\u000b-\u001f\u007f]+$/u),
  placeholder: z.string().max(240).optional(),
  allowEmpty: z.literal(true).optional(),
});
export const signInAnswer = { attempt: uuid, prompt: uuid, value: z.string().max(16384) };
export const deviceStatus = z.union([deviceChallenge, signedIn, signInInput,
  z.strictObject({ state: z.enum(["waiting", "cancelled", "failed"]) })]);
export const signedOut = z.strictObject({
  account: providerHandle, state: z.literal("signedOut"), remote: z.literal("notRequested"),
});

const origin = z.enum(["env", "runtime", "overlay", "project", "global", "default"]);
export const catalog = z.strictObject({
  items: z.array(z.strictObject({
    id: model, title: model, provider: model, selector: z.string().max(260).optional(), vision: z.boolean().optional(),
    tools: z.boolean().optional(),
    levels: z.array(effort).max(32), defaultLevel: effort.optional(), context: positive,
  })),
  model: z.string().max(128), effort: effort.optional(), source: origin.or(z.literal("session")).optional(),
});
const commandName = z.string().max(80).regex(
  /^(?:[\p{L}\p{N}_-][\p{L}\p{N}_.:-]*|skill:[\p{L}\p{N}_-]+\/[\p{L}\p{N}_-][\p{L}\p{N}_.:-]*(?:~\d+)?)$/u,
);
export const commands = z.strictObject({
  commands: z.array(z.strictObject({
    name: commandName, aliases: z.array(commandName).max(24),
    subcommands: z.array(z.strictObject({ name: commandName, argument: z.boolean() })).max(32).optional(),
    kind: z.enum(["builtin", "template", "file", "side", "skill"]), arguments: z.boolean(),
    reason: z.enum(["read_required", "unsupported"]).optional(),
  })).max(512),
});
export const settingList = z.strictObject({
  settings: z.array(z.strictObject({
    id: z.string().min(1).max(160), source: origin,
    defaultJSON: z.string().max(16384).optional(),
    reason: z.enum(["host-limit", "terminal-only", "not-authorized"]).optional(),
    consumer: z.enum(["aside", "session", "policy", "terminal", "disabled"]), reload: z.enum(["next", "none"]),
  })).max(2048),
  automatic: z.boolean(), preset: z.string().max(128).optional(), roleSource: origin,
});
export type Catalog = z.infer<typeof catalog>;

export const toolCallId = z.string().regex(/^[A-Za-z0-9_:.|-]{1,160}$/);
export const progress = z.strictObject({
  id: name, conversation: name, toolCallId, tool: name, seq: positive,
  state: z.enum(["arguments", "running", "progress", "completed", "failed", "blocked"]),
  summary: z.string().max(128),
});
const toolNames = z.array(name).max(64);
export const tools = z.strictObject({
  items: z.array(progress).max(64), paused: z.boolean().optional(),
  pauses: count.optional(), retrying: z.boolean().optional(),
  inventory: z.strictObject({
    registered: toolNames, enabled: toolNames, active: toolNames, mounted: toolNames,
  }).optional(),
});
export type ToolProgress = z.infer<typeof progress>;
export type ToolSnapshot = z.infer<typeof tools>;
export const localCatalog = z.strictObject({
  state: z.enum(["inactive", "disabled", "loading", "ready", "revoked"]),
  generation: uuid.optional(),
  servers: z.array(z.strictObject({
    name: localServer,
    status: z.enum(["connected", "connecting", "disconnected"]),
    tools: toolNames, resources: z.array(z.string().max(128)).max(8),
    prompts: toolNames, instructions: z.string().max(512).optional(),
  })).max(2),
});
export type LocalCatalog = z.infer<typeof localCatalog>;

export const scope = z.enum(["file", "m", "chat", "git", "int", "ssh", "s"]);
export const mention = z.strictObject({
  kind: scope, title: z.string().min(1).max(512), detail: z.string().max(512),
  facts: z.strictObject({ context: z.string().max(48), price: z.string().max(48) }).optional(),
  value: z.string().min(1).max(1024), replacement: z.string().min(1).max(1025), directory: z.boolean(),
});
const promptChip = z.strictObject({
  offset: z.number().int().min(0).max(32768),
  length: z.number().int().min(0).max(32768),
  label: z.string().regex(/^〔(?:图片|文档|粘贴|引用) #[1-9][0-9]{0,8}〕$/u),
  imageIndex: z.number().int().min(0).max(15).optional(),
  imageKey: z.uuidv4().optional(),
  verbatim: z.literal(true).optional(),
  reference: z.strictObject({
    grant: z.uuidv4().optional(),
    generation: z.uuidv4().optional(),
    kind: scope,
    title: z.string().min(1).max(64).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u),
  }).optional(),
});
export const chips = z.array(promptChip).min(1).max(64).optional();
export type PromptChip = z.infer<typeof promptChip>;
