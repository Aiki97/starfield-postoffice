/**
 * 星穹邮局 · 此刻可见的星
 *
 * 用真实赤经/赤纬 + 当地恒星时，算出「现在抬头最值得看的那颗星」。
 * 首屏不再是一片均匀的星点，而是有一个可以立刻抵达的落点。
 */
import { STAR_KNOWLEDGE, type StarKnowledge } from '../data/starKnowledge';
import {
  DEFAULT_LOCATION,
  getSkyPosition,
  type LocationLike,
} from './skyPosition';

export interface VisibleStar {
  knowledge: StarKnowledge;
  /** 高度角（度） */
  altitude: number;
  /** 方位角（度，0=北，90=东） */
  azimuth: number;
}

/** 地平线以上至少这么高，才值得推荐（避开雾霾/建筑遮挡） */
const MIN_ALTITUDE = 8;

/** 亮星优先，其次才是高度：让推荐一眼能认出来 */
const scoreOf = (item: VisibleStar): number =>
  item.altitude + Math.max(0, 3.5 - item.knowledge.magnitude) * 10;

/** 当前（或指定时刻）地平线以上的知名恒星，按可看性排序 */
export const visibleStars = (
  when: Date = new Date(),
  loc: LocationLike = DEFAULT_LOCATION,
): VisibleStar[] =>
  STAR_KNOWLEDGE.map((knowledge) => {
    const pos = getSkyPosition(knowledge.ra, knowledge.dec, loc, when);
    return { knowledge, altitude: pos.altitude, azimuth: pos.azimuth };
  })
    .filter((item) => item.altitude > MIN_ALTITUDE)
    .sort((a, b) => scoreOf(b) - scoreOf(a));

/** 此刻最值得看的一颗；如果全都在地平线下则返回 null */
export const pickTonightStar = (
  when: Date = new Date(),
  loc: LocationLike = DEFAULT_LOCATION,
): VisibleStar | null => visibleStars(when, loc)[0] ?? null;

/** 本地时间 HH:MM */
export const formatClock = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/**
 * 某一刻最适合作为「时刻天球」入口的星：
 * 优先亮星，其次高度；没有可见亮星时退回天顶附近（不会返回 null）。
 *
 * 时刻天球不能直接选「最高最亮」：天顶附近的星要仰头到脖子酸，
 * 画面里也缺少星座参照。这里收一条 15°–70° 的舒适观看带，
 * 让「回到那一刻」一眼能看见星座，而不是一颗孤零零的星。
 */
const EPOCH_MIN_ALTITUDE = 15;
const EPOCH_MAX_ALTITUDE = 70;

/** 时刻天球入口评分：亮星优先，高度只做温和加权，过高反而扣分 */
export const epochScoreOf = (item: VisibleStar): number =>
  Math.max(0, 3.5 - item.knowledge.magnitude) * 10 +
  item.altitude * 0.35 -
  Math.max(0, item.altitude - 62) * 1.2;

export const pickEpochStar = (
  when: Date,
  loc: LocationLike = DEFAULT_LOCATION,
): VisibleStar => {
  const list = visibleStars(when, loc);
  const comfort = list.filter(
    (item) => item.altitude >= EPOCH_MIN_ALTITUDE && item.altitude <= EPOCH_MAX_ALTITUDE,
  );
  const pool = comfort.length > 0 ? comfort : list;
  if (pool.length > 0) {
    return pool.reduce((best, item) =>
      epochScoreOf(item) > epochScoreOf(best) ? item : best,
    );
  }
  // 极端情况下（高纬度极夜/极昼的边界）用天顶方向兜底
  return {
    knowledge: STAR_KNOWLEDGE[0],
    altitude: 45,
    azimuth: 180,
  };
};
