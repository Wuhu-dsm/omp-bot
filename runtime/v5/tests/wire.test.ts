import { expect, test } from "bun:test";
import { connect, createServer } from "node:net";
import { once } from "node:events";
import { channel, maxFrame } from "../channel.ts";
import frames from "./desktop.json";
import { api, event, failure, success } from "../protocol.ts";

test("count the whole frame and discard corrupt input", async () => {
  const delivered: unknown[] = [];
  const server = createServer((s) =>
    channel(
      s,
      (x) => delivered.push(x),
      () => {},
    ),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("missing loopback");
    const value = "中" + "a".repeat(512 * 1024 - 6);
    const exact = Buffer.from(JSON.stringify(value) + "\n");
    expect(exact.byteLength).toBe(maxFrame);
    for (const bytes of [
      exact,
      Buffer.concat([Buffer.from(" "), exact]),
      Buffer.from([34, 0xff, 34, 10]),
      Buffer.from('"cut"'),
    ]) {
      const s = connect(address.port, "127.0.0.1");
      const closed = new Promise<void>((resolve) => s.once("close", () => resolve()));
      s.once("error", () => s.destroy());
      s.write(bytes.subarray(0, 2));
      await Bun.sleep(2);
      s.end(bytes.subarray(2));
      await closed;
    }
    expect(delivered.map((x) => typeof x)).toEqual(["string"]);
    expect(delivered[0] === value).toBe(true);
  } finally {
    server.close();
  }
});

test("validate the published desktop samples and reject internal data", () => {
  expect<unknown>(success("hello", frames.hello)).toEqual(frames.hello);
  expect<unknown>(success("runs.submit", frames.submitted)).toEqual(frames.submitted);
  for (const msg of [frames.changed, frames.delta, frames.approval, frames.closed, frames.rejected])
    expect<unknown>(event.parse(msg)).toEqual(msg);
  expect<unknown>(failure.parse(frames.conflict)).toEqual(frames.conflict);
  for (const patch of [{ id: "" }, { state: "success" }, { worker: "internal" }, { duplicate: undefined }]) {
    const result = { ...frames.submitted.result, ...patch };
    expect(() => success("runs.submit", { ...frames.submitted, result })).toThrow();
  }
  expect(event.safeParse({ ...frames.approval, id: 1 }).success).toBe(false);
  expect(failure.safeParse({ ...frames.conflict, error: { code: -32000, message: "secret" } }).success).toBe(
    false,
  );
  expect(
    api.safeParse({ jsonrpc: "2.0", id: frames.approval.id, result: { decision: "always" } }).success,
  ).toBe(false);
  expect(api.safeParse({ jsonrpc: "2.0", id: 1, method: "unknown", params: {} }).success).toBe(false);
  expect(api.safeParse({ op: "prepare", job: {} }).success).toBe(false);
});
