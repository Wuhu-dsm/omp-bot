import type { DesktopProject } from "@omp-bot/contracts";
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, Folder, FolderOpen, GitBranch } from "lucide-react";
import { useState } from "react";
import { directoryName } from "./view-labels.js";

interface ProjectPickerProps {
  /** 当前选择的项目和该项目的已检出工作树。 */
  readonly project: DesktopProject | undefined;
  /** 目录选择与项目查询期间防止交叉切换。 */
  readonly busy: boolean;
  /** 已登记目录，仅允许通过宿主重新读取。 */
  readonly known: readonly string[];
  /** 通过原生选择器挑选目录。 */
  readonly pick: () => void;
  /** 选择当前项目、已知目录或已经存在的检出。 */
  readonly choose: (cwd: string) => void;
}

/** 欢迎页显示实际执行目录和真实检出；不切分支、不创建工作树。 */
export function ProjectPicker({ project, busy, known, pick, choose }: ProjectPickerProps) {
  const [open, setOpen] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const trees = project?.worktrees ?? [];
  const select = (cwd: string) => {
    setOpen(false);
    setTreeOpen(false);
    if (cwd !== project?.cwd) choose(cwd);
  };
  return (
    <section className="project-picker" aria-label="会话执行目录">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="pill project-pill"
            aria-label="选择已登记项目"
            title={project?.cwd}
            disabled={busy || !known.length}
          >
            <Folder size={14} />
            <span>{project ? directoryName(project.cwd) : "未选项目"}</span>
            <ChevronDown size={13} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="work-popover project-menu" sideOffset={7} align="start">
            <h2>已登记目录</h2>
            {known.map((cwd) => (
              <button
                type="button"
                key={cwd}
                onClick={() => select(cwd)}
                aria-current={cwd === project?.cwd ? "true" : undefined}
              >
                <Folder size={14} />
                <span>
                  {directoryName(cwd)}
                  <small>{cwd}</small>
                </span>
              </button>
            ))}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <Popover.Root open={treeOpen} onOpenChange={setTreeOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="pill project-pill"
            aria-label="选择工作树"
            disabled={busy || trees.length === 0}
            title={project?.branch ?? (trees.length ? "未检出分支" : "无 Git 工作树")}
          >
            <GitBranch size={14} />
            <span>{project?.branch ?? (trees.length ? "未检出分支" : "无 Git 工作树")}</span>
            <ChevronDown size={13} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="work-popover project-menu" sideOffset={7} align="start">
            <h2>已有工作树</h2>
            {trees.map(({ cwd, branch }) => (
              <button
                type="button"
                key={cwd}
                onClick={() => select(cwd)}
                aria-current={cwd === project?.cwd ? "true" : undefined}
              >
                <GitBranch size={14} />
                <span>
                  {branch ?? "未检出分支"}
                  <small>{cwd}</small>
                </span>
              </button>
            ))}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <button type="button" className="pill" onClick={pick} disabled={busy}>
        <FolderOpen size={14} />
        选择项目目录
      </button>
    </section>
  );
}
