/** 原生选择、Git 检出与工件读取不开放通用文件系统权限。 */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { ArtifactRef } from "@omp-bot/contracts";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ArtifactReader } from "../desktop/artifacts.js";
import { DesktopProjects } from "../desktop/projects.js";

let root: string;
beforeEach(() => {
  const dir = resolve("attachments");
  mkdirSync(dir, { recursive: true });
  root = realpathSync.native(mkdtempSync(join(dir, "checkout-")));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("不接受伪造目录，原生选择授权在连接点替换后失效", async () => {
  const cwd = join(root, "项目");
  mkdirSync(cwd);
  const projects = new DesktopProjects(root, []);
  await expect(projects.resolve(cwd)).rejects.toThrow();
  await expect(projects.authorize(cwd)).resolves.toMatchObject({ cwd });
  renameSync(cwd, join(root, "原项目"));
  symlinkSync(join(root, "原项目"), cwd, "junction");
  await expect(projects.resolve(cwd)).rejects.toThrow();
});

it("只接受仍属同一仓库的现有工作树，无 Git 目录可继续对话", async () => {
  const repo = join(root, "项目");
  const sibling = join(root, "独立 检出");
  mkdirSync(repo);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "core.hooksPath=disabled", "-c", "commit.gpgSign=false", ...args], {
      cwd: repo,
      windowsHide: true,
      stdio: "pipe",
      env: {
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH,
        HOME: root,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });
  const projects = new DesktopProjects(repo, []);
  git("init", "-b", "main");
  git(
    "-c",
    "user.name=isolated",
    "-c",
    "user.email=isolated@example.invalid",
    "commit",
    "--allow-empty",
    "-m",
    "独立样本",
  );
  git("worktree", "add", "-b", "develop", sibling);
  const current = await projects.describe(repo);
  expect(current.branch).toBe("main");
  expect(current.worktrees).toContainEqual({ cwd: sibling, branch: "develop" });
  expect(await projects.resolve(sibling)).toBe(sibling);
  git("worktree", "remove", sibling);
  mkdirSync(sibling);
  await expect(projects.resolve(sibling)).rejects.toThrow();
  renameSync(join(repo, ".git"), join(root, "停用"));
  // 在工作区的真实 Git 根下强制使用独立非仓库边界。
  writeFileSync(join(repo, ".git"), "gitdir: 无此目录");
  expect(await projects.describe(repo)).toEqual({ cwd: repo, branch: null, worktrees: [] });
});

it.each(["content", "details"] as const)(
  "%s 多页跨字符读取，不接纳错会话、伪造摘要、硬链接或已替换的文件",
  (channel) => {
    const reader = new ArtifactReader();
    const bytes = Buffer.from("星图𝛑".repeat(9000));
    const ref: ArtifactRef = {
      artifactId: randomUUID(),
      byteLength: bytes.length,
      channel,
      previewText: "星图",
      truncated: true,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    const path = join(root, `${channel}-${ref.artifactId}`);
    writeFileSync(path, bytes);
    const parts: Buffer[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = reader.read(root, ref, offset);
      parts.push(Buffer.from(page.base64, "base64"));
      offset = page.next;
    }
    expect(parts.length).toBeGreaterThan(1);
    expect(Buffer.concat(parts).equals(bytes)).toBe(true);
    expect(() => reader.read(root, { ...ref, sha256: "0".repeat(64) }, 0)).toThrow();
    expect(() => reader.read(root, { ...ref, artifactId: `../${ref.artifactId}` }, 0)).toThrow();
    const foreign = join(root, "other");
    mkdirSync(foreign);
    expect(() => reader.read(foreign, ref, 0)).toThrow();
    linkSync(path, join(foreign, "hard"));
    expect(() => reader.read(root, ref, 0)).toThrow();
    unlinkSync(path);
    writeFileSync(path, Buffer.alloc(bytes.length));
    expect(() => reader.read(root, ref, 0)).toThrow();
  },
);
