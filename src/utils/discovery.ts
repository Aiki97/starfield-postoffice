/**
 * 星空里「走过去才能发现」的东西
 *
 * 探索的本质不是能转动视角，是空间里有值得走过去的目标，且走到才算数。
 * 这里定义世界里的可发现点、发现判定、以及在浏览器里记住发现过的点。
 *
 * 规则层保持纯函数：不碰 DOM、不碰 three、不碰网络，判定器可以直接跑。
 */

/** 三维坐标（世界坐标，与相机同一套） */
export type Vec3 = [number, number, number];

/** 一个可发现点 */
export interface WorldSite {
  /** 稳定 id，跨会话不变 */
  id: string;
  /** 赤经，小时，[0, 24)：与星表同一套单位 */
  ra: number;
  /** 赤纬，度，[-90, 90]：与星表同一套单位 */
  dec: number;
  /** 距观察者距离（与星表同单位，秒差距语义） */
  distance: number;
  /** 发现时的标题 */
  title: string;
  /** 发现时的一句话 */
  text: string;
  /** 由 ra/dec/distance 算出的世界坐标 */
  position: Vec3;
}

/** 多远算「走到」：小于这个距离才浮现 */
export const SITE_RADIUS = 120;

/**
 * 赤道坐标 → 世界坐标。
 *
 * 与 `server/starMath.ts` 的 `starPositionFrom` 逐字同式，单位也照抄
 * （ra 为小时、dec 为度）：发现点必须落在恒星所在的同一套坐标系里，
 * 否则界面接入时它们会飘到没有星的空处。
 */
export const sitePosition = (raHours: number, decDeg: number, distance: number): Vec3 => {
  const ra = (raHours * Math.PI) / 12;
  const dec = (decDeg * Math.PI) / 180;
  const cosDec = Math.cos(dec);
  return [distance * cosDec * Math.cos(ra), distance * cosDec * Math.sin(ra), distance * Math.sin(dec)];
};

const define = (
  id: string,
  ra: number,
  dec: number,
  distance: number,
  title: string,
  text: string,
): WorldSite => ({ id, ra, dec, distance, title, text, position: sitePosition(ra, dec, distance) });

/**
 * 世界里的可发现点。
 *
 * 刻意分散在天球各处、彼此相距远大于 SITE_RADIUS：
 * 走近一个不会顺带点亮另一个，「走」这件事才有意义。
 */
export const SITES: WorldSite[] = [
  define('quiet-pier', 0.8, 34, 900, '静默码头', '有人在这里等过一艘不会来的船，等了很久，久到岸边结了一层光。'),
  define('glass-forest', 6.4, -18, 1400, '玻璃森林', '树干是冷却的星光，风一吹就碎成更小的星。'),
  define('clock-reef', 11.53, 61, 2100, '钟表礁', '整片礁石像一座停摆的钟，秒针卡在某个夜里。'),
  define('paper-sea', 15.47, 8, 1750, '纸海', '无数封没寄出的信沉在这里，最上面那封还带着墨迹。'),
  define('north-lamp', 19.27, 72, 1200, '北境灯塔', '每隔一段时间亮一次，没人知道它在给谁指路。'),
  define('forgotten-gate', 22.73, -47, 1900, '被遗忘的门', '门框还在，门没有了。走过去时能听见另一边的回音。'),
];

/** 两点距离 */
const distanceTo = (a: Vec3, b: Vec3): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * 当前位置能发现什么。
 *
 * @param position 相机当前位置
 * @param sites 世界里的可发现点
 * @param discovered 已经发现过的 id
 * @param radius 判定半径，默认 SITE_RADIUS
 * @returns 新发现的点（不含已发现过的）
 */
export const sitesWithin = (
  position: Vec3,
  sites: WorldSite[],
  discovered: ReadonlySet<string>,
  radius: number = SITE_RADIUS,
): WorldSite[] =>
  sites.filter((site) => !discovered.has(site.id) && distanceTo(position, site.position) <= radius);

/** 存储键 */
export const DISCOVERED_KEY = 'th.discovered.v1';

/**
 * 发现记录 → 可存储字符串。
 *
 * @param discovered 已发现的 id 集合
 * @returns 稳定排序的 JSON
 */
export const serializeDiscovered = (discovered: ReadonlySet<string>): string =>
  JSON.stringify({ v: 1, ids: [...discovered].sort() });

/**
 * 存储字符串 → 发现记录；任何异常结构都返回空集，不抛错。
 *
 * @param raw localStorage 里的原始字符串
 * @returns 已发现的 id 集合
 */
export const parseDiscovered = (raw: string | null): Set<string> => {
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw) as { v?: number; ids?: unknown };
    if (parsed?.v !== 1 || !Array.isArray(parsed.ids)) return new Set();
    return new Set(parsed.ids.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set();
  }
};

/**
 * 从浏览器存储读取发现记录。
 *
 * @returns 已发现的 id 集合；无存储环境时为空集
 */
export const loadDiscovered = (): Set<string> => {
  if (typeof localStorage === 'undefined') return new Set();
  try {
    return parseDiscovered(localStorage.getItem(DISCOVERED_KEY));
  } catch {
    return new Set();
  }
};

/**
 * 写回浏览器存储。
 *
 * @param discovered 已发现的 id 集合
 */
export const saveDiscovered = (discovered: ReadonlySet<string>): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(DISCOVERED_KEY, serializeDiscovered(discovered));
  } catch {
    /* 存储不可用（隐私模式/配额满）：本次会话内仍可发现，只是不跨会话记住 */
  }
};

/**
 * 两点之间线性插值（飞行用）。
 *
 * @param from 起点
 * @param to 终点
 * @param t 进度，0~1，超出范围会被夹紧
 * @returns 插值位置
 */
export const lerpPosition = (from: Vec3, to: Vec3, t: number): Vec3 => {
  const k = Math.max(0, Math.min(1, t));
  return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k];
};

/**
 * 是否已经走到某个点。
 *
 * @param position 当前位置
 * @param site 目标点
 * @param radius 判定半径，默认 SITE_RADIUS
 * @returns 在半径内为 true
 */
export const hasArrived = (position: Vec3, site: WorldSite, radius: number = SITE_RADIUS): boolean =>
  distanceTo(position, site.position) <= radius;

/** 微光开始浮出的距离 */
export const GLOW_REVEAL_NEAR = 300;
/** 微光完全隐没的距离 */
export const GLOW_REVEAL_FAR = 700;

/**
 * 微光的浮现进度：远处几乎不可见，走近才亮起来。
 *
 * @param distance 相机到站点的世界距离
 * @returns 0~1，0 为完全隐没，1 为完全浮出
 */
export const glowReveal = (distance: number): number => {
  const span = GLOW_REVEAL_FAR - GLOW_REVEAL_NEAR;
  return Math.min(1, Math.max(0, (GLOW_REVEAL_FAR - distance) / span));
};

/**
 * 微光的不透明度：远景 6%，走近拉到 90%。
 *
 * @param distance 相机到站点的世界距离
 * @returns 0~1 的不透明度
 */
export const glowOpacityFor = (distance: number): number => 0.06 + 0.84 * glowReveal(distance);

/**
 * 微光的像素口径：远景 40，走近拉到 160。
 *
 * @param distance 相机到站点的世界距离
 * @returns 世界单位下的点尺寸
 */
export const glowSizeFor = (distance: number): number => 40 + 120 * glowReveal(distance);
