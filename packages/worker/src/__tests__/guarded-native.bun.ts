/** 使用真正的 Windows 文件、共享模式、映射、重解析点和事务验证安全边界。 */

import { dlopen } from "bun:ffi";
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type ManagedSession, TURN_IMAGE_MAX_BYTES } from "@omp-bot/contracts";
import { captureFile, commitFile } from "../guarded-file.js";

const bytes = (text: string) => Buffer.from(text, "utf8");

function fixture() {
  const root = mkdtempSync(join(process.cwd(), "guarded-"));
  const cwd = join(root, "project");
  const agentDir = join(cwd, "共享设置");
  const guiRoot = join(cwd, "private", "sessions");
  const artifactDir = join(cwd, "private", "artifacts", "one");
  for (const dir of [agentDir, guiRoot, artifactDir, join(cwd, "Nested Folder")]) {
    mkdirSync(dir, { recursive: true });
  }
  const session: ManagedSession = {
    cwd,
    agentDir,
    guiRoot,
    artifactDir,
    sessionFile: null,
    modelId: null,
    sessionId: randomUUID(),
  };
  return { root, cwd, session, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function useFixture(run: (fs: ReturnType<typeof fixture>) => void): void {
  const fs = fixture();
  try {
    run(fs);
  } finally {
    fs.cleanup();
  }
}

function unchanged(): never {
  throw new Error("未获准变更的文件不应进入副作用阶段");
}

function live(): void {
  // 测试由访问实际文件的断言核验，不模拟句柄或文件系统。
}

if (process.env.OMP_TEST_GUARD_UNSUPPORTED === "1") {
  test("原生平台不可用时拒写而非降级", () =>
    useFixture(({ cwd, session }) => {
      const path = join(cwd, "plain.txt");
      writeFileSync(path, "原始");
      // 该分支在专用 Bun 进程执行，不与实际 Windows 探针共享状态。
      Object.defineProperty(process, "arch", { value: "arm64" });
      const before = { path: "plain.txt", bytes: bytes("原始"), identity: "", lockKey: "" };
      expect(() => commitFile(session, before, bytes("覆盖"), unchanged, unchanged)).toThrow(
        /没有可用的 Win32/,
      );
      expect(readFileSync(path, "utf8")).toBe("原始");
    }));
} else {
  test("新建、多字节覆盖截断和真实删除保持同一物理目标与独占句柄", () =>
    useFixture(({ cwd, session }) => {
      const relative = "Nested Folder/内容.txt";
      const path = join(cwd, relative);
      const absent = captureFile(session, "nested folder\\内容.txt");
      expect(absent.path).toBe(relative);
      expect(absent.bytes).toBeNull();
      const image = Buffer.concat([
        bytes("较长🧪正文"),
        Buffer.alloc(1024 * 1024, 7),
        bytes("\0尾"),
      ]);
      commitFile(session, absent, image, live, live);
      const before = captureFile(session, relative.toUpperCase());
      const captured = before.bytes;
      if (captured === null) throw new Error("新建文件未被捕获");
      expect(image.equals(captured)).toBe(true);
      expect(before.path).toBe(relative);
      expect(before.lockKey).toBe(absent.lockKey);
      const nested = { ...session, cwd: join(cwd, "Nested Folder") };
      expect(captureFile(nested, "内容.txt").lockKey).toBe(absent.lockKey);
      const id = statSync(path, { bigint: true }).ino;
      let evidenced = false;
      commitFile(session, before, bytes("汉🙂"), live, live, () => {
        expect(() => writeFileSync(path, "证据保护期间外写")).toThrow();
        evidenced = true;
      });
      expect(evidenced).toBe(true);
      expect(statSync(path, { bigint: true }).ino).toBe(id);
      expect(readFileSync(path)).toEqual(bytes("汉🙂"));
      const after = captureFile(session, relative);
      commitFile(session, after, null, live, live, () => {
        expect(existsSync(path)).toBe(false);
        expect(() => renameSync(join(cwd, "Nested Folder"), join(cwd, "moved"))).toThrow();
      });
      const deleted = captureFile(session, relative);
      expect(deleted.bytes).toBeNull();
      expect(deleted.lockKey).toBe(after.lockKey);
      writeFileSync(path, "可以重新创建", { flag: "wx" });
      expect(readFileSync(path, "utf8")).toBe("可以重新创建");
    }));

  test("许可等待期间叶、父链和原位内容变化均拒写", () =>
    useFixture(({ cwd, session }) => {
      const folder = join(cwd, "Nested Folder");
      const path = join(folder, "a.txt");
      writeFileSync(path, "原像");
      const baseline = captureFile(session, "Nested Folder/a.txt");
      writeFileSync(path, "插写");
      expect(() => commitFile(session, baseline, bytes("覆盖"), live, unchanged)).toThrow(/变更/);
      expect(readFileSync(path, "utf8")).toBe("插写");
      const original = captureFile(session, "Nested Folder/a.txt");
      renameSync(path, join(folder, "old.txt"));
      writeFileSync(path, "插写");
      expect(() => commitFile(session, original, null, live, unchanged)).toThrow(/变更/);
      const missing = captureFile(session, "Nested Folder/缺失.txt");
      renameSync(folder, join(cwd, "old folder"));
      mkdirSync(folder);
      expect(() => commitFile(session, missing, bytes("外写"), live, unchanged)).toThrow(/变更/);
      expect(existsSync(join(folder, "缺失.txt"))).toBe(false);
      expect(readFileSync(join(cwd, "old folder", "old.txt"), "utf8")).toBe("插写");
    }));

  test("持柄期无法替换或外加硬链接；新建竞争不会覆盖他人的字节", () =>
    useFixture(({ cwd, root, session }) => {
      const folder = join(cwd, "Nested Folder");
      const path = join(folder, "a.txt");
      const outside = join(root, "escaped.txt");
      writeFileSync(path, "受管原字节");
      const original = captureFile(session, "Nested Folder/a.txt");
      commitFile(
        session,
        original,
        bytes("受管后像"),
        () => {
          expect(() => renameSync(path, join(folder, "replaced.txt"))).toThrow();
          expect(() => renameSync(folder, join(cwd, "moved"))).toThrow();
          expect(() => writeFileSync(path, "并发原位写")).toThrow();
          expect(() => linkSync(path, outside)).toThrow();
        },
        live,
      );
      expect(readFileSync(path, "utf8")).toBe("受管后像");
      expect(existsSync(outside)).toBe(false);
      const missing = captureFile(session, "race.txt");
      expect(() =>
        commitFile(
          session,
          missing,
          bytes("受管"),
          () => {
            writeFileSync(join(cwd, "race.txt"), "他人新建");
          },
          unchanged,
        ),
      ).toThrow(/安全打开文件失败/);
      expect(readFileSync(join(cwd, "race.txt"), "utf8")).toBe("他人新建");
    }));

  test("POSIX 替换语义也无法移走持柄的叶和空父目录", () =>
    useFixture(({ cwd, session }) => {
      const { symbols: win } = dlopen("kernel32.dll", {
        CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr"], returns: "i64" },
        CloseHandle: { args: ["ptr"], returns: "bool" },
      });
      const { symbols: nt } = dlopen("ntdll.dll", {
        NtSetInformationFile: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "u32" },
      });
      const replace = (source: string, target: string) => {
        const input = Buffer.from(`${source}\0`, "utf16le");
        const handle = win.CreateFileW(input, 0x10000, 7, null, 3, 0x02000000, null);
        if (handle === -1n) throw new Error("无法打开 POSIX 替换源");
        try {
          const name = Buffer.from(`\\??\\${target}`, "utf16le");
          const rename = Buffer.alloc(20 + name.length);
          rename.writeUInt32LE(3, 0); // REPLACE_IF_EXISTS | POSIX_SEMANTICS
          rename.writeUInt32LE(name.length, 16);
          name.copy(rename, 20);
          return nt.NtSetInformationFile(handle, Buffer.alloc(16), rename, rename.length, 65);
        } finally {
          win.CloseHandle(handle);
        }
      };
      const target = join(cwd, "current.txt");
      const challenger = join(cwd, "challenger.txt");
      writeFileSync(target, "原始");
      writeFileSync(challenger, "竞争者");
      const before = captureFile(session, "current.txt");
      commitFile(
        session,
        before,
        bytes("受管修改"),
        () => {
          expect(replace(challenger, target)).not.toBe(0);
        },
        live,
      );
      expect(readFileSync(target, "utf8")).toBe("受管修改");
      expect(replace(challenger, target)).toBe(0);
      expect(readFileSync(target, "utf8")).toBe("竞争者");

      const folder = join(cwd, "Nested Folder");
      const competingFolder = join(cwd, "new folder");
      mkdirSync(competingFolder);
      const missing = captureFile(session, "Nested Folder/new.txt");
      commitFile(
        session,
        missing,
        bytes("文件"),
        () => {
          expect(replace(competingFolder, folder)).not.toBe(0);
        },
        live,
      );
      expect(existsSync(competingFolder)).toBe(true);
      expect(readFileSync(join(folder, "new.txt"), "utf8")).toBe("文件");
    }));

  test("事务阻止许可前已打开的元数据句柄新建硬链接", () =>
    useFixture(({ cwd, session }) => {
      const path = join(cwd, "source.txt");
      const alias = join(cwd, "alias.txt");
      writeFileSync(path, "原字节");
      const { symbols: win } = dlopen("kernel32.dll", {
        CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr"], returns: "i64" },
        CloseHandle: { args: ["ptr"], returns: "bool" },
      });
      const { symbols: nt } = dlopen("ntdll.dll", {
        NtSetInformationFile: { args: ["ptr", "ptr", "ptr", "u32", "u32"], returns: "u32" },
      });
      const metadata = win.CreateFileW(
        Buffer.from(`${path}\0`, "utf16le"),
        0x80,
        7,
        null,
        3,
        0x80,
        null,
      );
      if (metadata === -1n) throw new Error("无法为测试打开独立的元数据句柄");
      try {
        const name = Buffer.from(`\\??\\${alias}`, "utf16le");
        const link = Buffer.alloc(20 + name.length);
        link.writeUInt32LE(name.length, 16);
        name.copy(link, 20);
        // 同一请求在没有事务时能建链，排除请求格式错误造成的假通过。
        expect(nt.NtSetInformationFile(metadata, Buffer.alloc(16), link, link.length, 11)).toBe(0);
        rmSync(alias);
        const before = captureFile(session, "source.txt");
        commitFile(
          session,
          before,
          bytes("仅改受管文件"),
          () => {
            // FileLinkInformation 可从纯元数据句柄操作，不受普通文件共享模式保护。
            const result = nt.NtSetInformationFile(
              metadata,
              Buffer.alloc(16),
              link,
              link.length,
              11,
            );
            expect(result).not.toBe(0);
          },
          live,
        );
        expect(existsSync(alias)).toBe(false);
      } finally {
        win.CloseHandle(metadata);
      }
      expect(readFileSync(path, "utf8")).toBe("仅改受管文件");
    }));

  test("拒绝越界、链接、元数据、备用流、私有根和非普通文件", () =>
    useFixture(({ cwd, root, session }) => {
      const outside = join(root, "outside");
      mkdirSync(outside);
      const secret = join(outside, "secret.txt");
      writeFileSync(secret, "外部字节");
      symlinkSync(outside, join(cwd, "junction"), "junction");
      linkSync(secret, join(cwd, "hard.txt"));
      mkdirSync(join(cwd, ".git"));
      for (const path of [
        "../outside/secret.txt",
        secret,
        "//host/share/a",
        "NUL.txt",
        "com¹.txt",
        "file:stream",
        " trailing.",
        "empty//leaf",
        "hard.txt",
        "junction/secret.txt",
        "junction/missing.txt",
        ".git/config",
        ".OMP/settings",
        "Nested Folder",
        "missing/a.txt",
        "共享设置/config",
        "PRIVATE/omp-bot.sqlite",
        "private/artifacts/one/file.txt",
      ]) {
        expect(() => captureFile(session, path)).toThrow();
      }
      expect(readFileSync(secret, "utf8")).toBe("外部字节");
      expect(existsSync(join(cwd, "missing"))).toBe(false);
      const noConfig = { ...session, agentDir: join(cwd, "未初始化设置") };
      expect(() => captureFile(noConfig, "未初始化设置")).toThrow(/私有数据/);
      expect(captureFile(noConfig, "other.txt").bytes).toBeNull();
      const large = join(cwd, "large.txt");
      writeFileSync(large, "");
      truncateSync(large, TURN_IMAGE_MAX_BYTES + 1);
      expect(() => captureFile(session, "large.txt")).toThrow(/证据镜像上限/);
    }));

  test("外部写者、可写映射、只读属性和取消不能被当作许可成功", () =>
    useFixture(({ cwd, session }) => {
      const path = join(cwd, "locked.txt");
      writeFileSync(path, "可写映射");
      const baseline = captureFile(session, "locked.txt");
      const busy = openSync(path, "r+");
      try {
        expect(() => commitFile(session, baseline, bytes("覆盖"), live, unchanged)).toThrow(
          /被占用/,
        );
      } finally {
        closeSync(busy);
      }
      const { symbols: win } = dlopen("kernel32.dll", {
        CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr"], returns: "i64" },
        CreateFileMappingW: { args: ["ptr", "ptr", "u32", "u32", "u32", "ptr"], returns: "ptr" },
        MapViewOfFile: { args: ["ptr", "u32", "u32", "u32", "u64"], returns: "ptr" },
        UnmapViewOfFile: { args: ["ptr"], returns: "bool" },
        CloseHandle: { args: ["ptr"], returns: "bool" },
      });
      const native = win.CreateFileW(
        Buffer.from(`${path}\0`, "utf16le"),
        0xc0000000,
        7,
        null,
        3,
        0x80,
        null,
      );
      expect(native).not.toBe(-1n);
      const mapping = win.CreateFileMappingW(native, null, 4, 0, 0, null);
      win.CloseHandle(native);
      if (!mapping) throw new Error("测试无法建立可写文件映射");
      const view = win.MapViewOfFile(mapping, 2, 0, 0, 0n);
      win.CloseHandle(mapping);
      if (!view) throw new Error("测试无法映射可写文件视图");
      try {
        expect(() => commitFile(session, baseline, bytes("覆盖"), live, unchanged)).toThrow(
          /被占用/,
        );
      } finally {
        win.UnmapViewOfFile(view);
      }
      chmodSync(path, 0o444);
      try {
        const readOnly = captureFile(session, "locked.txt");
        expect(() => commitFile(session, readOnly, null, live, unchanged)).toThrow(/只读/);
      } finally {
        chmodSync(path, 0o666);
      }
      const current = captureFile(session, "locked.txt");
      expect(() =>
        commitFile(
          session,
          current,
          null,
          () => {
            throw new Error("已取消");
          },
          unchanged,
        ),
      ).toThrow(/已取消/);
      expect(readFileSync(path, "utf8")).toBe("可写映射");
    }));
}
