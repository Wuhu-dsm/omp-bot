/** 轮末变更演示数据。行数统计覆盖整个文件，审查抽屉只展示关键片段。 */
window.OMP_TURN_DIFFS = (() => {
  function snapshot(turnNum, files) {
    let add = 0, del = 0;
    for (const file of files) {
      add += file.add;
      del += file.del;
    }
    return { type: "turn_diff", turnNum, files, add, del };
  }

  return {
    basic: snapshot(1, [
      {
        path: "packages/worker/src/projection-budget.ts", add: 28, del: 6,
        lines: [
          { ln: 3, t: "add", c: "export const BATCH_FLUSH_MS = 16;" },
          { ln: 21, t: "del", c: "  project(event);" },
          { ln: 22, t: "add", c: "  batch.enqueue(event);" },
          { ln: 23, t: "add", c: "  scheduleFlush(BATCH_FLUSH_MS);" },
        ],
      },
      {
        path: "packages/worker/src/startup-probe.ts", add: 3, del: 3,
        lines: [
          { ln: 17, t: "del", c: "const start = Date.now();" },
          { ln: 17, t: "add", c: "const start = performance.now();" },
          { ln: 19, t: "add", c: "const coldStartMs = performance.now() - start;" },
        ],
      },
    ]),
    subagents: snapshot(1, [
      {
        path: "src/daemon/session-lock.ts", add: 28, del: 6,
        lines: [
          { ln: 16, t: "add", c: "  private leases = new Map<string, LeaseRecord>();" },
          { ln: 19, t: "add", c: "    const lock = FileLock.tryAcquire(this.lockPath(sessionId));" },
          { ln: 20, t: "add", c: "    if (!lock.acquired) return { mode: 'readonly', reason: 'held_elsewhere' };" },
        ],
      },
      {
        path: "src/worker/artifact-spiller.ts", add: 14, del: 6,
        lines: [
          { ln: 43, t: "add", c: "  // 同时拦截 content 与 details，避免 30 MiB 载荷击穿 IPC 帧" },
          { ln: 44, t: "add", c: "  const bounded = spillOversizedFields(result, 256 * 1024);" },
        ],
      },
    ]),
    plan: snapshot(2, [
      {
        path: "packages/daemon/src/writer-lock.ts", add: 28, del: 6,
        lines: [
          { ln: 18, t: "add", c: "const lock = FileLock.tryAcquire(path);" },
          { ln: 19, t: "add", c: "if (!lock.acquired) return { mode: 'readonly' };" },
          { ln: 20, t: "add", c: "return { mode: 'readwrite', leaseEpoch: ++epoch };" },
        ],
      },
      {
        path: "packages/worker/src/artifact-store.ts", add: 14, del: 6,
        lines: [
          { ln: 42, t: "del", c: "return JSON.stringify(result);" },
          { ln: 43, t: "add", c: "const bounded = spillOversizedFields(result, 256 * 1024);" },
          { ln: 44, t: "add", c: "return JSON.stringify(bounded);" },
        ],
      },
    ]),
    approval: snapshot(1, [{
      path: "packages/daemon/src/store-schema.ts", add: 24, del: 4,
      lines: [
        { ln: 38, t: "add", c: "CREATE INDEX IF NOT EXISTS idx_idempotency_ttl" },
        { ln: 39, t: "add", c: "  ON idempotency_ledger (ttl_sec);" },
      ],
    }]),
    imported: snapshot(2, [{
      path: "scripts/windows-probe.ts", add: 19, del: 2,
      lines: [
        { ln: 47, t: "ctx", c: "await session.dispose();" },
        { ln: 48, t: "del", c: "await sleep(250);" },
        { ln: 48, t: "add", c: "await assert.doesNotReject(rmtree(tempDir));" },
      ],
    }]),
    outbox: snapshot(1, [{
      path: "src/outbox.ts", add: 15, del: 3,
      lines: [
        { ln: 25, t: "add", c: "CREATE UNIQUE INDEX IF NOT EXISTS outbox_event" },
        { ln: 26, t: "add", c: "  ON outbox (event_id);" },
      ],
    }]),
  };
})();
