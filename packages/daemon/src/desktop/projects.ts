/** 原生选择器和已有登记是目录权限的来源；仓库名、分组及模型输出都不是。 */
import { execFile } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";
import type { Checkout, DesktopProject } from "@omp-bot/contracts";

const run = promisify(execFile);
const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)),
);

/** 目录被替换为连接点时不能沿用旧授权。 */
export function physicalDirectory(path: string): string {
  if (!isAbsolute(path)) throw new Error("只接受绝对目录");
  const cwd = realpathSync.native(path);
  if (!statSync(cwd).isDirectory()) throw new Error("工作目录不可用");
  return cwd;
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(
    "git",
    ["--no-pager", "--no-optional-locks", "-c", "core.fsmonitor=false", "-C", cwd, ...args],
    {
      env: {
        ...gitEnv,
        GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      },
      encoding: "utf8",
      timeout: 3000,
      windowsHide: true,
    },
  );
  return stdout;
}

async function repository(cwd: string) {
  const locations = await git(
    cwd,
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-common-dir",
  );
  const [top, common] = locations.trimEnd().split(/\r?\n/);
  if (!top || !common) throw new Error("仓库未提供工作树");
  return { top: physicalDirectory(top), common: physicalDirectory(common) };
}

async function inspect(cwd: string): Promise<DesktopProject> {
  const worktrees: Checkout[] = [];
  let branch: string | null = null;
  try {
    const origin = await repository(cwd);
    const info = await git(cwd, "worktree", "list", "--porcelain", "-z");
    for (const record of info.split("\0\0")) {
      if (!record.startsWith("worktree ")) continue;
      const fields = record.split("\0");
      const path = fields[0]?.slice(9);
      if (!path || fields.includes("bare") || fields.some((field) => field.startsWith("prunable")))
        continue;
      const name =
        fields.find((v) => v.startsWith("branch refs/heads/"))?.slice(18) ??
        fields.find((v) => v.startsWith("HEAD "))?.slice(5, 13) ??
        null;
      try {
        const physical = physicalDirectory(path);
        if (relative(physical, origin.top) === "") branch = name;
        else {
          // 不能仅凭一条可伪造或陈旧的 worktrees 记录授权任意目录。
          const check = await repository(physical);
          if (relative(physical, check.top) !== "" || relative(check.common, origin.common) !== "")
            continue;
        }
        worktrees.push({ cwd: physical, branch: name });
      } catch {
        /* 失效的旧检出既不显示也不授予访问权。 */
      }
    }
  } catch {
    /* 没有安装 Git 或不是仓库时仍可直接对话。 */
  }
  return { cwd, branch, worktrees };
}

/** 仅接收物理路径；每次登记前重新验证已有检出的仓库归属。 */
export class DesktopProjects {
  readonly #roots = new Set<string>();
  readonly #trees = new Map<string, string>();
  readonly initial: string;
  constructor(cwd: string, registered: Iterable<string>) {
    this.initial = physicalDirectory(resolve(cwd));
    this.#roots.add(this.initial);
    for (const dir of registered) this.#roots.add(dir);
  }
  /** 仅宿主原生选择能扩展独立项目集合。 */
  authorize(path: string) {
    const cwd = physicalDirectory(path);
    this.#roots.add(cwd);
    return this.describe(cwd);
  }
  /** 目录重定向或工作树移除后即失效，不退回其他目录。 */
  async resolve(path: string): Promise<string> {
    if (!this.#roots.has(path)) {
      const parent = this.#trees.get(path);
      if (!parent || !(await this.describe(parent)).worktrees.some((tree) => tree.cwd === path))
        throw new Error("未获工作目录授权");
    }
    if (relative(physicalDirectory(path), path) !== "") throw new Error("工作目录已被替换");
    return path;
  }
  /** 获取实时分支状态，并仅向已授权根关联可验证的检出。 */
  async describe(path: string): Promise<DesktopProject> {
    const project = await inspect(await this.resolve(path));
    const root = this.#roots.has(path) ? path : this.#trees.get(path);
    if (root) for (const tree of project.worktrees) this.#trees.set(tree.cwd, root);
    return project;
  }
}
