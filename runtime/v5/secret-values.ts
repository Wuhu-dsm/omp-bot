import { z } from "zod";
import { name } from "./public-values.ts";

const title = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const item = z.strictObject({ title, stored: z.boolean(), available: z.boolean() });
export const metadata = z.strictObject({ items: z.array(item).max(32) });
export const secretList = z.strictObject({ revision, items: z.array(item.extend({
  manage: z.boolean(), delegate: z.boolean(),
})).max(32) });
export const secretAction = { conversation: name, revision, title, action: z.enum(["add", "remove", "delegate"]) };
export const secretTicket = z.strictObject({ ...secretAction, token: z.uuidv4(), expires: z.number().int().positive() });
export const secretChange = z.strictObject({
  revision, applied: z.boolean(), reference: z.strictObject({ title, grant: z.uuidv4() }).optional(),
});
export type SecretList = z.infer<typeof secretList>;
export type SecretTicket = z.infer<typeof secretTicket>;
export type SecretChange = z.infer<typeof secretChange>;
