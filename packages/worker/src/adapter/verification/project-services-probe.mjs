/** 复用原生回环守护进程；所有服务都是带随机标识的本次临时子进程。 */
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { cleanup, fixture, readyLog, setup } from "./lease-probe-runtime.mjs";

const root = process.argv[2];
assert.match(root ?? "", /^D:[/\\]tmp[/\\]omp-lease-probe-[A-Za-z0-9]+$/i);
const runtime = { root };
const wire = [];
try {
  await setup(runtime, wire);
  const { Settings } = await import("@oh-my-pi/pi-coding-agent");
  const { startService } = await import("@oh-my-pi/pi-coding-agent/launch/services");
  const { SessionServiceLeases } = await import("../service-leases.ts");
  const { listProjectServices: list, stopProjectService: stop } = await import("../project-services.ts");
  const [project, otherProject] = await Promise.all(runtime.projects.map(runtime.clientApi.canonicalProjectDir));
  const primary = session(project);
  const sameProject = session(project);
  const other = session(otherProject);
  const disabled = session(project, false);
  const app = fixture(runtime, "service-directory");
  const siblingApp = fixture(runtime, "sibling-service");
  const replacement = fixture(runtime, app.name, "replacement");
  const otherApp = fixture(runtime, app.name, "other-project");
  const directRef = { kind: "proc", scope: { kind: "project", dir: project }, key: app.name };
  const waiting = startService(primary.tool, { ...app.params, ready: { log: readyLog, timeout: 3 } });
  const initial = await app.up();
  try {
    assert.equal((await list(primary.agent)).items[0].status, "starting");
    assert.deepEqual(await list(sameProject.agent), { status: "ready", items: [] });
  } finally {
    await app.trigger("ready");
  }
  const { daemon: first } = await waiting;
  await startService(other.tool, otherApp.params);
  const unrelated = await otherApp.up();
  const cursor = wire.length;
  assert.deepEqual(await list(disabled.agent), { status: "disabled", items: [] });
  assert.equal(wire.slice(cursor).some(frame => frame.op === "list"), false);

  const directory = await list(primary.agent);
  assert.equal(directory.status, "ready");
  assert.equal(directory.items.length, 1);
  const [item] = directory.items;
  assert.deepEqual(item, { id: first.id, generation: first.generation, project, name: app.name,
    leases: 1, status: "running", canStop: true, startedAt: first.startedAt });
  assert.equal(first.owner, undefined, "通知所有者关闭时仍按真正租约授权");
  // 同项目未持租的会话不得看到其他会话启动的服务。
  assert.deepEqual(await list(sameProject.agent), { status: "ready", items: [] });
  // 同项目另一会话独立启动的服务也不得泄漏到本会话目录中。
  await startService(sameProject.tool, siblingApp.params);
  const sibling = await siblingApp.up();
  assert.deepEqual((await list(primary.agent)).items.map(row => row.name), [app.name]);
  assert.deepEqual((await list(sameProject.agent)).items.map(row => row.name), [siblingApp.name]);
  assert.equal((await list(other.agent)).items[0].project, otherProject);
  assert.deepEqual(await stop(sameProject.agent, item), { outcome: "changed" });
  assert.deepEqual(await stop(other.agent, item), { outcome: "changed" });
  assert.deepEqual(await stop(disabled.agent, item), { outcome: "inactive" });
  assert.deepEqual(await stop(primary.agent, { ...item, name: "forged" }), { outcome: "changed" });
  assert.deepEqual(await stop(primary.agent, { ...item, project: otherProject }), { outcome: "changed" });
  assert.equal(await app.reachable(initial), true);

  const { lease } = await runtime.control.open({ ...directRef, awaitReady: false });
  assert.ok(lease);
  assert.deepEqual(await stop(primary.agent, { ...item, leases: 2 }), { outcome: "changed" });
  assert.deepEqual(await stop(primary.agent, item), { outcome: "changed" });
  const [shared] = (await list(primary.agent)).items;
  assert.equal(shared.leases, 2);
  assert.equal(shared.canStop, true);
  assert.equal(await app.reachable(initial), true);

  // 让新连接确定失败，不改 SDK 的响应；现有私有守护进程及测试服务仍运行。
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const deadEndpoint = `127.0.0.1:${reservation.address().port}`;
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const endpoint = process.env.OMP_DAEMON_TCP;
  process.env.OMP_DAEMON_TCP = deadEndpoint;
  try {
    assert.deepEqual(await list(primary.agent), { status: "unknown", items: [] });
    assert.deepEqual(await stop(primary.agent, shared), { outcome: "changed" });
  } finally {
    process.env.OMP_DAEMON_TCP = endpoint;
  }

  const [oldGeneration] = (await list(primary.agent)).items;
  const { daemon: next } = await startService(primary.tool, replacement.params);
  const current = await replacement.up();
  assert.notEqual(next.generation, oldGeneration.generation);
  assert.deepEqual(await stop(primary.agent, oldGeneration), { outcome: "changed" });
  assert.equal(await replacement.reachable(current), true);

  const anotherLease = await runtime.control.open({ ...directRef, awaitReady: false });
  assert.ok(anotherLease.lease);
  const [approved] = (await list(primary.agent)).items;
  assert.equal(approved.leases, 2);
  assert.deepEqual(await runtime.client.request({ op: "stop-leased-proc", unit: approved.id,
    generation: approved.generation, lease: anotherLease.lease, leases: 2, timeoutMs: 2_000 }), { outcome: "changed" });

  // 在 Worker 已读过影响之后、守护进程处理停机请求之前加入一个真实租约。
  const originalRequest = runtime.client.request;
  runtime.client.request = async (operation, signal) => {
    if (operation.op === "stop-leased-proc") await runtime.control.open({ ...directRef, awaitReady: false });
    return originalRequest.call(runtime.client, operation, signal);
  };
  try {
    assert.deepEqual(await stop(primary.agent, approved), { outcome: "changed" });
  } finally {
    runtime.client.request = originalRequest;
  }
  assert.equal(await replacement.reachable(current), true);
  const [reconfirmed] = (await list(primary.agent)).items;
  assert.equal(reconfirmed.leases, 3);
  assert.deepEqual(await stop(primary.agent, reconfirmed), { outcome: "stopped" });
  await replacement.down(current);
  assert.deepEqual(await list(primary.agent), { status: "ready", items: [] });
  assert.equal(await siblingApp.reachable(sibling), true);
  assert.equal(await otherApp.reachable(unrelated), true);

  for (const s of [primary, sameProject, other, disabled]) await s.monitor.releaseSessionServiceLeases();

  function session(cwd, enabled = true) {
    const settings = Settings.isolated({ "launch.enabled": enabled, "launch.ownerNotifications": false, "launch.persist": false });
    const agent = { settings, sessionManager: { getCwd: () => cwd } };
    const monitor = new SessionServiceLeases(agent, () => {});
    const id = crypto.randomUUID();
    return { agent, monitor, tool: { cwd, settings, hasUI: false, getAgentSession: () => agent, getSessionId: () => id } };
  }
} finally {
  const errors = await cleanup(runtime);
  assert.deepEqual(errors, []);
}
