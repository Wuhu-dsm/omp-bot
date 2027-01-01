import { z } from "zod";
import { model, name, providerHandle } from "./public-values.ts";

const revision = z.string().regex(/^[0-9a-f]{64}$/);
const modelEntry = z.strictObject({ id: model, name: model.optional() });
const api = z.string().min(1).max(64);
const address = z.string().min(1).max(2048);
export const providerConfigChange = z.union([
  z.strictObject({ action: z.literal("delete"), id: providerHandle }),
  z.strictObject({
    action: z.enum(["add", "edit"]), id: providerHandle, baseUrl: address, api: api.optional(),
    apiKey: z.string().min(1).max(16384).nullable().optional(), models: z.array(modelEntry).min(1),
  }),
]);
export type ProviderChange = z.infer<typeof providerConfigChange>;
export const customProviderRequest = { conversation: name, revision, change: providerConfigChange };
export const customProviderProjection = z.strictObject({
  apis: z.array(api),
  items: z.array(z.strictObject({
    id: providerHandle, baseUrl: address.optional(), api: api.optional(), hasKey: z.boolean(), anonymous: z.boolean(),
    models: z.array(modelEntry),
  })),
});
export const customProviderDirectory = customProviderProjection.extend({ revision, writable: z.boolean() });
