/** 对每个放行或拒绝样本核对原目录名称及字节，包含活跃 WAL 和 SHM。 */

import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { preflightSharedConfig } from "../preflight.js";

/** 预检样本的全部文件位于沙箱下。 */
interface Fixture {
  /** 样本根目录。 */
  root: string;
  /** 共享配置目录。 */
  agent: string;
  /** 工程工作目录。 */
  project: string;
}

/** 测试沙箱包含项目与独立的共享 agentDir，路径使用 URI 特殊字符。 */
export function fixture(name: string): Fixture {
  const root = join(process.cwd(), name);
  const agent = join(root, "global #agent");
  const project = join(root, "project");
  mkdirSync(project, { recursive: true });
  return { root, agent, project };
}

function snapshot(root: string): unknown {
  if (!existsSync(root)) return undefined;
  return readdirSync(root, { withFileTypes: true }).map((entry) => {
    const file = join(root, entry.name);
    if (entry.isDirectory()) return [entry.name, snapshot(file)];
    if (entry.isSymbolicLink()) return [entry.name, readlinkSync(file)];
    return [entry.name, createHash("sha256").update(readFileSync(file)).digest("hex")];
  });
}

/** 拒绝须指出问题来源，且不产生隔离、迁移或 WAL 辅助文件。 */
export function verify({ root, agent, project }: Fixture, error?: RegExp): void {
  const before = snapshot(root);
  if (error) {
    assert.throws(
      () => preflightSharedConfig(agent, project),
      (rejection: unknown) => {
        assert(rejection instanceof Error);
        assert.match(rejection.message, error);
        assert.doesNotMatch(rejection.message, /sentinel-secret/);
        return true;
      },
    );
  } else {
    preflightSharedConfig(agent, project);
  }
  assert.deepEqual(snapshot(root), before);
}

/** 仅写测试库，用于合成原生数据库不会主动生成的不兼容状态。 */
export function update(file: string, sql: string): void {
  const db = new Database(file);
  try {
    db.exec(sql);
  } finally {
    db.close(true);
  }
}
