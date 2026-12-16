/** 一封信的投递状态：它是否真的被服务端收下。
 *
 * 断网时信只写进了本机。结果页的「尚未送达」是一次性的：
 * 刷新或重启之后结果页不在了，星图上必须仍然能把它和正常投递的信区分开。
 *
 * 未知项 0003（星穹邮局）/ 0010（基座）：一次性提示不是持久状态。
 * 这里只做纯判定；读写与渲染留在调用方，判定才可被测试。
 */

/** sent = 服务端已收下；local = 只在本机，尚未送达星空。 */
export type DeliveryState = 'sent' | 'local';

/** 旧数据没有 delivery 字段：当时断网降级的信也无从分辨，只能按 sent 读。 */
export const LEGACY_LETTER_DELIVERY: DeliveryState = 'sent';

/** 星图上未送达信件的可见角标。 */
export const UNDELIVERED_BADGE = '未送达 · 仅在本机';

/** 把持久化数据里的 delivery 归一化：只认 'local'，缺省/脏值一律按 sent。 */
export function normalizeDelivery(delivery: unknown): DeliveryState {
  return delivery === 'local' ? 'local' : 'sent';
}

/** 星图上这封信要不要标未送达；sent 返回 null，不打扰正常信件。 */
export function deliveryBadge(delivery: unknown): string | null {
  return normalizeDelivery(delivery) === 'local' ? UNDELIVERED_BADGE : null;
}

/** 写进本地时要落下的投递状态：降级=local，只有服务端收下才是 sent。 */
export function deliveryForSubmit(localOnly: boolean): DeliveryState {
  return localOnly ? 'local' : 'sent';
}
