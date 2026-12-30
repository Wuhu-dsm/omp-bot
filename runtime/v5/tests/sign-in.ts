import authorization from "../authorizations.json";
import { join } from "node:path";
import { childEnv, type Options } from "../profile.ts";

export async function probe(options: Options, mode: "directory" | "actions") {
  const task = Bun.spawn([
    "/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network-outbound)",
    process.execPath, "--no-env-file", "--no-install", "--config=" + join(options.sdkRoot, "bunfig.toml"),
    join(import.meta.dir, "../../omp-adapter/tests/sign-in.ts"), mode,
    authorization.providers[0]!.id, authorization.providers[0]!.models[0]!,
  ], { env: childEnv(options), cwd: options.p.workspace, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  const output = await new Response(task.stdout).text();
  if (await task.exited !== 0) throw Error("failed SDK probe");
  return JSON.parse(output);
}
