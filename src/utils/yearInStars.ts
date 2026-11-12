import type { StarLetter } from '../store/starStore';

/** 年度星轨统计结果（纯函数，便于测试与复用） */
export interface YearInStarsSummary {
  year: number;
  count: number;
  /** 1–12 月，每月写下的信数 */
  months: number[];
  /** 全年收到的回声总数 */
  echoes: number;
  /** 仍在封印中的时间胶囊数量 */
  sealed: number;
  /** 全年出现最多的情绪；没有信时为 null */
  dominantEmotion: string | null;
  dominantCount: number;
}

/** 并列时的稳定顺序：先希望与思念，避免统计结果随对象键顺序抖动 */
const EMOTION_TIE_ORDER = ['hope', 'longing', 'relief', 'loneliness', 'anxiety', 'regret'];

const tieIndex = (type: string): number => {
  const i = EMOTION_TIE_ORDER.indexOf(type);
  return i === -1 ? EMOTION_TIE_ORDER.length : i;
};

export const summarizeYear = (
  letters: StarLetter[],
  year = new Date().getFullYear(),
  now = Date.now(),
): YearInStarsSummary => {
  const months = Array.from({ length: 12 }, () => 0);
  const emotionCounts: Record<string, number> = {};
  let count = 0;
  let echoes = 0;
  let sealed = 0;

  for (const letter of letters) {
    const date = new Date(letter.createdAt);
    if (date.getFullYear() !== year) continue;

    count += 1;
    const month = date.getMonth();
    if (month >= 0 && month < 12) months[month] += 1;

    for (const value of Object.values(letter.echoes)) {
      if (typeof value === 'number' && Number.isFinite(value)) echoes += value;
    }

    if (letter.capsuleOpenAt && letter.capsuleOpenAt > now) sealed += 1;
    emotionCounts[letter.emotion.type] = (emotionCounts[letter.emotion.type] || 0) + 1;
  }

  const ranked = Object.entries(emotionCounts).sort(
    ([aType, aCount], [bType, bCount]) =>
      bCount - aCount || tieIndex(aType) - tieIndex(bType),
  );

  return {
    year,
    count,
    months,
    echoes,
    sealed,
    dominantEmotion: ranked[0]?.[0] ?? null,
    dominantCount: ranked[0]?.[1] ?? 0,
  };
};
