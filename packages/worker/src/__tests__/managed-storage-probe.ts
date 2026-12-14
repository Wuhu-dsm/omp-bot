/** P5 在受管 Bun 中运行真实 SDK，操作仅限隔离沙箱。 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import {
  sessionDirForCwd,
  worktreeSessionDirs,
} from "@oh-my-pi/pi-coding-agent/session/session-paths";
import type { ManagedSession } from "@omp-bot/contracts";
import {
  forkManagedSession,
  ManagedStorageError,
  moveManagedSession,
  openManagedSession,
} from "../managed-storage.js";
import {
  activeModel,
  assertActiveBranch,
  confirmGuiFork,
  recordStorageBranches,
} from "./managed-storage-branch-fixture.js";

const root = process.cwd();
const guiRoot = join(root, "managed sessions");
const ws = join(root, "Nested Temp", "Primary Workspace");
const linked = join(root, "Nested Temp", "Secondary Worktree");
const sandboxTemp = dirname(ws);
const agentDir = join(root, ".omp", "agent");
const tui = join(agentDir, "sessions");
const external = join(tui, "external", "source.jsonl");
const isWindows = process.platform === "win32";
const linkType = isWindows ? "junction" : "dir";

function config(sessionId: string, cwd = ws, sessionFile: string | null = null): ManagedSession {
  return {
    sessionId,
    cwd,
    sessionFile,
    guiRoot,
    agentDir,
    modelId: null,
    artifactDir: join(root, "artifacts", sessionId),
  };
}

function git(...args: string[]): void {
  const result = spawnSync("git", args, {
    cwd: ws,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(root, "isolated.gitconfig"),
    },
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
}

function journals(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".jsonl"))
    .sort();
}

function fileOf(manager: SessionManager): string {
  const file = manager.getSessionFile();
  assert.ok(file && existsSync(file));
  return file;
}

const live = () => undefined;

async function confirmCorruptionLeavesBytes(): Promise<void> {
  const id = "storage-lost";
  const manager = await openManagedSession(config(id), live);
  const file = fileOf(manager);
  manager.appendCustomEntry("storage_probe", { durable: true });
  await manager.flush();
  await manager.close();
  const original = readFileSync(file, "utf8");
  const bound = config(id, ws, file);
  const siblings = journals(dirname(file));
  for (const text of [
    original.replace('"version":3', '"version":2'),
    `${original}{\n`,
    `${original}{`,
    original.replace('"id":"storage-lost"', '"id":"wrong-leaseid"'),
  ]) {
    assert.notEqual(text, original);
    writeFileSync(file, text);
    await assert.rejects(openManagedSession(bound, live), ManagedStorageError);
    assert.equal(readFileSync(file, "utf8"), text);
    assert.deepEqual(journals(dirname(file)), siblings);
  }
  rmSync(file);
  await assert.rejects(openManagedSession(bound, live), ManagedStorageError);
  assert.equal(existsSync(file), false);
  writeFileSync(file, original);
  const impostor = join(root, "wrong-bucket");
  mkdirSync(impostor);
  const misplaced = join(impostor, basename(file));
  writeFileSync(misplaced, original);
  await assert.rejects(openManagedSession(config(id, ws, misplaced), live), ManagedStorageError);
  assert.equal(readFileSync(misplaced, "utf8"), original);
  const parked = `${ws}-parked`;
  renameSync(ws, parked);
  try {
    await assert.rejects(openManagedSession(bound, live), ManagedStorageError);
    assert.equal(readFileSync(file, "utf8"), original);
  } finally {
    renameSync(parked, ws);
  }
}

async function confirmLiveFence(): Promise<void> {
  const manager = await openManagedSession(config("live-fence"), live);
  const file = fileOf(manager);
  manager.appendCustomEntry("storage_probe", { phase: 1 });
  await manager.flush(); // 已有打开的真实追加 descriptor。
  const before = journals(dirname(file));
  const replaced = readFileSync(file, "utf8").replace('"id":"live-fence"', '"id":"wrong-fenc"');
  writeFileSync(file, replaced);
  manager.appendCustomEntry("storage_probe", { phase: 2 });
  await assert.rejects(manager.flush(), ManagedStorageError);
  assert.equal(readFileSync(file, "utf8"), replaced);
  assert.deepEqual(journals(dirname(file)), before);
  await manager.close().catch(() => undefined);

  const lost = await openManagedSession(config("live-missing"), live);
  const lostFile = fileOf(lost);
  lost.appendCustomEntry("storage_probe", { phase: 1 });
  await lost.flush();
  rmSync(lostFile);
  lost.appendCustomEntry("storage_probe", { phase: 2 });
  await assert.rejects(lost.flush(), ManagedStorageError);
  assert.equal(existsSync(lostFile), false);
  await lost.close().catch(() => undefined);

  const changed = await openManagedSession(config("changed-lease"), live);
  const original = fileOf(changed);
  const beforeChange = journals(dirname(original));
  await assert.rejects(changed.newSession({ sessionId: "invalid-new-id" }), ManagedStorageError);
  assert.deepEqual(journals(dirname(original)), beforeChange);
  await changed.close().catch(() => undefined);

  let allowed = true;
  const fenced = await openManagedSession(config("dead-lease"), () => {
    if (!allowed) throw new Error("租约测试：已断开");
  });
  const fencedFile = fileOf(fenced);
  const bytes = readFileSync(fencedFile, "utf8");
  allowed = false;
  fenced.appendCustomEntry("storage_probe", { mustNotPersist: true });
  await assert.rejects(fenced.flush(), ManagedStorageError);
  assert.equal(readFileSync(fencedFile, "utf8"), bytes);
  await fenced.close().catch(() => undefined);
}

async function confirmPhysicalFences(): Promise<void> {
  const guiAlias = join(root, "gui-junction");
  symlinkSync(tui, guiAlias, linkType);
  await assert.rejects(
    openManagedSession({ ...config("gui-junction"), guiRoot: guiAlias }, live),
    ManagedStorageError,
  );
  const dangling = join(root, "dangling-junction");
  symlinkSync(join(root, "no-such-target"), dangling, linkType);
  await assert.rejects(
    openManagedSession({ ...config("dangling"), guiRoot: join(dangling, "tail") }, live),
    ManagedStorageError,
  );
  const bucketParent = join(root, "bucket-junction-root");
  mkdirSync(bucketParent);
  symlinkSync(dirname(external), sessionDirForCwd(ws, bucketParent), linkType);
  await assert.rejects(
    openManagedSession({ ...config("bucket-junction"), guiRoot: bucketParent }, live),
    ManagedStorageError,
  );

  const hard = await openManagedSession(config("hardlink"), live);
  const file = fileOf(hard);
  await hard.close();
  const alias = join(root, "journal-hardlink");
  linkSync(file, alias);
  await assert.rejects(openManagedSession(config("hardlink", ws, file), live), ManagedStorageError);
  assert.deepEqual(readFileSync(alias), readFileSync(file));

  const spill = await openManagedSession(config("artifact-link"), live);
  const spillDir = fileOf(spill).slice(0, -6);
  mkdirSync(spillDir);
  symlinkSync(dirname(external), join(spillDir, "local"), linkType);
  await assert.rejects(spill.saveArtifact("禁止跨界"), ManagedStorageError);
  assert.deepEqual(readdirSync(dirname(external)).sort(), ["source", "source.jsonl"]);
  await spill.close().catch(() => undefined);

  const sourceAsset = external.slice(0, -6);
  symlinkSync(dirname(external), join(sourceAsset, "escape"), linkType);
  await assert.rejects(
    forkManagedSession(config("trapped-fork"), external, live),
    ManagedStorageError,
  );
  rmSync(join(sourceAsset, "escape"));

  const blobs = join(agentDir, "blobs");
  const priorBlobs = `${blobs}-previous`;
  const hasBlobs = existsSync(blobs);
  if (hasBlobs) renameSync(blobs, priorBlobs);
  symlinkSync(dirname(external), blobs, linkType);
  try {
    await assert.rejects(openManagedSession(config("shared-junction"), live), ManagedStorageError);
    assert.deepEqual(readdirSync(dirname(external)).sort(), ["source", "source.jsonl"]);
  } finally {
    rmSync(blobs);
    if (hasBlobs) renameSync(priorBlobs, blobs);
  }

  if (isWindows) {
    const short = spawnSync(
      "cmd.exe",
      ["/d", "/c", 'for %I in ("managed sessions") do @echo %~sI'],
      {
        cwd: root,
        encoding: "utf8",
        windowsVerbatimArguments: true,
      },
    );
    assert.equal(short.status, 0, short.stderr);
    const shortRoot = short.stdout.trim();
    if (shortRoot !== guiRoot) {
      const shortSession = await openManagedSession(
        { ...config("dos-alias"), guiRoot: shortRoot },
        live,
      );
      assert.equal(dirname(fileOf(shortSession)), sessionDirForCwd(ws, guiRoot));
      await shortSession.close();
    }

    await assert.rejects(
      openManagedSession({ ...config("device"), guiRoot: join(guiRoot, "NUL.txt") }, live),
      ManagedStorageError,
    );
    await assert.rejects(
      openManagedSession({ ...config("stream"), guiRoot: `${guiRoot}:ads` }, live),
      ManagedStorageError,
    );
    await assert.rejects(
      openManagedSession({ ...config("tail"), guiRoot: `${guiRoot}. ` }, live),
      ManagedStorageError,
    );
    await assert.rejects(
      openManagedSession(
        { ...config("extended-overlap"), guiRoot: `\\\\?\\${tui.toLowerCase()}\\` },
        live,
      ),
      ManagedStorageError,
    );
    const extended = await openManagedSession(
      { ...config("extended-path"), guiRoot: `\\\\?\\${guiRoot.toUpperCase()}\\` },
      live,
    );
    assert.equal(
      dirname(fileOf(extended)).toLowerCase(),
      sessionDirForCwd(ws, guiRoot).toLowerCase(),
    );
    await extended.close();
  }
}

async function qualifyWindowsStorage(): Promise<void> {
  git("init", "-q");
  git(
    "-c",
    "user.name=P5",
    "-c",
    "user.email=probe@invalid.test",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "probe",
  );
  git("worktree", "add", "-q", "--detach", linked);
  const session = await openManagedSession(config("main"), live);
  const old = fileOf(session);
  assert.equal(dirname(old), sessionDirForCwd(ws, guiRoot));
  assert.equal(basename(dirname(old)), "-tmp-Primary Workspace");
  const prelude = recordStorageBranches(session);
  const spill = await session.saveArtifact("原生工件");
  assert.ok(spill);
  await session.flush();
  await session.close();

  // 恢复知名 ID，且不新增文件。模型不匹配时原文件内容不变。
  const bytes = readFileSync(old, "utf8");
  await assert.rejects(
    openManagedSession({ ...config("main", ws, old), modelId: "mock/wrong" }, live),
    ManagedStorageError,
  );
  assert.equal(readFileSync(old, "utf8"), bytes);
  const resumed = await openManagedSession({ ...config("main"), modelId: activeModel }, live);
  assert.equal(fileOf(resumed), old);
  assert.equal(readFileSync(old, "utf8"), bytes);
  assertActiveBranch(resumed, prelude);
  await moveManagedSession(resumed, linked);
  const moved = fileOf(resumed);
  assert.equal(existsSync(old), false);
  assert.equal(dirname(moved), sessionDirForCwd(linked, guiRoot));
  assert.ok(
    (await worktreeSessionDirs(ws, sessionDirForCwd(ws, guiRoot), { stranded: true })).includes(
      dirname(moved),
    ),
  );
  assert.equal(readFileSync(join(moved.slice(0, -6), "local", `${spill}.log`), "utf8"), "原生工件");
  await resumed.close();

  const movedOpen = await openManagedSession(
    { ...config("main", linked, moved), modelId: activeModel },
    live,
  );
  assert.equal(movedOpen.getCwd(), linked);
  assertActiveBranch(movedOpen, prelude);
  await movedOpen.close();

  await confirmGuiFork(config("fresh-fork"), moved, prelude, spill, live);
  const fork = await forkManagedSession(config("fresh-import"), external, live);
  const forkFile = fileOf(fork);
  assert.equal(fork.getHeader()?.parentSession, "external-probe");
  assert.equal(fork.getSessionId(), "fresh-import");
  assert.ok(
    fork.getEntries().some((entry) => entry.type === "custom" && entry.customType === "p5_source"),
  );
  assert.equal(readFileSync(join(forkFile.slice(0, -6), "first.txt"), "utf8"), "外部只读工件");
  await fork.close();

  await confirmCorruptionLeavesBytes();
  await confirmLiveFence();
  await confirmPhysicalFences();

  const crashId = "duplicate-id";
  const recovered = await openManagedSession(config(crashId), live);
  const original = fileOf(recovered);
  await recovered.close();
  const copy = join(dirname(moved), basename(original));
  writeFileSync(copy, readFileSync(original));
  await assert.rejects(openManagedSession(config(crashId), live), ManagedStorageError);
  assert.ok(existsSync(copy));

  // 上游争用恢复会换 ID；守卫在原子发布前拒绝 CAS 偏差，不产生同桶兄弟。
  const conflicted = await openManagedSession(config("contested"), live);
  const contestedFile = fileOf(conflicted);
  const contestedNames = journals(dirname(contestedFile));
  appendFileSync(
    contestedFile,
    '{"type":"custom","id":"foreign-entry","parentId":null,"timestamp":"2026-01-01T00:00:00.000Z","customType":"foreign"}\n',
  );
  await assert.rejects(conflicted.recoverPersistenceFromCurrentState());
  assert.deepEqual(journals(dirname(contestedFile)), contestedNames);
  assert.match(readFileSync(contestedFile, "utf8"), /foreign-entry/);
  await conflicted.close().catch(() => undefined);
}

mkdirSync(ws, { recursive: true });
assert.equal(process.env.TEMP, sandboxTemp);
const id = process.argv[2];
await Settings.loadIsolated({ cwd: id ? join(root, id) : ws, agentDir });
if (id) {
  const concurrent = await openManagedSession(config(id, join(root, id)), live);
  concurrent.appendCustomEntry("storage_probe", { id });
  await concurrent.flush();
  assert.match(readFileSync(fileOf(concurrent), "utf8"), new RegExp(`"id":"${id}"`));
  await concurrent.close();
} else {
  await qualifyWindowsStorage();
}
