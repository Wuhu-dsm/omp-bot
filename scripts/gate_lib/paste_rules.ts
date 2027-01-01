// Export public, immutable editor data only. The build never accepts clipboard data.
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

type Rules = {
  CREDENTIAL_PATTERNS: readonly { source: string; flags?: string }[];
  CONNECTION_URL_PASSWORD_RE: RegExp;
};

export async function writePasteRules(root: string | undefined, output: string) {
  if (!root || !isAbsolute(root)) throw Error("prepared SDK export required");
  const pkg = join(root, "packages/coding-agent");
  const manifest = await Bun.file(join(pkg, "package.json")).json();
  if (manifest.name !== "@oh-my-pi/pi-coding-agent" || manifest.version !== "19.8.14") throw Error("wrong SDK");
  const rules: Rules = await import(pathToFileURL(join(pkg, "src/secrets/patterns.ts")).href);
  const { MENTION_SCOPES } = await import(pathToFileURL(join(pkg, "src/autocomplete/mentions/scopes.ts")).href);
  const keys = (MENTION_SCOPES as { id: string; namespace?: string }[])
    .filter(scope => scope.id !== "secrets").map(scope => scope.namespace ?? "file");
  if (keys.length !== 6 || new Set(keys).size !== keys.length) throw Error("review localized reference tabs");
  const password = rules.CONNECTION_URL_PASSWORD_RE;
  const patterns = rules.CREDENTIAL_PATTERNS.map(({ source, flags }) => {
    if (flags && flags !== "i") throw Error("unsupported credential pattern flags");
    return flags ? "(?i:" + source + ")" : "(?:" + source + ")";
  });
  if (!patterns.length || !password.source.startsWith("^") || password.flags !== "i") throw Error("unexpected paste rules");
  // detectPastedSecrets scans embedded URLs by dropping the initial anchor.
  await Bun.write(output, `enum SDKEditor {
    static let scopes = ${JSON.stringify(keys)}
    static let credentials = ${JSON.stringify(patterns.join("|"))}
    static let connection = ${JSON.stringify("(?i)" + password.source.slice(1))}
}
`);
  return output;
}

if (import.meta.main) await writePasteRules(Bun.argv[2], Bun.argv[3]!);
