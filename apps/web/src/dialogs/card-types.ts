import type { RendererSafeUiResponse } from "@omp-bot/contracts";

/** 子卡仅提交值；身份始终由独立锁定卡填写。 */
export type CardSubmit = (result: RendererSafeUiResponse["result"]) => Promise<void>;
