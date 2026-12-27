import { strict as assert } from "node:assert";
import { childEnv } from "../profile.ts";
import type { Lab } from "./fixture.ts";

// Only the indicated PIDs. Never sum RSS or substitute a forced-GC sample.
export async function footprint(lab: Lab, pids: number[], settle = 2, count = 3) {
  if (process.platform !== "darwin") return null;
  const program = `
import ctypes as c,json,sys,time
proc=c.CDLL("/usr/lib/libproc.dylib",use_errno=True)
def read(pid):
 buf=(c.c_uint64*12)()
 if proc.proc_pid_rusage(pid,0,c.byref(buf))!=0:raise OSError(c.get_errno())
 return buf[9]
time.sleep(float(sys.argv[1]))
samples=[]
for _ in range(int(sys.argv[2])):
 samples.append([read(int(pid)) for pid in sys.argv[3:]])
 time.sleep(.25)
print(json.dumps(samples))
`;
  const child = Bun.spawn(
    ["python3", "-I", "-B", "-c", program, String(settle), String(count), ...pids.map(String)],
    {
      env: childEnv(lab.options),
      cwd: lab.p.workspace,
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  const rows = (await new Response(child.stdout).json()) as number[][];
  assert.equal(await child.exited, 0);
  return rows;
}
