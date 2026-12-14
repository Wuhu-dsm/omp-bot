import type { DesktopProject } from "@omp-bot/contracts";
import { useRef, useState } from "react";
import type { WorkbenchConnection } from "./connection.js";
import { projectOptions } from "./read-models.js";

/** 只提交由宿主选择或已登记的路径，取消不更换执行目录。 */
export function useProject(connection: WorkbenchConnection, initial: DesktopProject | undefined) {
  const [project, setProject] = useState<DesktopProject>();
  const [issue, setIssue] = useState<string>();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const run = async (read: () => Promise<DesktopProject | null>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setIssue(undefined);
    try {
      const chosen = await read();
      if (chosen) setProject(chosen);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : "无法读取所选目录。");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  return {
    project: project ?? initial,
    issue,
    busy,
    pick: () => void run(() => connection.bridge.request({ type: "pick" })),
    choose: (cwd: string) =>
      void run(() => connection.queries.fetchQuery(projectOptions(connection.bridge, cwd))),
  };
}
