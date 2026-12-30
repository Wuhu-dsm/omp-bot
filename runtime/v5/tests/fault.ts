import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadOptions } from "../profile.ts";
import { serve } from "../server/main.ts";

function barrier() {
  writeFileSync(join(process.env.V5_ROOT!, "barrier"), "reached", { flag: "wx" });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
  process.exit(71);
}

const hook = process.argv.at(-1);
if (
  hook !== "none" &&
  hook !== "afterSubmit" &&
  hook !== "beforeFinish" &&
  hook !== "afterAuthorize" &&
  hook !== "afterDecision" &&
  hook !== "beforeResolution" &&
  hook !== "duringResolution" &&
  hook !== "afterResolution" &&
  hook !== "afterFinish"
)
  throw Error("bad hook");
serve({ diagnostics: true, ...(hook !== "none" && { [hook]: barrier }) },
  process.argv.includes("--project") ? loadOptions(["--loopback", "--project"]) : undefined);
