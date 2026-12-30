import { expect } from "bun:test";
import type { SettingsPage, SettingsTicket } from "../preference-values.ts";
import type { Options } from "../profile.ts";
import { attach } from "./host.ts";
import type { Peer } from "./fixture.ts";

export type Edit = { key: string; value?: boolean | string | number; tool?: string; reset?: true };
export const writer = (options: Options, ...extra: string[]) =>
  attach(options, "a", ["desktop", "preferences", "models", "editor", "tools", ...extra]);
export const page = (client: Peer, args: object = {}) => client.rpc<SettingsPage>("settings.view", args);
export const stage = (client: Peer, revision: string, ...edits: Edit[]) =>
  client.rpc<SettingsTicket>("settings.stage", { revision, edits });
export const finish = (client: Peer, token: string, confirm: boolean) =>
  client.rpc<{ applied: boolean; revision: string }>("settings.finish", { token, confirm });

// Inspect the same public settings used by a window without taking edit ownership.
export async function policyRows(options: Options) {
  const reader = await attach(options, undefined, ["desktop", "preferences"]);
  try {
    const { items } = await all(reader);
    return new Map(items.map(row => [row.id, row]));
  } finally { reader.close(); }
}

export async function change(client: Peer, edit: Edit, confirm = true) {
  const { revision } = await page(client);
  const ticket = await stage(client, revision, edit);
  expect(ticket).toMatchObject({ revision, edits: [edit] });
  expect(ticket.expires).toBeGreaterThan(Date.now());
  const result = await finish(client, ticket.token, confirm);
  expect(result.applied).toBe(confirm);
  expect(result.revision === revision).toBe(!confirm);
  return result;
}

export async function all(client: Peer, args: { tab?: string; query?: string; revision?: string; preview?: string } = {}) {
  let current = await page(client, args);
  expect(current.preview).toBe(args.preview);
  const { revision, tabs, total } = current, items = [...current.items];
  while (current.next !== undefined) {
    expect(current.next).toBe(items.length);
    current = await page(client, { ...args, revision, offset: current.next });
    expect(current.preview).toBe(args.preview);
    expect(current.revision).toBe(revision);
    expect(current.total).toBe(total);
    items.push(...current.items);
  }
  expect(new Set(items.map(item => item.id)).size).toBe(items.length);
  return { tabs, items, revision, restrictions: current.restrictions };
}
