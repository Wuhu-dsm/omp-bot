import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { compileClient, desktop, requireFixture, swiftCompile, swiftWork } from "./desktop.ts";

const project = join(import.meta.dir, "../../..");
export const shellBinary = process.env.OMP_TEST_WINDOW ?? join(swiftWork, "window");
let build: Promise<void> | undefined;

export function compileShell() {
  return (build ??= compile());
}

async function compile() {
  if (process.env.OMP_TEST_WINDOW) return requireFixture(shellBinary, process.env.OMP_TEST_WINDOW_SHA256);
  const swift = join(project, "clients/swift");
  const ui = join(swift, "UI");
  const source = readdirSync(ui, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".swift") && name !== "shell/Main.swift")
    .sort()
    .map((name) => join(ui, name));
  await swiftCompile([
    ...(await compileClient()),
    "-whole-module-optimization",
    "-num-threads", "4",
    ...source,
    ...["Shell", "ShellLayout", "ShellMotion", "Appearance", "ScenePixels", "ModelHub", "RuntimeSettings", "ProviderPanel", "QuickSelection", "SettingsRoutes", "Editor", "Transcript", "WindowJourney", "StartupChecks", "Reading", "Rich", "Usage", "Completion", "Attachments", "Queue", "Aside", "Project", "Paired", "Tools", "ProjectJourney", "ProjectSurfaces", "SessionJourney", "InputJourney", "InputChecks", "InputAside", "SessionReading", "SessionOwnership", "InputPrivacy", "CapabilityJourney", "InputPrediction", "InputReferences", "InputDocuments"].map((name) => join(swift, "Tests", name + ".swift")),
    "-o",
    shellBinary,
  ]);
}

export async function windowCase<T = unknown>(action: string, root?: string) {
  const directory = root ?? mkdtempSync("/private/tmp/omp-view-");
  try {
    return await desktop<T>(directory, action, shellBinary, join(project, "assets/desktop"));
  } finally {
    if (!root) rmSync(directory, { recursive: true, force: true });
  }
}
