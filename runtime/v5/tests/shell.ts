import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { compileClient, desktop, swiftCompile, swiftWork } from "./desktop.ts";

const project = join(import.meta.dir, "../../..");
const binary = join(swiftWork, "window");
let build: Promise<void> | undefined;

export function compileShell() {
  return (build ??= compile());
}

async function compile() {
  const swift = join(project, "clients/swift");
  const ui = join(swift, "UI");
  const source = readdirSync(ui, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".swift") && name !== "shell/Main.swift")
    .sort()
    .map((name) => join(ui, name));
  await swiftCompile([
    ...(await compileClient()),
    "-whole-module-optimization",
    ...source,
    ...["Shell", "Editor", "Transcript", "WindowJourney", "Reading", "Rich", "Usage", "Completion", "Attachments", "Queue", "Aside"].map((name) => join(swift, "Tests", name + ".swift")),
    "-o",
    binary,
  ]);
}

export async function windowCase<T = unknown>(action: string, root?: string) {
  const directory = root ?? mkdtempSync("/private/tmp/omp-view-");
  try {
    return await desktop<T>(directory, action, binary, join(project, "assets/desktop"));
  } finally {
    if (!root) rmSync(directory, { recursive: true, force: true });
  }
}
