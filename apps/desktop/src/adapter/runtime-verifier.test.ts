import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUNDLE_MANIFEST, BUNDLE_SCHEMA, verifyRuntimeBundle } from "./runtime-verifier";

const REAL_M01_BUNDLE_DIR = "D:\\AI-STUDY\\omp-bot\\out\\m0-1\\resources\\omp";
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(content: Buffer | string): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

async function createSyntheticBundle(
  overrides?: {
    manifestPatch?: Record<string, unknown>;
    extraFiles?: Record<string, Buffer | string>;
    omitFromFiles?: string[];
  },
): Promise<string> {
  const dir = await makeTempDir("omp-runtime-verifier-");
  const filesMap: Record<string, Buffer> = {
    "omp.exe": Buffer.from("MZ-fake-omp-binary-payload-v19.8.9"),
    "pi_natives.win32-x64.node": Buffer.from("fake-pi-natives-addon"),
    "conpty/conpty.dll": Buffer.from("fake-conpty-dll-contents-0123456789abcdef"),
    "conpty/OpenConsole.exe": Buffer.from("fake-openconsole-exe-contents"),
    "conpty/NOTICE.txt": Buffer.from("Microsoft.Windows.Console.ConPTY 1.24.260710001\n"),
  };

  for (const [rel, data] of Object.entries(filesMap)) {
    const full = path.join(dir, ...rel.split("/"));
    await fsp.mkdir(path.dirname(full), { recursive: true });
    await fsp.writeFile(full, data);
  }

  if (overrides?.extraFiles) {
    for (const [rel, data] of Object.entries(overrides.extraFiles)) {
      const full = path.join(dir, ...rel.split("/"));
      await fsp.mkdir(path.dirname(full), { recursive: true });
      await fsp.writeFile(full, data);
    }
  }

  const omitted = new Set(overrides?.omitFromFiles ?? []);
  const fileEntries = Object.entries(filesMap)
    .filter(([rel]) => !omitted.has(rel))
    .map(([rel, data]) => ({
      path: rel,
      size: data.byteLength,
      sha256: sha256Hex(data),
    }));

  const manifest: Record<string, unknown> = {
    schema: BUNDLE_SCHEMA,
    ompVersion: "19.8.9",
    ompCommit: "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
    forkCommit: "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
    forkPatchedFiles: [],
    bunVersion: "1.4.5",
    platform: "win32-x64",
    entrypoint: "omp.exe",
    conptyVersion: "1.24.260710001",
    files: fileEntries,
    ...(overrides?.manifestPatch ?? {}),
  };

  await fsp.writeFile(path.join(dir, BUNDLE_MANIFEST), JSON.stringify(manifest, null, 2), "utf8");
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

describe("verifyRuntimeBundle", () => {
  it("accepts a valid synthetic bundle and resolves runtime paths", async () => {
    const bundleDir = await createSyntheticBundle();

    const result = await verifyRuntimeBundle(bundleDir, {
      expectedVersion: "19.8.9",
      expectedCommit: "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.manifest.ompVersion).toBe("19.8.9");
    expect(result.manifest.conptyVersion).toBe("1.24.260710001");
    expect(result.ompExePath).toBe(path.join(result.bundleDir, "omp.exe"));
    expect(result.conptyDllPath).toBe(path.join(result.bundleDir, "conpty", "conpty.dll"));
    expect(result.openConsolePath).toBe(path.join(result.bundleDir, "conpty", "OpenConsole.exe"));
  });

  it("rejects a 1-byte tamper of conpty/conpty.dll preserving exact file size", async () => {
    const bundleDir = await createSyntheticBundle();
    const conptyPath = path.join(bundleDir, "conpty", "conpty.dll");
    const original = await fsp.readFile(conptyPath);
    const tampered = Buffer.from(original);
    tampered[0] = (tampered[0]! ^ 0x01) & 0xff;
    expect(tampered.byteLength).toBe(original.byteLength);
    await fsp.writeFile(conptyPath, tampered);

    const result = await verifyRuntimeBundle(bundleDir);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.code).toBe("sha256-mismatch");
  });

  it("rejects a missing file listed in bundle.json", async () => {
    const bundleDir = await createSyntheticBundle();
    await fsp.rm(path.join(bundleDir, "conpty", "OpenConsole.exe"));

    const result = await verifyRuntimeBundle(bundleDir);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.code).toBe("missing-file");
  });

  it("rejects path traversal entries like ../escape.dll", async () => {
    const bundleDir = await createSyntheticBundle({
      manifestPatch: {
        files: [
          {
            path: "../escape.dll",
            size: 4,
            sha256: sha256Hex("evil"),
          },
        ],
      },
    });

    const result = await verifyRuntimeBundle(bundleDir);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.code).toBe("invalid-path");
  });

  it("rejects unlisted extra files such as conpty/evil.dll", async () => {
    const bundleDir = await createSyntheticBundle({
      extraFiles: {
        "conpty/evil.dll": Buffer.from("unexpected-injected-dll"),
      },
    });

    const result = await verifyRuntimeBundle(bundleDir);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.code).toBe("unlisted-file");
  });

  it("rejects win32-x64 manifest missing conpty/conpty.dll", async () => {
    const bundleDir = await createSyntheticBundle({
      omitFromFiles: ["conpty/conpty.dll"],
    });
    await fsp.rm(path.join(bundleDir, "conpty", "conpty.dll"));

    const result = await verifyRuntimeBundle(bundleDir);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.code).toBe("missing-conpty");
  });

  it("rejects win32-x64 manifest missing conptyVersion", async () => {
    const bundleDir = await createSyntheticBundle({
      manifestPatch: {
        conptyVersion: "",
      },
    });

    const result = await verifyRuntimeBundle(bundleDir);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.code).toBe("missing-conpty");
  });

  it("rejects unsupported schema versions and version/commit mismatches", async () => {
    const badSchemaDir = await createSyntheticBundle({
      manifestPatch: { schema: 2 },
    });
    const badSchema = await verifyRuntimeBundle(badSchemaDir);
    expect(badSchema.ok).toBe(false);
    if (!badSchema.ok) {
      expect(badSchema.code).toBe("invalid-schema");
    }

    const validDir = await createSyntheticBundle();
    const badVersion = await verifyRuntimeBundle(validDir, { expectedVersion: "20.0.0" });
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) {
      expect(badVersion.code).toBe("version-mismatch");
    }

    const badCommit = await verifyRuntimeBundle(validDir, { expectedCommit: "0000000" });
    expect(badCommit.ok).toBe(false);
    if (!badCommit.ok) {
      expect(badCommit.code).toBe("commit-mismatch");
    }
  });

  it("verifies the real M0.1 OMP runtime bundle end-to-end", async () => {
    expect(fs.existsSync(path.join(REAL_M01_BUNDLE_DIR, BUNDLE_MANIFEST))).toBe(true);

    const result = await verifyRuntimeBundle(REAL_M01_BUNDLE_DIR, {
      expectedVersion: "19.8.9",
      expectedCommit: "c6884ae630a67e6ab7d59ebdab70db0f51e171da",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.manifest.ompVersion).toBe("19.8.9");
    expect(result.manifest.conptyVersion).toBe("1.24.260710001");
    expect(result.manifest.platform).toBe("win32-x64");
    expect(fs.existsSync(result.ompExePath)).toBe(true);
    expect(fs.existsSync(result.conptyDllPath)).toBe(true);
    expect(fs.existsSync(result.openConsolePath)).toBe(true);
  }, 30_000);
});
