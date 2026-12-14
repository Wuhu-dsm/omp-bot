/** 在真实生产入口验证先预检后动态导入；不能把拒绝误报为普通暂忙。 */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const agent = process.env.PI_CODING_AGENT_DIR;
const root = process.env.USERPROFILE;
assert(root && agent === join(root, "agent") && process.env.NODE_ENV === "test");
mkdirSync(agent);
const marker = join(agent, "last-changelog-version");
writeFileSync(marker, "2026.77.99");
const daemon = fork("packages/daemon/src/main.ts", [root], {
  env: { ...process.env, OMP_BOT_DATA_DIR: join(root, "private") },
  stdio: ["ignore", "pipe", "inherit", "ipc"],
});
const exit = once(daemon, "exit");
try {
  const [{ sessionId, origin, token }] = await Promise.race([
    once(daemon, "message"),
    exit.then(() => assert.fail("主实例在握手前退出")),
  ]);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const response = await fetch(`${origin}/commands`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      sessionId,
      clientRequestId: randomUUID(),
      command: { type: "send_prompt", text: "预检不通过不能投递" },
    }),
  });
  const body = await response.text();
  assert.equal(response.status, 409, body);
  assert.equal(JSON.parse(body).code, "incompatible_session_readonly");
  assert.equal(daemon.stdout?.readableLength, 0);
  assert.deepEqual(readdirSync(agent), ["last-changelog-version"]);
  assert.equal(readFileSync(marker, "utf8"), "2026.77.99");
} finally {
  if (daemon.connected) daemon.disconnect();
  const [code] = await exit;
  assert.equal(code, 0);
}
