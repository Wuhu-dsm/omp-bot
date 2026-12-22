import koffi from "koffi";
import type { KoffiFunc } from "koffi";

export type Win32Handle = bigint;

export const STILL_ACTIVE = 259;
export const WAIT_OBJECT_0 = 0x00000000;
export const WAIT_TIMEOUT = 0x00000102;
export const WAIT_FAILED = 0xffffffff;

export const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS = 9;
export const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

export const PROCESS_TERMINATE = 0x0001;
export const PROCESS_SET_QUOTA = 0x0100;
export const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

export const CREATE_SUSPENDED = 0x00000004;
export const CREATE_UNICODE_ENVIRONMENT = 0x00000400;
export const EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
export const PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016;

export const STARTF_USESHOWWINDOW = 0x00000001;
export const STARTF_USESTDHANDLES = 0x00000100;
export const SW_HIDE = 0;

export const RESUME_THREAD_FAILED = 0xffffffff;

export class Win32Error extends Error {
  readonly code: number;

  constructor(operation: string, code: number, detail?: string) {
    const suffix = detail ? ` (${detail})` : "";
    super(`${operation} failed with Win32 error ${code}${suffix}`);
    this.name = "Win32Error";
    this.code = code;
  }
}

export class HResultError extends Error {
  readonly hresult: number;

  constructor(operation: string, hresult: number) {
    const hex = (hresult >>> 0).toString(16).padStart(8, "0");
    super(`${operation} failed with HRESULT 0x${hex}`);
    this.name = "HResultError";
    this.hresult = hresult;
  }
}

export interface CoordStruct {
  X: number;
  Y: number;
}

export interface StartupInfoWStruct {
  cb: number;
  lpReserved: null;
  lpDesktop: null;
  lpTitle: null;
  dwX: number;
  dwY: number;
  dwXSize: number;
  dwYSize: number;
  dwXCountChars: number;
  dwYCountChars: number;
  dwFillAttribute: number;
  dwFlags: number;
  wShowWindow: number;
  cbReserved2: number;
  lpReserved2: null;
  hStdInput: null;
  hStdOutput: null;
  hStdError: null;
}

export interface StartupInfoExWStruct {
  StartupInfo: StartupInfoWStruct;
  lpAttributeList: Buffer;
}

export interface ProcessInformationStruct {
  hProcess: Win32Handle | null;
  hThread: Win32Handle | null;
  dwProcessId: number;
  dwThreadId: number;
}

export interface ProcessMemoryCountersExStruct {
  cb: number;
  PageFaultCount: number;
  PeakWorkingSetSize: number | bigint;
  WorkingSetSize: number | bigint;
  QuotaPeakPagedPoolUsage: number | bigint;
  QuotaPagedPoolUsage: number | bigint;
  QuotaPeakNonPagedPoolUsage: number | bigint;
  QuotaNonPagedPoolUsage: number | bigint;
  PagefileUsage: number | bigint;
  PeakPagefileUsage: number | bigint;
  PrivateUsage: number | bigint;
}

export interface JobObjectExtendedLimitInfoStruct {
  BasicLimitInformation: {
    PerProcessUserTimeLimit: number;
    PerJobUserTimeLimit: number;
    LimitFlags: number;
    MinimumWorkingSetSize: number;
    MaximumWorkingSetSize: number;
    ActiveProcessLimit: number;
    Affinity: number;
    PriorityClass: number;
    SchedulingClass: number;
  };
  IoInfo: {
    ReadOperationCount: number;
    WriteOperationCount: number;
    OtherOperationCount: number;
    ReadTransferCount: number;
    WriteTransferCount: number;
    OtherTransferCount: number;
  };
  ProcessMemoryLimit: number;
  JobMemoryLimit: number;
  PeakProcessMemoryUsed: number;
  PeakJobMemoryUsed: number;
}

export const COORD_STRUCT = koffi.struct({
  X: "int16",
  Y: "int16",
});

export const STARTUPINFOW_STRUCT = koffi.struct({
  cb: "uint32",
  lpReserved: "void *",
  lpDesktop: "void *",
  lpTitle: "void *",
  dwX: "uint32",
  dwY: "uint32",
  dwXSize: "uint32",
  dwYSize: "uint32",
  dwXCountChars: "uint32",
  dwYCountChars: "uint32",
  dwFillAttribute: "uint32",
  dwFlags: "uint32",
  wShowWindow: "uint16",
  cbReserved2: "uint16",
  lpReserved2: "void *",
  hStdInput: "void *",
  hStdOutput: "void *",
  hStdError: "void *",
});

export const STARTUPINFOEXW_STRUCT = koffi.struct({
  StartupInfo: STARTUPINFOW_STRUCT,
  lpAttributeList: "void *",
});

export const PROCESS_INFORMATION_STRUCT = koffi.struct({
  hProcess: "void *",
  hThread: "void *",
  dwProcessId: "uint32",
  dwThreadId: "uint32",
});

const IO_COUNTERS_STRUCT = koffi.struct({
  ReadOperationCount: "uint64",
  WriteOperationCount: "uint64",
  OtherOperationCount: "uint64",
  ReadTransferCount: "uint64",
  WriteTransferCount: "uint64",
  OtherTransferCount: "uint64",
});

const JOB_BASIC_LIMIT_INFO_STRUCT = koffi.struct({
  PerProcessUserTimeLimit: "int64",
  PerJobUserTimeLimit: "int64",
  LimitFlags: "uint32",
  MinimumWorkingSetSize: "uintptr",
  MaximumWorkingSetSize: "uintptr",
  ActiveProcessLimit: "uint32",
  Affinity: "uintptr",
  PriorityClass: "uint32",
  SchedulingClass: "uint32",
});

export const JOB_EXTENDED_LIMIT_INFO_STRUCT = koffi.struct({
  BasicLimitInformation: JOB_BASIC_LIMIT_INFO_STRUCT,
  IoInfo: IO_COUNTERS_STRUCT,
  ProcessMemoryLimit: "uintptr",
  JobMemoryLimit: "uintptr",
  PeakProcessMemoryUsed: "uintptr",
  PeakJobMemoryUsed: "uintptr",
});

export const PROCESS_MEMORY_COUNTERS_EX_STRUCT = koffi.struct({
  cb: "uint32",
  PageFaultCount: "uint32",
  PeakWorkingSetSize: "uintptr",
  WorkingSetSize: "uintptr",
  QuotaPeakPagedPoolUsage: "uintptr",
  QuotaPagedPoolUsage: "uintptr",
  QuotaPeakNonPagedPoolUsage: "uintptr",
  QuotaNonPagedPoolUsage: "uintptr",
  PagefileUsage: "uintptr",
  PeakPagefileUsage: "uintptr",
  PrivateUsage: "uintptr",
});

export const POINTER_SIZE = koffi.sizeof("void *");
export const STARTUPINFOEXW_SIZE = koffi.sizeof(STARTUPINFOEXW_STRUCT);
export const JOB_EXTENDED_LIMIT_INFO_SIZE = koffi.sizeof(JOB_EXTENDED_LIMIT_INFO_STRUCT);
export const PROCESS_MEMORY_COUNTERS_EX_SIZE = koffi.sizeof(PROCESS_MEMORY_COUNTERS_EX_STRUCT);

export interface Kernel32Bindings {
  GetLastError: KoffiFunc<() => number>;
  CloseHandle: KoffiFunc<(handle: Win32Handle) => number>;
  GetCurrentProcess: KoffiFunc<() => Win32Handle>;
  GetProcessHandleCount: KoffiFunc<(processHandle: Win32Handle, countOut: [number]) => number>;
  OpenProcess: KoffiFunc<(desiredAccess: number, inheritHandle: number, processId: number) => Win32Handle | null>;
  GetExitCodeProcess: KoffiFunc<(processHandle: Win32Handle, exitCodeOut: [number]) => number>;
  K32GetProcessMemoryInfo: KoffiFunc<
    (processHandle: Win32Handle, counters: ProcessMemoryCountersExStruct, cb: number) => number
  > | null;
  CreateJobObjectW: KoffiFunc<(securityAttributes: null, name: string | null) => Win32Handle | null>;
  SetInformationJobObject: KoffiFunc<
    (
      jobHandle: Win32Handle,
      infoClass: number,
      info: JobObjectExtendedLimitInfoStruct,
      infoLength: number,
    ) => number
  >;
  AssignProcessToJobObject: KoffiFunc<(jobHandle: Win32Handle, processHandle: unknown) => number>;
  CreatePipe: KoffiFunc<
    (
      readPipeOut: [Win32Handle | null],
      writePipeOut: [Win32Handle | null],
      securityAttributes: null,
      size: number,
    ) => number
  >;
  InitializeProcThreadAttributeList: KoffiFunc<
    (attributeList: Buffer | null, attributeCount: number, flags: number, sizeInOut: [number]) => number
  >;
  UpdateProcThreadAttribute: KoffiFunc<
    (
      attributeList: Buffer,
      flags: number,
      attribute: number,
      value: Win32Handle,
      size: number,
      previousValue: null,
      returnSize: null,
    ) => number
  >;
  DeleteProcThreadAttributeList: KoffiFunc<(attributeList: Buffer) => void>;
  CreateProcessW: KoffiFunc<
    (
      applicationName: string | null,
      commandLine: Buffer,
      processAttributes: null,
      threadAttributes: null,
      inheritHandles: number,
      creationFlags: number,
      environment: Buffer,
      currentDirectory: string,
      startupInfo: StartupInfoExWStruct,
      processInfoOut: ProcessInformationStruct,
    ) => number
  >;
  ResumeThread: KoffiFunc<(threadHandle: Win32Handle) => number>;
  TerminateProcess: KoffiFunc<(processHandle: Win32Handle, exitCode: number) => number>;
  WaitForSingleObject: KoffiFunc<(handle: Win32Handle, timeoutMs: number) => number>;
  ReadFile: KoffiFunc<
    (
      fileHandle: Win32Handle,
      buffer: Buffer,
      bytesToRead: number,
      bytesReadOut: Uint32Array,
      overlapped: null,
    ) => number
  >;
  WriteFile: KoffiFunc<
    (
      fileHandle: Win32Handle,
      buffer: Uint8Array,
      bytesToWrite: number,
      bytesWrittenOut: Uint32Array,
      overlapped: null,
    ) => number
  >;
  CancelIoEx: KoffiFunc<(fileHandle: Win32Handle, overlapped: null) => number>;
}

let cachedKernel32: Kernel32Bindings | null = null;

export function assertWindowsPlatform(): void {
  if (process.platform !== "win32") {
    throw new Error(`Windows native bridge requires win32 platform (current: ${process.platform})`);
  }
}

export function isNonNullHandle(handle: unknown): handle is Win32Handle {
  return typeof handle === "bigint" && handle !== 0n;
}

export function getKernel32(): Kernel32Bindings {
  assertWindowsPlatform();
  if (cachedKernel32 !== null) {
    return cachedKernel32;
  }

  const lib = koffi.load("kernel32.dll");

  let k32GetProcessMemoryInfo: Kernel32Bindings["K32GetProcessMemoryInfo"] = null;
  try {
    k32GetProcessMemoryInfo = lib.func("__stdcall", "K32GetProcessMemoryInfo", "int32", [
      "void *",
      koffi.inout(koffi.pointer(PROCESS_MEMORY_COUNTERS_EX_STRUCT)),
      "uint32",
    ]) as Kernel32Bindings["K32GetProcessMemoryInfo"];
  } catch {
    k32GetProcessMemoryInfo = null;
  }

  cachedKernel32 = {
    GetLastError: lib.func("__stdcall", "GetLastError", "uint32", []) as Kernel32Bindings["GetLastError"],
    CloseHandle: lib.func("__stdcall", "CloseHandle", "int32", ["void *"]) as Kernel32Bindings["CloseHandle"],
    GetCurrentProcess: lib.func(
      "__stdcall",
      "GetCurrentProcess",
      "void *",
      [],
    ) as Kernel32Bindings["GetCurrentProcess"],
    GetProcessHandleCount: lib.func("__stdcall", "GetProcessHandleCount", "int32", [
      "void *",
      koffi.out(koffi.pointer("uint32")),
    ]) as Kernel32Bindings["GetProcessHandleCount"],
    OpenProcess: lib.func("__stdcall", "OpenProcess", "void *", [
      "uint32",
      "int32",
      "uint32",
    ]) as Kernel32Bindings["OpenProcess"],
    GetExitCodeProcess: lib.func("__stdcall", "GetExitCodeProcess", "int32", [
      "void *",
      koffi.out(koffi.pointer("uint32")),
    ]) as Kernel32Bindings["GetExitCodeProcess"],
    K32GetProcessMemoryInfo: k32GetProcessMemoryInfo,
    CreateJobObjectW: lib.func("__stdcall", "CreateJobObjectW", "void *", [
      "void *",
      "str16",
    ]) as Kernel32Bindings["CreateJobObjectW"],
    SetInformationJobObject: lib.func("__stdcall", "SetInformationJobObject", "int32", [
      "void *",
      "int32",
      koffi.pointer(JOB_EXTENDED_LIMIT_INFO_STRUCT),
      "uint32",
    ]) as Kernel32Bindings["SetInformationJobObject"],
    AssignProcessToJobObject: lib.func("__stdcall", "AssignProcessToJobObject", "int32", [
      "void *",
      "void *",
    ]) as Kernel32Bindings["AssignProcessToJobObject"],
    CreatePipe: lib.func("__stdcall", "CreatePipe", "int32", [
      koffi.out(koffi.pointer("void *")),
      koffi.out(koffi.pointer("void *")),
      "void *",
      "uint32",
    ]) as Kernel32Bindings["CreatePipe"],
    InitializeProcThreadAttributeList: lib.func("__stdcall", "InitializeProcThreadAttributeList", "int32", [
      "void *",
      "uint32",
      "uint32",
      koffi.inout(koffi.pointer("uintptr")),
    ]) as Kernel32Bindings["InitializeProcThreadAttributeList"],
    UpdateProcThreadAttribute: lib.func("__stdcall", "UpdateProcThreadAttribute", "int32", [
      "void *",
      "uint32",
      "uintptr",
      "void *",
      "uintptr",
      "void *",
      "void *",
    ]) as Kernel32Bindings["UpdateProcThreadAttribute"],
    DeleteProcThreadAttributeList: lib.func("__stdcall", "DeleteProcThreadAttributeList", "void", [
      "void *",
    ]) as Kernel32Bindings["DeleteProcThreadAttributeList"],
    CreateProcessW: lib.func("__stdcall", "CreateProcessW", "int32", [
      "str16",
      "void *",
      "void *",
      "void *",
      "int32",
      "uint32",
      "void *",
      "str16",
      koffi.pointer(STARTUPINFOEXW_STRUCT),
      koffi.out(koffi.pointer(PROCESS_INFORMATION_STRUCT)),
    ]) as Kernel32Bindings["CreateProcessW"],
    ResumeThread: lib.func("__stdcall", "ResumeThread", "uint32", ["void *"]) as Kernel32Bindings["ResumeThread"],
    TerminateProcess: lib.func("__stdcall", "TerminateProcess", "int32", [
      "void *",
      "uint32",
    ]) as Kernel32Bindings["TerminateProcess"],
    WaitForSingleObject: lib.func("__stdcall", "WaitForSingleObject", "uint32", [
      "void *",
      "uint32",
    ]) as Kernel32Bindings["WaitForSingleObject"],
    ReadFile: lib.func("__stdcall", "ReadFile", "int32", [
      "void *",
      "void *",
      "uint32",
      koffi.out(koffi.pointer("uint32")),
      "void *",
    ]) as Kernel32Bindings["ReadFile"],
    WriteFile: lib.func("__stdcall", "WriteFile", "int32", [
      "void *",
      "void *",
      "uint32",
      koffi.out(koffi.pointer("uint32")),
      "void *",
    ]) as Kernel32Bindings["WriteFile"],
    CancelIoEx: lib.func("__stdcall", "CancelIoEx", "int32", [
      "void *",
      "void *",
    ]) as Kernel32Bindings["CancelIoEx"],
  };

  return cachedKernel32;
}

export function closeHandleSafe(handle: Win32Handle | null): void {
  if (handle === null) {
    return;
  }
  getKernel32().CloseHandle(handle);
}
