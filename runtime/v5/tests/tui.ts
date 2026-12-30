import { join } from "node:path";
import { existsSync, writeFileSync } from "node:fs";
import { childEnv, type Options } from "../profile.ts";
import { until } from "./fixture.ts";
import { localOnly } from "./host.ts";

// No startup message, print mode, RPC or test extension. Send input after first paint.
export async function openTUI(options: Options, config: string, flags: string[] = [], withContext = false,
  surface: { none?: boolean; commands?: boolean; roleModel?: string } = {}) {
  const { p, sdkRoot, project } = options;
  const cli = join(sdkRoot, "packages/coding-agent/src/cli.ts");
  const template = join(p.root, "empty.md");
  if (!project) writeFileSync(template, "{% if false %}empty{% endif %}\n");
  const decoder = new TextDecoder();
  let output = "";
  const defaults = (key: string, value: string) => flags.includes(key) ? [] : [key, value];
  const cliProcess = Bun.spawn([
    "/usr/bin/sandbox-exec", "-p", localOnly,
    process.execPath, "--no-env-file", "--no-install", "--config=" + join(config, "bunfig.toml"), cli,
    ...surface.roleModel ? [] : [...defaults("--provider", "kimi-code"), ...defaults("--model", "k3.2-flash"),
      "--api-key", "isolated-placeholder"],
    ...surface.commands ? [] : ["--no-tools"], "--no-lsp", "--no-title", "--no-extensions",
    "--no-prewalk", "--no-judge", "--offline", "--session-dir", p.sessions,
    ...surface.none ? [] : project ? defaults("--tools", "read,grep,glob,edit,write,bash") :
      ["--no-rules", "--no-skills", "--no-context-files", "--system-prompt-template", template],
    ...flags,
  ], {
    cwd: p.workspace,
    env: { ...childEnv(options), ...(!project && !withContext && { NULL_PROMPT: "true" }),
      ...(surface.roleModel && { KIMI_API_KEY: "isolated-placeholder" }),
      TERM: "xterm-256color", OMP_SKIP_SETUP: "1", PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
    terminal: {
      cols: 140, rows: 37,
      data(_, data) { output = (output + decoder.decode(data, { stream: true })).slice(-262144); },
    },
    timeout: 180000,
  });
  const terminal = cliProcess.terminal!;
  const screen = () => Bun.stripANSI(output);
  const paint = (text: string, stage = "paint") => until(() => {
    if (cliProcess.exitCode !== null) throw Error("TUI exited before " + stage);
    const current = screen();
    const index = current.indexOf(text);
    return index < 0 ? undefined : current.slice(index, index + text.length);
  }, 17000, "interactive TUI " + stage);
  const dispose = async () => {
    if (cliProcess.exitCode === null) cliProcess.kill("SIGKILL");
    await cliProcess.exited;
    terminal.close();
  };
  try {
    const at = flags.indexOf("--model");
    const selected = at >= 0 ? flags[at + 1] : surface.roleModel ?? "k3.2-flash";
    const titles: Record<string, string> = {
      "k3.2-flash": "K3.2 Flash", "k3.1-pro": "K3.1 Pro", "gpt-5.4-mini": "GPT-5.4 mini",
      "gpt-4.1-nano": "GPT-4.1 nano", "gpt-4": "GPT-4",
    };
    if (!selected) throw Error("missing model");
    await paint(titles[selected] ?? selected, "model");
  } catch (e) { await dispose(); throw e; }
  return {
    pid: cliProcess.pid, paint, screen, hasOsc(fragment: string) { return output.includes(fragment); },
    write(text: string) { terminal.write(text); },
    clear() { output = ""; },
    async close() {
      try {
        if (cliProcess.exitCode === null) terminal.write("\x04");
        await until(() => cliProcess.exitCode !== null, 7000, "normal TUI exit");
        if (await cliProcess.exited !== 0) throw Error("abnormal TUI exit");
      } finally { await dispose(); }
    },
    dispose,
  };
}

export async function tuiTurn(options: Options, config: string, prompt: string, first: string,
  answer: string, withContext: boolean) {
  const tty = await openTUI(options, config, [], withContext);
  try {
    tty.write(prompt);
    const draft = await tty.paint(prompt, "draft");
    if (tty.screen().includes(first) || existsSync(options.p.db)) throw Error("unexpected TUI profile or early answer");
    tty.clear();
    tty.write("\r");
    const partial = await tty.paint(first, "first delta");
    writeFileSync(join(options.p.root, "displayed"), partial, { flag: "wx" });
    const reply = await tty.paint(answer, "reply");
    await tty.close();
    return { pid: tty.pid, draft, reply };
  } catch (e) { await tty.dispose(); throw e; }
}
