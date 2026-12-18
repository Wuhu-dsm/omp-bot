/** 复用原生回环守护进程；所有服务都是带随机标识的本次临时子进程。 */
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { assertLeaseProbeRoot, cleanup, eventually, fixture, readyLog, setup } from "./lease-probe-runtime.mjs";

const root = process.argv[2];
assertLeaseProbeRoot(root);
const runtime = { root };
const wire = [];
try {
  await setup(runtime, wire);
  const { Settings } = await import("@oh-my-pi/pi-coding-agent");
  const { startService } = await import("@oh-my-pi/pi-coding-agent/launch/services");
  const { SessionServiceLeases } = await import("../service-leases.ts");
  const { listProjectServices: list, readProjectServiceLogs: readLogs, stopProjectService: stop } = await import("../project-services.ts");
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

  const beforeList = wire.length;
  const directory = await list(primary.agent);
  assert.equal(wire.slice(beforeList).filter(frame => frame.step === "request" && frame.op === "list").length, 1);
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

  for (const pty of [false, true]) {
    const name = pty ? "tail-pty" : "tail-plain";
    const logSession = session(project);
    const service = fixture(runtime, name, name, true);
    const secret = "password=omp-service-probe-only";
    const { daemon } = await startService(logSession.tool, {
      ...service.params, pty, command: `export OMP_PROBE_NOTE='${secret}'; ${service.command}`,
    });
    await service.up();
    const initial = { serviceId: daemon.id, generation: daemon.generation, lines: 3 };
    const read = (params = initial) => readLogs(logSession.agent, params);
    const native = () => runtime.control.request({
      op: "logs", unit: daemon.id, lines: 3, head: false, follow: false, timeoutMs: 2_000,
    });
    const plain = text => Bun.stripANSI(text).trimEnd();

    const empty = await read();
    assert.equal(empty.status, "ready");
    assert.equal(empty.text, "");
    // PTY 启动控制字节也计入游标，即使当前尚无可见文字。
    assert.match(empty.command, /password=\[REDACTED\]/);
    assert.ok(!empty.command.includes(secret));
    assert.deepEqual(await readLogs(sameProject.agent, initial), { status: "not_found" });

    await service.emit(`\x1b[31mFIRST\x1b[0m\nREPEATED\n`);
    const first = await eventually(`${name} 首窗`, read, row => plain(row.text ?? "") === "FIRST\nREPEATED");
    const nativeFirst = await native();
    assert.equal(first.text, pty ? nativeFirst.terminalOutput : nativeFirst.text);
    assert.equal(first.cursor, nativeFirst.cursor);
    assert.equal(nativeFirst.terminalOutput !== "", pty);
    if (pty) assert.match(first.text, /\x1b\[(?:31|38;5;1)mFIRST/);
    assert.ok(first.cursor > empty.cursor);
    const poll = { ...initial, cursor: first.cursor };
    assert.deepEqual(await read(poll), first, "静默轮询返回原尾窗，不返回分片");

    await service.emit("REPEATED\n");
    const appended = await eventually(`${name} 追加同文`, () => read(poll),
      row => plain(row.text ?? "") === "FIRST\nREPEATED\nREPEATED");
    assert.ok(appended.cursor > first.cursor);
    await service.emit(`${pty ? secret.replace("password", "pass\x1b[31mword\x1b[0m") : secret}\n`);
    const redacted = "REPEATED\nREPEATED\npassword=[REDACTED]";
    const tail = await eventually(`${name} 滑窗`, () => read({ ...poll, cursor: appended.cursor }),
      row => plain(row.text ?? "") === redacted);
    assert.equal(tail.text.trimEnd(), redacted);
    assert.ok(tail.cursor > appended.cursor);
    assert.equal(tail.cursor, (await native()).cursor);
    await service.emit("\x1b[2J\x1b[H");
    await eventually(`${name} 清空`, () => read({ ...poll, cursor: tail.cursor }),
      row => row.status === "ready" && row.text === "" && row.cursor > tail.cursor);

    if (pty) {
      const prototype = Object.getPrototypeOf(runtime.client);
      const request = prototype.request;
      // Worker 的 list 已完成；同一原生单元在下一条 logs 到达前真实重启，不改回包。
      let newGeneration;
      prototype.request = async function (operation, signal) {
        if (operation.op === "logs" && this !== runtime.control) {
          const restarted = await runtime.control.request({ op: "restart", unit: daemon.id });
          assert.equal(restarted.unit.id, daemon.id);
          assert.notEqual(restarted.unit.generation, daemon.generation);
          newGeneration = restarted.unit.generation;
          await service.emit("NEXT_GENERATION_ONLY\n");
          await eventually("换代后新日志", native, row => row.text.includes("NEXT_GENERATION_ONLY"));
        }
        return request.call(this, operation, signal);
      };
      try {
        assert.deepEqual(await read(poll), { status: "changed" });
      } finally {
        prototype.request = request;
      }
      const current = await read({ ...initial, generation: newGeneration });
      assert.equal(current.status, "ready");
      assert.equal(current.service.generation, newGeneration);
      assert.equal(plain(current.text), "NEXT_GENERATION_ONLY");
    } else {
      await service.trigger("crash");
      const failed = await eventually("终止服务的日志仍可读", read, row => row.service?.status === "failed");
      assert.equal(failed.service.exitCode, 37);
      assert.equal(failed.service.canStop, undefined);
      await eventually("终止后未清理租约", () => logSession.monitor.snapshot(), state => state.known && !state.heldLeases);
      assert.deepEqual(await list(logSession.agent), { status: "ready", items: [] });
    }
    await logSession.monitor.releaseSessionServiceLeases();
  }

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
