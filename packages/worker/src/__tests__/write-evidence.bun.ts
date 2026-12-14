/** 在独立 NTFS 目录中执行真实的写许可、文件变更与存证。 */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  type ManagedSession,
  type ReportedOperationStatus,
  TURN_EVIDENCE_DIR,
} from "@omp-bot/contracts";
import { WorkspaceWrites } from "../workspace-writes.js";

async function fixture(run: (root: string, session: ManagedSession) => Promise<void>) {
  const root = mkdtempSync(join(process.cwd(), "evidence-"));
  const cwd = join(root, "project");
  const agentDir = join(root, "agent");
  const guiRoot = join(root, "private", "sessions");
  const artifactDir = join(root, "private", "artifacts", "one");
  try {
    for (const dir of [cwd, agentDir, guiRoot, artifactDir]) mkdirSync(dir, { recursive: true });
    await run(root, {
      cwd,
      agentDir,
      guiRoot,
      artifactDir,
      sessionFile: null,
      modelId: null,
      sessionId: randomUUID(),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function start(session: ManagedSession, content: string | null) {
  const target = join(session.cwd, "内容.txt");
  writeFileSync(target, "原内容");
  const ready = Promise.withResolvers<string>();
  const permit = Promise.withResolvers<void>();
  const statuses: ReportedOperationStatus[] = [];
  const disconnected = new Error("已断联：结果未知");
  const writes = new WorkspaceWrites(
    session,
    {
      leaseEpoch: 1,
      requestPermit: async ({ writeId }) => {
        ready.resolve(join(session.artifactDir, TURN_EVIDENCE_DIR, writeId));
        await permit.promise;
      },
      report: (_writeId, status) => statuses.push(status),
      disconnect: () => {
        throw disconnected;
      },
    },
    () => {},
  );
  const result = writes.apply(
    {
      owner: { turnId: "test-turn", userTimestamp: 1 },
      callId: "test-write",
      actor: "main",
      parentCallId: null,
    },
    "内容.txt",
    content,
    { approve: async () => "once" },
    () => {},
  );
  // 写许可之前若原生保护建立失败，立即把错误传回测试，不悬挂等待许可。
  void result.catch(ready.reject);
  return { target, ready: ready.promise, grant: permit.resolve, result, statuses, disconnected };
}

const blockedTampering: [string, (dir: string, root: string) => void][] = [
  ["截断前像", (dir) => truncateSync(join(dir, "before.bin"), 0)],
  ["清除后像", (dir) => rmSync(join(dir, "after.bin"))],
  [
    "用相同字节的另一文件替换前像",
    (dir, root) => {
      const decoy = join(root, "replacement.bin");
      writeFileSync(decoy, "原内容");
      renameSync(decoy, join(dir, "before.bin"));
    },
  ],
  ["破坏意图", (dir) => writeFileSync(join(dir, "intent.json"), "{}")],
  ["改名整个证据目录", (dir) => renameSync(dir, `${dir}-moved`)],
];

for (const [name, tamper] of blockedTampering) {
  test(`等待许可时不能${name}`, async () => {
    await fixture(async (root, session) => {
      const write = start(session, "新内容");
      const dir = await write.ready;
      try {
        expect(readFileSync(write.target, "utf8")).toBe("原内容");
        expect(() => tamper(dir, root)).toThrow();
      } finally {
        write.grant();
      }
      await expect(write.result).resolves.toMatch(/已验证/);
      expect(write.statuses).toEqual(["completed"]);
      expect(readFileSync(write.target, "utf8")).toBe("新内容");
      expect(readFileSync(join(dir, "before.bin"), "utf8")).toBe("原内容");
      expect(readFileSync(join(dir, "after.bin"), "utf8")).toBe("新内容");
      const digest = createHash("sha256")
        .update(readFileSync(join(dir, "intent.json")))
        .digest("hex");
      expect(readFileSync(join(dir, "complete.sha256"), "utf8")).toBe(digest);
    });
  });
}

test("许可后拒绝多链接的真实镜像，不改工作区也不封存", async () => {
  await fixture(async (root, session) => {
    const write = start(session, "新内容");
    const dir = await write.ready;
    try {
      linkSync(join(dir, "before.bin"), join(root, "external.bin"));
    } finally {
      write.grant();
    }
    await expect(write.result).rejects.toThrow(/硬链接/);
    expect(write.statuses).toEqual(["failed"]);
    expect(readFileSync(write.target, "utf8")).toBe("原内容");
    expect(existsSync(join(dir, "complete.sha256"))).toBe(false);
  });
});

test("许可后拒绝实际存在的缺失镜像，不删除工作区文件", async () => {
  await fixture(async (_root, session) => {
    const write = start(session, null);
    const dir = await write.ready;
    try {
      writeFileSync(join(dir, "after.bin"), "伪造后像");
    } finally {
      write.grant();
    }
    await expect(write.result).rejects.toThrow(/证据/);
    expect(write.statuses).toEqual(["failed"]);
    expect(readFileSync(write.target, "utf8")).toBe("原内容");
    expect(existsSync(join(dir, "complete.sha256"))).toBe(false);
  });
});

test("项目确实落笔但 NTFS 拒绝创建封印时断联，不报告成功或普通失败", async () => {
  await fixture(async (_root, session) => {
    const write = start(session, "已落笔");
    const dir = await write.ready;
    const systemRoot = process.env.SystemRoot;
    if (!systemRoot) throw new Error("测试需要 Windows 系统目录");
    const icacls = join(systemRoot, "System32", "icacls.exe");
    try {
      // 只阻止此目录新增文件，不阻止读取已经落盘的三项证据。
      execFileSync(icacls, [dir, "/deny", "*S-1-1-0:(WD)"]);
    } finally {
      write.grant();
    }
    try {
      await expect(write.result).rejects.toBe(write.disconnected);
      expect(write.statuses).toEqual([]);
      expect(readFileSync(write.target, "utf8")).toBe("已落笔");
      expect(existsSync(join(dir, "complete.sha256"))).toBe(false);
    } finally {
      execFileSync(icacls, [dir, "/remove:d", "*S-1-1-0"]);
    }
  });
});
