import {
  JOB_EXTENDED_LIMIT_INFO_SIZE,
  JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
  JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
  PROCESS_SET_QUOTA,
  PROCESS_TERMINATE,
  Win32Error,
  getKernel32,
  isNonNullHandle,
  type JobObjectExtendedLimitInfoStruct,
  type Win32Handle,
} from "./kernel32";

function createKillOnCloseInfo(): JobObjectExtendedLimitInfoStruct {
  return {
    BasicLimitInformation: {
      PerProcessUserTimeLimit: 0,
      PerJobUserTimeLimit: 0,
      LimitFlags: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
      MinimumWorkingSetSize: 0,
      MaximumWorkingSetSize: 0,
      ActiveProcessLimit: 0,
      Affinity: 0,
      PriorityClass: 0,
      SchedulingClass: 0,
    },
    IoInfo: {
      ReadOperationCount: 0,
      WriteOperationCount: 0,
      OtherOperationCount: 0,
      ReadTransferCount: 0,
      WriteTransferCount: 0,
      OtherTransferCount: 0,
    },
    ProcessMemoryLimit: 0,
    JobMemoryLimit: 0,
    PeakProcessMemoryUsed: 0,
    PeakJobMemoryUsed: 0,
  };
}

export class WindowsJobObject {
  #handle: Win32Handle | null;
  #closed = false;

  constructor() {
    const k32 = getKernel32();
    const handle = k32.CreateJobObjectW(null, null);
    if (!isNonNullHandle(handle)) {
      throw new Win32Error("CreateJobObjectW", k32.GetLastError());
    }

    const ok = k32.SetInformationJobObject(
      handle,
      JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
      createKillOnCloseInfo(),
      JOB_EXTENDED_LIMIT_INFO_SIZE,
    );
    if (ok === 0) {
      const errCode = k32.GetLastError();
      k32.CloseHandle(handle);
      throw new Win32Error("SetInformationJobObject", errCode, "JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE");
    }

    this.#handle = handle;
  }

  get isClosed(): boolean {
    return this.#closed;
  }

  assignProcessHandle(processHandle: unknown): void {
    if (this.#closed || this.#handle === null) {
      throw new Error("Cannot assign process to a closed WindowsJobObject");
    }
    if (
      processHandle === null ||
      processHandle === undefined ||
      processHandle === 0 ||
      processHandle === 0n
    ) {
      throw new Error("Invalid Win32 process handle");
    }

    const k32 = getKernel32();
    const ok = k32.AssignProcessToJobObject(this.#handle, processHandle);
    if (ok === 0) {
      throw new Win32Error("AssignProcessToJobObject", k32.GetLastError());
    }
  }

  assignProcessId(pid: number): void {
    if (this.#closed || this.#handle === null) {
      throw new Error("Cannot assign process ID to a closed WindowsJobObject");
    }
    if (!Number.isInteger(pid) || pid <= 0) {
      throw new RangeError(`Invalid Windows process ID: ${String(pid)}`);
    }

    const k32 = getKernel32();
    const hProcess = k32.OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
    if (!isNonNullHandle(hProcess)) {
      throw new Win32Error("OpenProcess", k32.GetLastError(), `pid=${pid}`);
    }

    try {
      this.assignProcessHandle(hProcess);
    } finally {
      k32.CloseHandle(hProcess);
    }
  }

  close(): void {
    if (this.#closed || this.#handle === null) {
      return;
    }
    const handle = this.#handle;
    this.#handle = null;
    this.#closed = true;
    getKernel32().CloseHandle(handle);
  }
}
