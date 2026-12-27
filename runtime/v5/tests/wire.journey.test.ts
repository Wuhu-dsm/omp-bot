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
