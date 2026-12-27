import { Ledger } from "../server/ledger.ts";
import { expect, test } from "bun:test";
import { connect } from "node:net";
import { Peer, run } from "./fixture.ts";

test("negotiate desktop permissions without leaking diagnostics", () =>
  run(async (lab) => {
    await lab.start();
    const control = await lab.connect();
    const baseline = await control.status();
    const peer = new Peer(connect(lab.p.api));
    const bad = new Peer(connect(lab.p.api));
    try {
      await expect(bad.rpc("hello", { version: 2, token: lab.secret })).rejects.toThrow("disconnected");
      await expect(control.rpc("service.info")).rejects.toThrow("capability_required");
      expect(
        await peer.rpc("hello", { version: 1, token: lab.secret, capabilities: ["desktop", "unknown"] }),
      ).toEqual({ version: 1, epoch: baseline.epoch, capabilities: ["desktop"] });
      for (const method of ["service.status", "runner.release"])
        await expect(peer.rpc(method)).rejects.toThrow("forbidden");
      expect(await peer.rpc("service.info")).toMatchObject({ configured: true, running: false });
      expect(await control.status()).toEqual(baseline);
      expect(lab.model.posts).toEqual([]);
    } finally {
      bad.close();
      peer.close();
    }
  }));

async function desktop(path: string, token: string) {
  const peer = new Peer(connect(path));
  await peer.rpc("hello", { version: 1, token, capabilities: ["desktop"] });
  return peer;
}

test("page the complete cold inventory over a reconnected desktop socket", () =>
  run(async (lab) => {
    const ledger = new Ledger(lab.p.db);
    const expected = Array.from({ length: 1000 }, (_, n) => "c" + n);
    let last = "";
    for (const conversation of expected) {
      last = ledger.submit({ conversation, text: "同名会话", request: "send-" + conversation }).id;
      ledger.cancel(last);
    }
    ledger.close();
    await lab.start();
    const control = await lab.connect();
    const before = await control.status();
    let reader = await desktop(lab.p.api, lab.secret);
    try {
      expect((await reader.rpc<unknown[]>("sessions.list")).length).toBe(32);
      const actual: string[] = [];
      let cursor: string | null = null;
      do {
        const page: { items: { conversation: string }[]; next: string | null; revision: number } =
          await reader.rpc("sessions.page", { limit: 99, cursor: cursor ?? undefined });
        expect(page.revision).toBe(1000);
        expect(page.items.length).toBeGreaterThan(0);
        actual.push(...page.items.map((row) => row.conversation));
        expect(actual.length).toBeLessThanOrEqual(expected.length);
        cursor = page.next;
        if (actual.length === 99) {
          reader.close();
          reader = await desktop(lab.p.api, lab.secret);
        }
      } while (cursor);
      expect(actual).toEqual(expected.reverse());
      expect(await reader.rpc("runs.lookup", { request: "send-c999" })).toEqual({
        id: last,
        conversation: "c999",
        state: "cancelled",
        reason: null,
        seq: 1000,
      });
      expect(await reader.rpc("runs.lookup", { request: "missing" })).toBeNull();
      expect(await reader.rpc("runs.forget", { id: last })).toEqual({ cleared: false });
      await expect(reader.rpc("sessions.page", { cursor: "broken" })).rejects.toThrow("stale_cursor");
      expect(await control.status()).toEqual(before);
      expect(before.runnerPid).toBeNull();
      expect(lab.model.posts).toHaveLength(0);
    } finally {
      reader.close();
    }
  }));
