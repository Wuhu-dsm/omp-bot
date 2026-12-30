import { expect } from "bun:test";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv, type Options } from "../profile.ts";
import { isolatedCommand } from "../project.ts";

export async function store(options: Options, title: string, value: string, action: "seed" | "check" | "removed") {
  const { sdkRoot, p } = options;
  const scratch = mkdtempSync(join(p.temp, "source-"));
  const source = join(p.agent, "secret-source"), active = join(p.agent, "desktop-secrets");
  const key = join(source, "master.fixture"), db = join(scratch, "agent.db");
  try {
    if (action === "seed") {
      mkdirSync(source, { mode: 0o700 });
      writeFileSync(key, randomBytes(32), { mode: 0o600, flag: "wx" });
    } else copyFileSync(join(active, "agent.db"), db);
    const probe = `
      const { root, source, scratch, title, value, action } = JSON.parse(await Bun.stdin.text());
      const { UserSecretStore } = await import(root + "/coding-agent/src/secrets/store.ts");
      const { CredentialCipher } = await import(root + "/ai/src/auth/credential-cipher.ts");
      const cipher = new CredentialCipher(new Uint8Array(await Bun.file(source).arrayBuffer()));
      const vault = await UserSecretStore.open(scratch, {cipher});
      if (action === "seed") {
        vault.set(title, value);
        vault.set("unauthorized-entry", crypto.randomUUID());
      } else if (action === "check") {
        if (vault.get(title) !== value || vault.listMeta().length !== 1) throw Error("wrong SDK secret");
      } else if (vault.has(title)) throw Error("failed to remove alias");
      vault.close();
    `;
    const child = Bun.spawn([...isolatedCommand(options, true), "--no-env-file", "--no-install",
      "--config=" + join(sdkRoot, "bunfig.toml"), "--eval", probe], {
      cwd: p.home, env: childEnv(options), stdout: "ignore", stderr: "inherit",
      stdin: Buffer.from(JSON.stringify({ root: join(sdkRoot, "packages"), source: key, scratch, title, value, action })),
    });
    expect(await child.exited).toBe(0);
    if (action === "seed") copyFileSync(db, join(source, "agent.db"));
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
