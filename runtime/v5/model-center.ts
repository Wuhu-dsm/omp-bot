import { z } from "zod";
import { catalog, count, effort, model, name, positive, providerHandle, providerList } from "./public-values.ts";

const label = z.string().min(1).max(64).regex(/^[\p{L}\p{N} _.-]+$/u);
const amount = z.number().nonnegative();
export const filter = {
  conversation: name.optional(), provider: providerHandle.optional(), query: z.string().max(128).optional(),
  selector: z.string().min(1).max(196).regex(/^[\p{L}\p{N}^@._/:*-]+$/u).optional(),
  role: name.optional(), kind: name.optional(), preset: name.or(z.literal("")).optional(),
};

const owner = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("model"), id: model }),
  z.strictObject({ type: z.literal("provider"), id: providerHandle }),
  z.strictObject({ type: z.literal("role"), id: name }),
]);
const target = z.strictObject({ model, effort: effort.optional() });
const chain = z.strictObject({ owner, targets: z.array(target).max(32) });
export const modelChange = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("assign"), role: name, model: model.optional(), effort: effort.optional() }),
  z.strictObject({ action: z.literal("order"), roles: z.array(name).max(128) }),
  chain.extend({ action: z.literal("fallback") }),
  z.strictObject({ action: z.literal("policy"), enabled: z.boolean() }),
  z.strictObject({ action: z.literal("save"), preset: name, overwrite: z.literal(true).optional() }),
  z.strictObject({ action: z.literal("delete"), preset: name }),
  z.strictObject({ action: z.literal("use"), preset: name.optional() }),
]);
export const cycle = { conversation: name, direction: z.enum(["forward", "backward"]) };
const role = z.strictObject({
  id: name, section: z.enum(["chat", "kind"]), automatic: z.boolean(), custom: z.boolean().optional(),
  selector: model.optional(), effort: effort.optional(), cycle: positive.optional(),
});

// Only the adapter may produce an SDK role draft. Clients supply registry
// identities, never private selectors or a serialized settings snapshot.
const identifier = z.string().regex(/^[A-Za-z][a-zA-Z0-9_-]{0,63}$/);
const selector = z.string().max(196).regex(/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+(?::[a-z][a-z_-]*)?$/);
export const draft = z.strictObject({
  preset: identifier.optional(), roles: z.record(identifier, selector.nullable())
    .refine(entries => Object.keys(entries).length <= 256).optional(),
  defaultThinkingLevel: effort.optional(),
}).nullable();
export type Draft = z.infer<typeof draft>;
export const draftBinding = z.strictObject({ session: draft.optional(), role: identifier.optional() });
export const draftChoice = catalog.extend(providerList.shape).extend(draftBinding.shape);
export type DraftChoice = z.infer<typeof draftChoice>;
export const center = z.strictObject({
  match: target.optional(),
  revision: z.string().regex(/^[a-f0-9]{64}$/), writable: z.boolean(),
  roles: z.array(role.extend({ quick: target.optional() })).max(256),
  currentRole: name.optional(),
  modified: identifier.optional(),
  detail: z.strictObject({ id: identifier.or(z.literal("")), available: z.boolean(), effort: effort.optional(), roles: z.array(role).max(256) }).optional(),
  chains: z.array(chain).max(128), fallbackEnabled: z.boolean().optional(),
  recent: count, kinds: z.array(name).max(32), presets: z.array(label).max(128), deletable: z.array(name).max(128), active: label.optional(),
  points: z.array(z.strictObject({
    selector: model, price: amount, intelligence: amount, routes: z.array(model),
  })),
  items: z.array(catalog.shape.items.element.extend({
    accepted: z.array(name).max(256).optional(), providerTitle: model.optional(), providerPattern: model.optional(),
    selector: model, kind: name, clamped: z.record(effort, effort).optional(), input: z.array(name).max(16).optional(), maximum: positive.optional(),
    compact: positive.optional(), speed: amount.optional(), intelligence: amount.optional(), tier: name.optional(),
    priceLabel: z.string().optional(), priceDetail: z.string().optional(),
    cost: z.strictObject({
      input: z.number(), output: z.number(), cacheRead: z.number().optional(), cacheWrite: z.number().optional(),
    }).optional(),
    fallbacks: z.array(target).max(32).optional(),
  }).refine(({ levels, clamped }) => !clamped || (Object.keys(clamped).length <= 32 &&
    Object.entries(clamped).every(([from, to]) => !levels.includes(from) && levels.includes(to))))),
});
export type Center = z.infer<typeof center>;
export type Filter = z.infer<z.ZodObject<typeof filter>>;
