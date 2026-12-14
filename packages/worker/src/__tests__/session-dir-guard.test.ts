import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assertWithinGuiSessionsRoot,
  computeSessionBucketName,
  resolveGuardedGuiSessionDir,
  stripWindowsExtendedLengthPrefix,
} from "../session-dir-guard.js";

const golden: {
  sessionPathBucketGoldenVectors: {
    vectors: {
      platform: "win32" | "posix";
      cwd: string;
      homeDir: string;
      tempDir: string;
      expectedScope: "tmp" | "home" | "abs";
      expectedEncodedDirName: string;
    }[];
  };
} = JSON.parse(
  readFileSync(
    new URL("../../../../docs/codespec/specs/v19.6.0-golden-snapshot.json", import.meta.url),
    "utf8",
  ),
);

const posixBucket = {
  canonicalCwd: "/home/demo/项目",
  canonicalHomeDir: "/home/demo",
  canonicalTempDir: "/tmp",
  platform: "posix",
} as const;
const windowsBucket = {
  canonicalCwd: "D:\\Users\\demo\\项目",
  canonicalHomeDir: "d:\\USERS\\demo\\",
  canonicalTempDir: "D:\\Users\\demo\\Temp",
  platform: "win32",
} as const;
const posixRoots = {
  guiSessionsRoot: "/state/gui/",
  defaultTuiSessionsRoot: "/state/gui-tui/",
  platform: "posix",
} as const;

describe("computeSessionBucketName", () => {
  it.each(golden.sessionPathBucketGoldenVectors.vectors)(
    "$platform 的 $cwd 与黄金快照逐字保持一致",
    ({ platform, cwd, homeDir, tempDir, expectedScope, expectedEncodedDirName }) => {
      expect(
        computeSessionBucketName({
          canonicalCwd: cwd,
          canonicalHomeDir: homeDir,
          canonicalTempDir: tempDir,
          platform,
        }),
      ).toEqual({ scope: expectedScope, encodedDirName: expectedEncodedDirName });
    },
  );

  it("带尾斜杠的临时目录根仍优先于用户主目录", () => {
    expect(
      computeSessionBucketName({ ...windowsBucket, canonicalCwd: "d:/users/demo/temp/" }),
    ).toEqual({ scope: "tmp", encodedDirName: "-tmp" });
  });

  it("按上游规则将以两个点开头的相对路径编码为绝对桶", () => {
    expect(computeSessionBucketName({ ...posixBucket, canonicalCwd: "/home/demo/..隐藏" })).toEqual(
      { scope: "abs", encodedDirName: "--home-demo-..隐藏--" },
    );
  });
});

describe("stripWindowsExtendedLengthPrefix", () => {
  it.each([
    ["\\\\?\\C:\\项目", "C:\\项目"],
    ["\\\\.\\c:\\项目", "c:\\项目"],
    ["\\\\?\\uNc\\server\\share\\项目", "\\\\server\\share\\项目"],
    ["\\\\.\\uNc\\server\\share\\项目", "\\\\server\\share\\项目"],
    ["\\\\?\\Volume{abc}\\项目", "\\\\?\\Volume{abc}\\项目"],
  ])("只转换有普通路径形式的 Windows 前缀：%s", (input, expected) => {
    expect(stripWindowsExtendedLengthPrefix(input, "win32")).toBe(expected);
    expect(stripWindowsExtendedLengthPrefix(input, "posix")).toBe(input);
  });
});

describe("resolveGuardedGuiSessionDir", () => {
  it("在规范化的 GUI 根下构造单层目录，允许只有词法前缀相同的 TUI 根", () => {
    expect(resolveGuardedGuiSessionDir({ ...posixBucket, ...posixRoots })).toEqual({
      scope: "home",
      encodedDirName: "-项目",
      sessionDir: "/state/gui/-项目",
    });
  });

  it("支持扩展长度前缀的盘符根及 Windows 大小写不敏感分桶", () => {
    expect(
      resolveGuardedGuiSessionDir({
        ...windowsBucket,
        guiSessionsRoot: "\\\\?\\D:\\",
        defaultTuiSessionsRoot: "C:\\State\\tui",
      }),
    ).toEqual({ scope: "home", encodedDirName: "-项目", sessionDir: "D:\\-项目" });
  });

  it.each([
    ["/state/gui/", "/state/gui"],
    ["/state/gui", "/state/gui/tui"],
    ["/state/tui/gui", "/state/tui"],
    ["/state/tui/../gui", "/state/gui"],
  ])("拒绝重合或包含关系的 POSIX 会话根 %s 与 %s", (gui, tui) => {
    expect(() =>
      resolveGuardedGuiSessionDir({
        ...posixBucket,
        guiSessionsRoot: gui,
        defaultTuiSessionsRoot: tui,
      }),
    ).toThrow(expect.objectContaining({ code: "overlapping_session_roots" }));
  });

  it.each([
    ["\\\\?\\D:\\State\\GUI\\", "d:/state/gui"],
    ["D:\\State\\GUI\\", "\\\\?\\d:\\state\\gui\\tui\\"],
    ["\\\\?\\UNC\\Server\\Share\\TUI\\Gui", "\\\\server\\share\\tui\\"],
    ["\\\\.\\C:\\state\\gui", "C:\\state\\gui"],
    ["\\\\.\\C:\\state\\gui\\sub", "C:\\state\\gui"],
    ["\\\\.\\uNc\\Server\\Share\\GUI", "\\\\server\\share\\gui"],
  ])("忽略 Windows 大小写、尾斜杠及可转换的设备前缀后拒绝重合或包含", (gui, tui) => {
    expect(() =>
      resolveGuardedGuiSessionDir({
        ...windowsBucket,
        guiSessionsRoot: gui,
        defaultTuiSessionsRoot: tui,
      }),
    ).toThrow(expect.objectContaining({ code: "overlapping_session_roots" }));
  });

  it.each([
    "\\\\.\\PhysicalDrive0\\foo",
    "\\\\?\\Volume{1234}\\foo",
    "//./pipe/session",
    "\\\\.\\UNC\\server",
    "\\\\?\\C:relative",
  ])("不把无法转换的 Windows 设备路径当作 UNC 根：%s", (guiSessionsRoot) => {
    expect(() =>
      resolveGuardedGuiSessionDir({
        ...windowsBucket,
        guiSessionsRoot,
        defaultTuiSessionsRoot: "C:\\state\\tui",
      }),
    ).toThrow(
      expect.objectContaining({
        name: "SessionDirBoundaryError",
        code: "invalid_absolute_path",
        message: "GUI 会话根不支持无法转换为盘符或 UNC 路径的 Windows 设备路径",
      }),
    );
  });

  it.each([
    ["guiSessionsRoot", ""],
    ["guiSessionsRoot", "state/gui"],
    ["defaultTuiSessionsRoot", ""],
    ["defaultTuiSessionsRoot", "state/tui"],
  ])("要求 %s 为非空绝对路径", (root, path) => {
    expect(() =>
      resolveGuardedGuiSessionDir({ ...posixBucket, ...posixRoots, [root]: path }),
    ).toThrow(expect.objectContaining({ code: "invalid_absolute_path" }));
  });

  it("拒绝含有双点的上游桶名，不返回可能穿越的路径", () => {
    expect(() =>
      resolveGuardedGuiSessionDir({
        ...posixBucket,
        ...posixRoots,
        canonicalCwd: "/home/demo/..隐藏",
      }),
    ).toThrow(
      expect.objectContaining({
        name: "SessionDirBoundaryError",
        code: "invalid_session_bucket",
        message: "会话桶名不是安全的单层目录名",
      }),
    );
  });
});

describe("assertWithinGuiSessionsRoot", () => {
  it("接受 GUI 根下的嵌套路径，拒绝父目录穿越、同名前缀和根本身", () => {
    assertWithinGuiSessionsRoot({ ...posixRoots, targetPath: "/state/gui/-项目/会话.jsonl" });
    for (const targetPath of [
      "/state/gui/-项目/../../gui-tui/会话.jsonl",
      "/state/gui-tui/会话.jsonl",
      "/state/gui/",
    ]) {
      expect(() => assertWithinGuiSessionsRoot({ ...posixRoots, targetPath })).toThrow(
        expect.objectContaining({ code: "outside_gui_sessions_root" }),
      );
    }
  });

  it("按 Windows 路径规则判断目标且要求 GUI 与 TUI 根互不相交", () => {
    const roots = {
      guiSessionsRoot: "\\\\?\\D:\\State\\GUI\\",
      defaultTuiSessionsRoot: "D:\\State\\TUI",
      platform: "win32",
    } as const;
    const targetPath = "d:/state/gui/项目/session.jsonl";
    assertWithinGuiSessionsRoot({ ...roots, targetPath });
    expect(() =>
      assertWithinGuiSessionsRoot({ ...roots, defaultTuiSessionsRoot: "D:\\STATE", targetPath }),
    ).toThrow(expect.objectContaining({ code: "overlapping_session_roots" }));
  });
});
