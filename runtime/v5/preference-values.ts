import { z } from "zod";

const key = z.string().regex(/^[a-zA-Z0-9_.-]{1,160}$/);
const tool = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const code = z.string().regex(/^[a-zA-Z0-9_.+:-]{1,80}(?:\/[a-zA-Z0-9_.-]{1,80})?$/);
const scalar = z.union([z.boolean(), z.number(), code]);
const restriction = z.enum(["deny", "prompt"]);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const tab = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const title = z.string().min(1).max(96).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
const row = z.strictObject({
  id: key, tab, label: title.optional(), group: title.optional(),
  kind: z.enum(["boolean", "number", "enum", "array", "record", "string"]),
  source: z.enum(["env", "runtime", "overlay", "project", "global", "default"]),
  consumer: z.enum(["aside", "session", "policy", "terminal", "disabled"]),
  reason: z.enum(["host-limit", "terminal-only", "not-authorized"]).optional(),
  reload: z.enum(["next", "none"]), visible: z.boolean(), stored: z.boolean(),
  access: z.enum(["setting", "file", "policy", "dedicated", "readonly"]),
  choices: z.array(code).max(128).optional(),
  initial: scalar.optional(), configured: scalar.optional(), effective: scalar.optional(),
}).refine(entry => {
  for (const value of [entry.initial, entry.configured, entry.effective]) {
    if (value === undefined) continue;
    if (entry.kind === "enum" ? typeof value !== "string" : !["number", "boolean"].includes(entry.kind) ||
        typeof value !== entry.kind) return false;
  }
  return true;
});
export const settingsProjection = z.strictObject({
  tabs: z.array(tab).max(32), items: z.array(row).max(2048),
  restrictions: z.array(z.strictObject({
    tool, restriction: restriction.optional(), effective: z.enum(["deny", "prompt", "inherit"]),
  })).max(32),
});
export const settingsQuery = {
  tab: tab.optional(), query: z.string().max(100).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u).optional(),
  offset: z.number().int().min(0).max(2048).optional(), revision: revision.optional(), preview: z.uuidv4().optional(),
};
const change = z.strictObject({ key, tool: tool.optional(), value: scalar.optional(), reset: z.literal(true).optional() })
  .refine(item => (item.value !== undefined) !== !!item.reset);
const edits = z.array(change).min(1).max(64);
export const settingsEdit = { revision, edits };
export const settingsDecision = { token: z.uuidv4(), confirm: z.boolean() };
export const settingsPage = settingsProjection.extend({
  revision, writable: z.boolean(), preview: z.uuidv4().optional(), next: z.number().int().positive().optional(),
  items: z.array(row).max(64), total: z.number().int().min(0).max(2048),
});
export const settingsTicket = z.strictObject({
  token: z.uuidv4(), revision, edits, expires: z.number().int().positive(),
});
export const settingsChange = z.strictObject({ applied: z.boolean(), revision });
export type SettingsProjection = z.infer<typeof settingsProjection>;
export type SettingsPage = z.infer<typeof settingsPage>;
export type SettingEdit = z.infer<typeof change>;
export type SettingsTicket = z.infer<typeof settingsTicket>;

// App-specific actions. Only modified single keys cross the wire. An SDK
// identifier is returned separately from the structured native key event.
const keyId = z.string().regex(/^(?:(?:ctrl|alt|shift|super)\+){1,4}[a-z0-9,]$/i);
const recorded = keyId.refine(raw => /(?:^|\+)(?:ctrl|super)\+/i.test(raw));
const event = z.strictObject({
  id: keyId,
  key: z.string().regex(/^[a-z0-9,]$/),
  modifiers: z.array(z.enum(["ctrl", "alt", "shift", "super"])).min(1).max(4),
}).refine(item => item.id === [...item.modifiers, item.key].join("+") &&
  new Set(item.modifiers).size === item.modifiers.length);
const chord = event.refine(item => recorded.safeParse(item.id).success);
const bindings = <T extends z.ZodType>(key: T) => z.strictObject({
  models: key, temporary: key, cycle: key, settings: key, usage: key, sidebar: key,
});
export const shortcutQuery = { bindings: bindings(recorded).partial() };
export const shortcutMap = z.strictObject({
  bindings: bindings(chord), defaults: bindings(chord), backward: chord,
  quick: event.refine(item => item.modifiers.length === 1 && item.modifiers[0] === "alt"),
});
