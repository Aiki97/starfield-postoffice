/** 投递失败的处置决策。
 *
 * 前端原来把三种失败压成两种（4xx / 其它），第三种——请求到达服务端但没存下——
 * 被当成网络抖动，于是「寄出成功」被显示给用户，而那封信根本不存在。
 *
 * 这里只做判定，不做副作用；副作用留在调用方，判定才可被测试。
 */

/** 服务端明确拒绝：配额、重复投递、内容不合规。停在写信页，原样转达服务端的话。 */
const REJECTED_MIN = 400;
const REJECTED_MAX = 499;
/** 请求到了服务端但没保存成功（磁盘不可写、库只读）。可以重试，但不能算寄出。 */
const LOST_MIN = 500;

/** 投递失败的唯一处置结果。 */
export type SubmitFailureDecision =
  | { action: 'stop'; message: string }
  | { action: 'degrade'; notice: string };

/** 降级本地时必须在界面上说清楚的那句话。 */
export const LOCAL_ONLY_NOTICE = '网络中断，这封信暂存在本机，尚未送达星空';

/** 服务端 5xx 时对用户说的话。不复述状态码：用户改不了磁盘。 */
export const LOST_MESSAGE = '信件没能送达，请再试一次';

/**
 * 判定一次投递失败该如何处置。
 *
 * 判据只有一条：错误上有没有服务端给的状态码。有就是「服务端回过话」，
 * 按 4xx/5xx 分两路；没有就是「不知道请求有没有到」，只能降级，且必须标注未送达。
 *
 * @param error - `submitStar` 抛出的任意异常。
 * @returns 停在写信页（带文案），或降级本地（带未送达提示）。
 */
export function decideSubmitFailure(error: unknown): SubmitFailureDecision {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  const hasStatus = typeof status === 'number' && Number.isFinite(status);

  if (!hasStatus) {
    // 没有状态码 = 连不上服务端。不能声称寄出，但也不该拦着用户写完。
    return { action: 'degrade', notice: LOCAL_ONLY_NOTICE };
  }
  if (status >= REJECTED_MIN && status <= REJECTED_MAX) {
    const message = (error as { message?: unknown }).message;
    return { action: 'stop', message: typeof message === 'string' && message ? message : '这封信没有被接收' };
  }
  if (status >= LOST_MIN) {
    return { action: 'stop', message: LOST_MESSAGE };
  }
  // 3xx 及以下不是正常投递路径，按「没送达」处理，不给用户看状态码。
  return { action: 'stop', message: LOST_MESSAGE };
}
