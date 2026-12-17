import { execFile } from "node:child_process";

/** POSIX 进程快照中的单条进程记录。 */
export interface PosixProcessEntry {
  /** 操作系统进程 ID。 */
  pid: number;
  /** 父进程 ID。 */
  ppid: number;
  /** 进程组 ID。 */
  pgid: number;
  /** 命令行（macOS 带 `-E` 时末尾附带进程环境变量）。 */
  command: string;
}

/** 单个 Worker 对应的 POSIX 清理目标集合。 */
export interface PosixTreeSelection {
  /** 需强制终止的子孙及同会话后台进程 PID（不含根自身与守护进程子树）。 */
  descendants: number[];
  /** 根进程在本次快照中是否仍然存活。 */
  rootAlive: boolean;
}

const DAEMON_COMMAND_PATTERN = /(?:^|[\s"])__omp_worker_daemon(?:[\s"]|$)/;
const PS_LINE_PATTERN = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*(.*)$/;
const PS_TIMEOUT_MS = 5_000;

/** 解析 `ps -o pid=,ppid=,pgid=,command=` 输出为结构化进程表。 */
export function parsePosixProcessTable(output: string): PosixProcessEntry[] {
  const entries: PosixProcessEntry[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = PS_LINE_PATTERN.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    const pgid = Number(match[3]);
    if (Number.isInteger(pid) && pid > 0) {
      entries.push({ pid, ppid, pgid, command: match[4] ?? "" });
    }
  }
  return entries;
}

/**
 * 筛选属于 `rootPid` 的普通派生进程，同时始终排除 `__omp_worker_daemon` 及其全部子树。
 * macOS 下内嵌 Bash 会将 `&` / `nohup` 子进程放进独立进程组，且 Worker 崩溃后子进程会被 PID 1 收养，
 * 因此同时匹配直系父子链、同进程组成员与携带 `OMP_BASH_SESSION=<id>@<rootPid>` 标记的进程。
 */
export function selectPosixOwnedDescendants(
  entries: readonly PosixProcessEntry[],
  rootPid: number,
  selfPid: number = process.pid,
): PosixTreeSelection {
  const children = new Map<number, PosixProcessEntry[]>();
  const excluded = new Set<number>();
  let rootAlive = false;

  for (const entry of entries) {
    if (entry.pid === rootPid) rootAlive = true;
    const list = children.get(entry.ppid);
    if (list) list.push(entry);
    else children.set(entry.ppid, [entry]);
    if (DAEMON_COMMAND_PATTERN.test(entry.command)) excluded.add(entry.pid);
  }

  // 共享守护进程及其拉起的命名服务整体豁免，避免单会话崩溃误杀项目服务。
  const excludeQueue = [...excluded];
  while (excludeQueue.length > 0) {
    const current = excludeQueue.pop()!;
    for (const child of children.get(current) ?? []) {
      if (!excluded.has(child.pid)) {
        excluded.add(child.pid);
        excludeQueue.push(child.pid);
      }
    }
  }

  const sessionTagPattern = new RegExp(`(?:^|\\s)OMP_BASH_SESSION=\\S+@${rootPid}(?:\\s|$)`);
  const owned = new Set<number>();
  const queue: number[] = [];
  const enqueue = (pid: number): void => {
    if (pid <= 1 || pid === rootPid || pid === selfPid || excluded.has(pid) || owned.has(pid)) return;
    owned.add(pid);
    queue.push(pid);
  };

  for (const entry of entries) {
    if (excluded.has(entry.pid)) continue;
    if (entry.ppid === rootPid || (entry.pgid === rootPid && entry.pid !== rootPid) || sessionTagPattern.test(entry.command)) {
      enqueue(entry.pid);
    }
  }
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (const child of children.get(current) ?? []) enqueue(child.pid);
  }
  return { descendants: [...owned], rootAlive };
}

function killQuiet(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // 进程或进程组已退出
  }
}

function readPosixProcessTable(): Promise<PosixProcessEntry[] | null> {
  const args = process.platform === "darwin"
    ? ["-Eww", "-x", "-o", "pid=,ppid=,pgid=,command="]
    : ["-axww", "-o", "pid=,ppid=,pgid=,command="];
  return new Promise((resolve) => {
    execFile("/bin/ps", args, { encoding: "utf-8", timeout: PS_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? null : parsePosixProcessTable(stdout));
    });
  });
}

/** 强杀 POSIX Worker 及其普通派生进程（含独立进程组与已重托管的 `&`/`nohup`），始终排除共享守护进程分支。 */
export async function forceKillPosixTree(pid: number, rootExited = false): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) return;
  const first = await readPosixProcessTable();
  const initial = first ? selectPosixOwnedDescendants(first, pid) : null;

  if (!rootExited) {
    killQuiet(-pid);
    killQuiet(pid);
  } else {
    killQuiet(-pid);
  }
  if (initial) {
    for (const target of initial.descendants) killQuiet(target);
  }
  // 复查一次快照，收尾根进程退出瞬间刚派生出的后代。
  if (!rootExited || (initial && (initial.descendants.length > 0 || initial.rootAlive))) {
    const second = await readPosixProcessTable();
    if (second) {
      for (const target of selectPosixOwnedDescendants(second, pid).descendants) killQuiet(target);
    }
  }
}
