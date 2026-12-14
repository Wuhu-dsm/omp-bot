import {
  type DesktopRequest,
  IPC_MAX_CONTROL_FRAME_BYTES,
  measureJsonUtf8Bytes,
  type UiCommand,
} from "@omp-bot/contracts";

/** 前端不能绕过宿主的整帧限额；超长草稿保留给用户缩减。 */
export function commandFrame(
  sessionId: string,
  command: UiCommand,
  confirmed?: readonly string[],
): Extract<DesktopRequest, { type: "command" }> {
  const envelope = { sessionId, clientRequestId: crypto.randomUUID(), command };
  const request =
    confirmed === undefined
      ? { type: "command" as const, envelope }
      : { type: "command" as const, envelope, confirmed };
  // Worker 派发帧还附带租约、操作及路由字段，留出封装开销。
  if (measureJsonUtf8Bytes(request) > IPC_MAX_CONTROL_FRAME_BYTES - 1024) {
    throw new Error("输入超出单次传输上限，请缩短后再提交。");
  }
  return request;
}
