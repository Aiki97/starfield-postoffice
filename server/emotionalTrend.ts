/**
 * 星穹邮局 · 情绪趋势分析（服务端纯函数，单文件）
 *
 * 功能：从用户最近的几封信（均带 VAD 连续维度）里识别"低落趋势"，
 * 只在确实出现信号时返回一条温柔提醒（level=low/care）。
 * 不做诊断、不做评判——只是让"被持续的情绪困住"这句话，被温柔地接住。
 *
 * 输入：按时间倒序的用户情绪记录（最近在前）。字段名与 emotions 表列一致。
 * 输出：MoodTrend。level 语义：
 * - none：无信号（不打扰，也绝不显示任何提醒）
 * - low ：一次式低落/沉重（轻轻一句）
 * - care：持续低落（完整提醒 + 求助通道）
 *
 * 阈值均为常量，便于按人测效果调整。
 */

/** 趋势窗口：只看最近 N 封 */
export const MOOD_WINDOW = 5;
/** 效价 ≤ 此值视为低落 */
export const LOW_VALENCE = 4;
/** 重量 ≥ 此值视为沉重 */
export const HEAVY_WEIGHT = 8;

export interface EmotionRecord {
  valence?: number | null;
  weight?: number | null;
  intensity?: number | null;
  emotion_type?: string | null;
}

export interface MoodTrend {
  level: 'none' | 'low' | 'care';
  count: number;
  windowCount: number;
  avgValence: number;
  lowCount: number;
  lastType: string;
  message?: string;
}

/** 文案：克制、具体、不评判。care 附求助通道（crisis 之外的渐进层） */
const MESSAGES: Record<'low' | 'care', string> = {
  low: '最近的心事有一点重。别急，星星记得你说过的每句话——慢慢来，这里一直有你。',
  care:
    '这些日子你塞给星星的心事，比以往沉了一些。星星会一直静静陪着你。' +
    '要是实在撑不住，也有些时刻，把重量分给别人是勇敢的——' +
    '全国心理援助热线 12356，24 小时都有人在。',
};

const clampValence = (v: unknown): number => {
  const n = typeof v === 'number' ? v : 5;
  return Number.isFinite(n) ? n : 5;
};

/** 由记录列表判定当前趋势（records 需按 created_at 倒序，最近在前） */
export const computeMoodTrend = (records: EmotionRecord[]): MoodTrend => {
  const count = records.length;
  if (count === 0) return { level: 'none', count, windowCount: 0, avgValence: 0, lowCount: 0, lastType: '' };

  const window = records.slice(0, MOOD_WINDOW);
  const windowCount = window.length;
  const avgValence = window.reduce((sum, r) => sum + clampValence(r.valence), 0) / windowCount;
  const lowCount = window.filter((r) => clampValence(r.valence) <= LOW_VALENCE).length;

  const last = records[0];
  const lastType = (last.emotion_type as string) || '';
  const lastValence = clampValence(last.valence);
  const lastWeight = typeof last.weight === 'number' ? last.weight : 5;

  // 持续低落：至少 3 封、窗口均分 ≤4、且过半是低效价 → 值得被郑重接住
  if (count >= 3 && avgValence <= 4 && lowCount >= Math.max(2, Math.ceil(windowCount / 2))) {
    return { level: 'care', count, windowCount, avgValence, lowCount, lastType, message: MESSAGES.care };
  }
  // 短期信号：最近一封明显低落/沉重，或连续低落的雏形
  if (lastValence <= 3 || lastWeight >= HEAVY_WEIGHT || (count >= 2 && lowCount >= 2 && avgValence <= 5)) {
    return { level: 'low', count, windowCount, avgValence, lowCount, lastType, message: MESSAGES.low };
  }
  return { level: 'none', count, windowCount, avgValence, lowCount, lastType };
};