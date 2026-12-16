/** 单元 D 短验收按调用、交付、回收三条独立链路取证。 */
import { promotionCases } from './verify-s15-jobs-promotion.mjs';
import { procCases } from './verify-s15-jobs-proc.mjs';
import { stopCases } from './verify-s15-jobs-stop.mjs';
import { waitCases } from './verify-s15-jobs-wait.mjs';

export const shortCases = [...promotionCases, ...waitCases, ...stopCases, ...procCases];
