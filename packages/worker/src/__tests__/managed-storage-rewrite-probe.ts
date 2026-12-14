/** 直接驱动受管存储的两种原生发布路径，不经过会话管理器的整串回退。 */
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionDirForCwd } from "@oh-my-pi/pi-coding-agent/session/session-paths";
import type { SessionLine } from "@oh-my-pi/pi-coding-agent/session/session-storage";
import { ManagedFileStorage } from "../managed-file-storage.js";
import { ManagedStorageFence } from "../managed-storage-fence.js";
import { ManagedStorageError } from "../managed-storage-paths.js";
import { PINNED_OMP_VERSION } from "../runtime-manifest.js";

const pkg = fileURLToPath(
  new URL(
    "../../../../runtime/bun-worker/node_modules/@oh-my-pi/pi-coding-agent/",
    import.meta.url,
  ),
);
const nativeStorage = fileURLToPath(
  import.meta.resolve("@oh-my-pi/pi-coding-agent/session/session-storage"),
);
assert.equal(
  realpathSync(nativeStorage),
  realpathSync(join(pkg, "src/session/session-storage.ts")),
);
assert.equal(
  JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).version,
  PINNED_OMP_VERSION,
);

const cwd = realpathSync(process.cwd());
const guiRoot = join(cwd, "managed sessions");
const tuiRoot = join(cwd, ".omp", "agent", "sessions");
const external = join(tuiRoot, "external.jsonl");
const bucket = sessionDirForCwd(cwd, guiRoot);
const stamp = "2026-01-01T00:00:00.000Z";
const externalBytes = Buffer.from("外部日志不能写入\r\n");
mkdirSync(tuiRoot, { recursive: true });
mkdirSync(bucket, { recursive: true });
writeFileSync(external, externalBytes);

function fixture(id: string) {
  const file = join(bucket, `2026-01-01T00-00-00-000Z_${id}.jsonl`);
  const header = `${JSON.stringify({ type: "session", version: 3, id, cwd, timestamp: stamp })}\n`;
  const raw = ` { "type": "custom", "id": "copied", "parentId": null, "timestamp": "${stamp}", "customType": "copied", "data": "旧字节🌿" }\r\n`;
  const encoded = new TextEncoder().encode(`前${raw}后`);
  const bytes = encoded.subarray(3, encoded.length - 3);
  const tail = `{"type":"custom_message","id":"prelude","parentId":"copied","timestamp":"${stamp}","customType":"probe","content":"新行🧪","display":false,"promptPrelude":true}\n`;
  const original = Buffer.from(header);
  const body: readonly SessionLine[] = Object.freeze([header, bytes, tail]);
  const expected = Buffer.from(`${header}${raw}${tail}`);
  writeFileSync(file, original);
  const assertUnchanged = (before: Buffer, names: string[]) => {
    assert.deepEqual(readFileSync(file), before);
    assert.deepEqual(readFileSync(external), externalBytes);
    assert.deepEqual(readdirSync(bucket).sort(), names);
  };
  const storage = (assertLive: () => void = () => undefined) =>
    new ManagedFileStorage(
      new ManagedStorageFence(id, guiRoot, tuiRoot, { cwd, bucket, file }, assertLive),
      tuiRoot,
    );
  return { file, original, body, expected, assertUnchanged, storage };
}

function checkSyncRewrite(): void {
  const { file, original, body, expected, assertUnchanged, storage } = fixture("sync");
  const names = readdirSync(bucket).sort();
  const writer = storage();
  writer.writeLinesSync(file, body, { expectedSize: original.length });
  assertUnchanged(expected, names);
  // 旧的长度票据不能覆盖刚发布的日志；失败也不得留下暂存文件。
  assert.throws(
    () => writer.writeLinesSync(file, body, { expectedSize: original.length }),
    ManagedStorageError,
  );
  assertUnchanged(expected, names);
  assert.throws(() => storage().writeLinesSync(external, body), ManagedStorageError);
  const wrongHeader: readonly SessionLine[] = [
    original.toString().replace('"id":"sync"', '"id":"wrong-id"'),
    ...body.slice(1),
  ];
  assert.throws(() => storage().writeLinesSync(file, wrongHeader), ManagedStorageError);
  assertUnchanged(expected, names);
}

async function checkAtomicRewrite(): Promise<void> {
  const { file, original, body, expected, assertUnchanged, storage } = fixture("atomic");
  const names = readdirSync(bucket).sort();
  const writer = storage();
  // 提交守卫第二次执行时，旧日志仍完整可见，暂存体已经完整落盘。
  const stageChecks = (onStaged: (stage: string) => boolean) => () => {
    assert.deepEqual(readFileSync(file), original);
    const stage = readdirSync(bucket).find((name) => !names.includes(name));
    if (!stage) return true;
    const staged = join(bucket, stage);
    assert.deepEqual(readFileSync(staged), expected);
    return onStaged(staged);
  };
  let vetoed = false;
  await writer.writeLinesAtomic(file, body, {
    expectedSize: original.length,
    commitGuard: stageChecks(() => {
      vetoed = true;
      return false;
    }),
  });
  assert.equal(vetoed, true);
  assertUnchanged(original, names);
  let live = true;
  const revoked = storage(() => {
    if (!live) throw new Error("发布前租约撤销");
  });
  await assert.rejects(
    revoked.writeLinesAtomic(file, body, {
      expectedSize: original.length,
      commitGuard: stageChecks(() => {
        live = false;
        return true;
      }),
    }),
    ManagedStorageError,
  );
  assertUnchanged(original, names);

  // 暂存名不代表物理归属：写毕后换成外部硬链接也不得发布。
  await assert.rejects(
    storage().writeLinesAtomic(file, body, {
      expectedSize: original.length,
      commitGuard: stageChecks((stage) => {
        unlinkSync(stage);
        linkSync(external, stage);
        return true;
      }),
    }),
    ManagedStorageError,
  );
  assertUnchanged(original, names);
  await writer.writeLinesAtomic(file, body, { expectedSize: original.length });
  assertUnchanged(expected, names);
  await assert.rejects(storage().writeLinesAtomic(external, body), ManagedStorageError);
  assertUnchanged(expected, names);
}

checkSyncRewrite();
await checkAtomicRewrite();
