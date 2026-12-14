import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { prepareRoots } from "../runtime-paths.js";
import { acquireLock, isConfirmedDead } from "../supervisor.js";

it("外部持有者被强杀后，系统释放独占写锁", async () => {
  const root = resolve("attachments/.tmp");
  mkdirSync(root, { recursive: true });
  const sandbox = mkdtempSync(join(root, "writer-lock-"));
  const lock = join(sandbox, "exclusive.sqlite");
  const holder = spawn(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
      import { DatabaseSync } from "node:sqlite";
      const db = new DatabaseSync(process.argv[1]);
      db.exec("BEGIN EXCLUSIVE");
      process.stdout.write("locked\\n");
      process.stdin.resume();
    `,
      lock,
    ],
    {
      cwd: sandbox,
      stdio: ["pipe", "pipe", "ignore"],
      env: {
        SystemRoot: process.env.SystemRoot,
        HOME: sandbox,
        USERPROFILE: sandbox,
        TEMP: sandbox,
        TMP: sandbox,
      },
    },
  );
  const closed = once(holder, "close");
  try {
    expect(await once(holder.stdout, "data").then(([chunk]) => String(chunk))).toBe("locked\n");
    const pid = holder.pid;
    if (pid === undefined) throw new Error("锁持有者未启动");
    expect(isConfirmedDead(pid)).toBe(false);
    expect(() => acquireLock(lock)).toThrow();
    expect(holder.kill("SIGKILL")).toBe(true);
    await closed;
    expect(isConfirmedDead(pid)).toBe(true);
    acquireLock(lock)();
  } finally {
    if (holder.exitCode === null && holder.signalCode === null) holder.kill("SIGKILL");
    await closed;
    rmSync(sandbox, { force: true, recursive: true });
  }
});

it("在建立运行时库和锁前拒绝指向共享目录的连接点及多链接数据库", () => {
  const parent = resolve("attachments/.tmp");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "private-paths-"));
  const agent = join(root, "agent");
  const data = join(root, "data");
  mkdirSync(agent);
  mkdirSync(data);
  try {
    symlinkSync(agent, join(data, "sessions"), "junction");
    expect(() => prepareRoots(data, agent)).toThrow();
    const original = join(agent, "original");
    writeFileSync(original, "");
    const lock = join(data, "lock.sqlite");
    linkSync(original, lock);
    expect(() => acquireLock(lock)).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it.each(["", "artifacts"])(
  "外部会话连接点指向私有根 /%s 时，首次建库前阻断且两树字节不变",
  (suffix) => {
    const parent = resolve("attachments/.tmp");
    mkdirSync(parent, { recursive: true });
    const root = mkdtempSync(join(parent, "redirect-"));
    const data = join(root, "private");
    const agent = join(root, "agent");
    const target = join(data, suffix);
    try {
      mkdirSync(target, { recursive: true });
      mkdirSync(agent);
      writeFileSync(join(target, "external.jsonl"), "不允许改变");
      symlinkSync(target, join(agent, "sessions"), "junction");
      const digest = () => {
        const hash = createHash("sha256");
        for (const name of readdirSync(data, { recursive: true, encoding: "utf8" }).sort())
          hash.update(name);
        return hash.update(readFileSync(join(agent, "sessions", "external.jsonl"))).digest("hex");
      };
      const before = digest();
      expect(() => prepareRoots(data, agent)).toThrow(/受管目录/);
      expect(digest()).toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
it("锁后端拒绝目录与损坏数据库，而不会重建损坏文件", () => {
  const root = resolve("attachments/.tmp");
  mkdirSync(root, { recursive: true });
  const sandbox = mkdtempSync(join(root, "broken-lock-"));
  try {
    const lock = join(sandbox, "broken.sqlite");
    writeFileSync(lock, "not a database");
    expect(() => acquireLock(lock)).toThrow();
    expect(() => acquireLock(sandbox)).toThrow();
    expect(isConfirmedDead(0)).toBe(false);
    expect(isConfirmedDead(0x1_0000_0000)).toBe(false);
  } finally {
    rmSync(sandbox, { force: true, recursive: true });
  }
});
