/**
 * 星穹邮局 · 共鸣星链（Resonance Links v1）
 *
 * 目标：在不读取正文、不暴露用户身份的前提下，把「情绪同频 + 天球相邻」的匿名信件
 * 连成一组短暂存在的星链，让用户看到"此刻有人和我在同一片星空下"。
 *
 * 核心步骤：
 * 1. 自适应时间窗：从 24h 起逐级扩大到 180d，直到样本数达到下限，避免早期稀疏数据冷场；
 * 2. 每条信编码为 ERF 频段（SimHash），用汉明距离衡量情绪同频；
 * 3. 用恒星锚点的单位方向向量夹角衡量天球相邻；
 * 4. 用时间衰减把"最近"与"很久以前"区分开；
 * 5. 以加权度数为种子做贪心生长，形成 3–12 颗星的小簇；
 * 6. k-匿名：簇内不同用户数必须 ≥ 阈值，否则整簇丢弃；
 * 7. 用最小生成树连接簇内恒星，边数 = 成员数 - 1，避免连线爆炸；
 * 8. 时间迟滞：与上一轮重叠度 ≥ 0.6 的簇复用 id，短暂消失的簇淡出而不是瞬间闪断。
 *
 * 隐私边界：输入含 userId 仅用于簇内去重与 k-匿名计数；输出不含 userId、
 * 信件 id、正文、精确时间，只含公开星锚与聚合后的情绪颜色。
 */
import { hash32, resonanceDistance } from './emotionCore';

export interface ResonanceInput {
  /** 信件 id，仅用于去重，不会出现在输出里 */
  id: number | string;
  /** 用户 id，仅用于 k-匿名计数，不会出现在输出里 */
  userId: string;
  starId: number;
  /** ERF-XXXXXXXX */
  band: string;
  /** 毫秒时间戳 */
  createdAt: number;
  /** 与 Starfield 同一坐标系的场景坐标 */
  position: [number, number, number];
  valence: number;
  arousal: number;
}

export interface ResonanceMember {
  starId: number;
  /** 输出时保留 3 位小数，避免无意义的浮点噪声 */
  position: [number, number, number];
}

export interface ResonanceLink {
  /** 稳定 id：成员星 id 集合的散列，与输入顺序、时间无关 */
  id: string;
  members: ResonanceMember[];
  /** 最小生成树的边，元素为 starId 对 */
  edges: [number, number][];
  /** 簇内不同用户数（k-匿名后的聚合值） */
  userCount: number;
  /** 0–1，簇的平均连接强度 */
  strength: number;
  /** 0–1 RGB，由簇内平均效价/唤醒度映射 */
  color: [number, number, number];
  /** 时间迟滞：正在淡出的旧簇 */
  fading?: boolean;
  /** 0–1，淡出透明度 */
  opacity?: number;
}

export interface ResonanceResult {
  links: ResonanceLink[];
  /** 自适应窗口（小时） */
  windowHours: number;
  /** 窗口内参与计算的公开信件数 */
  sampleCount: number;
  /** 因 k-匿名/样本不足被丢弃的候选簇数 */
  suppressedCount: number;
  /** 策略版本，便于旧客户端解释 */
  policyVersion: number;
}

export interface ResonanceMemoryEntry {
  link: ResonanceLink;
  firstSeen: number;
  lastSeen: number;
}

export type ResonanceMemory = Record<string, ResonanceMemoryEntry>;

export interface ResonanceOptions {
  maxLetters: number;
  maxPerUser: number;
  /** 依次尝试的时间窗（小时） */
  windowHours: readonly number[];
  /** 自适应窗口的最低样本数 */
  minSample: number;
  /** k-匿名：不同用户数下限 */
  minUserCount: number;
  /** 簇成员数下限 */
  minMembers: number;
  /** 簇成员数上限 */
  maxMembers: number;
  /** ERF 汉明距离上限（32 位中允许多少 bit 不同） */
  maxBandDistance: number;
  /** 天球夹角上限（度） */
  maxAngleDeg: number;
  /** 从种子向外生长时的半径（度） */
  seedRadiusDeg: number;
  /** 时间衰减低于此值不再连边 */
  minTemporalWeight: number;
  /** 旧簇淡出宽限（毫秒） */
  hysteresisMs: number;
}

export const RESONANCE_POLICY_VERSION = 1;

export const DEFAULT_RESONANCE_OPTIONS: ResonanceOptions = {
  maxLetters: 600,
  maxPerUser: 3,
  windowHours: [24, 72, 168, 720, 2160, 4320],
  minSample: 12,
  minUserCount: 3,
  minMembers: 3,
  maxMembers: 12,
  maxBandDistance: 8,
  maxAngleDeg: 25,
  seedRadiusDeg: 25,
  minTemporalWeight: 0.12,
  hysteresisMs: 15 * 60 * 1000,
};

const HOUR_MS = 3600 * 1000;
const DEG = Math.PI / 180;

const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

const round3 = (v: number): number => Math.round(v * 1000) / 1000;

const unitOf = (p: [number, number, number]): [number, number, number] | null => {
  const [x, y, z] = p;
  if (![x, y, z].every((v) => Number.isFinite(v))) return null;
  const len = Math.hypot(x, y, z);
  if (!Number.isFinite(len) || len < 1e-9) return null;
  return [x / len, y / len, z / len];
};

const angleBetween = (a: [number, number, number], b: [number, number, number]): number => {
  const dot = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1);
  return Math.acos(dot);
};

const jaccard = (a: readonly number[], b: readonly number[]): number => {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size === 0 && sb.size === 0) return 1;
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  const union = sa.size + sb.size - inter;
  return union === 0 ? 0 : inter / union;
};

/** 稳定簇 id：只依赖成员星 id 集合，与输入顺序、时间窗无关 */
export const resonanceLinkId = (starIds: readonly number[]): string => {
  const key = [...starIds].sort((a, b) => a - b).join(',');
  return `rc1.${(hash32(`rc|${RESONANCE_POLICY_VERSION}|${key}`) >>> 0).toString(16).padStart(8, '0')}`;
};

/** 自适应时间窗：从最短窗口开始，样本达到 minSample 即停止；都不满足则用最长窗口
 *  这里的样本数按「每用户配额」折算，避免同一用户的多封信把窗口误判为足够。 */
export const pickAdaptiveWindow = (
  letters: readonly Pick<ResonanceInput, 'createdAt' | 'userId' | 'id'>[],
  now: number,
  options: ResonanceOptions = DEFAULT_RESONANCE_OPTIONS,
): { windowHours: number; sampleCount: number } => {
  const windows = options.windowHours.length > 0 ? options.windowHours : [24];
  const sorted = [...letters].sort((a, b) => b.createdAt - a.createdAt);

  const effectiveCount = (hours: number): number => {
    const cutoff = now - hours * HOUR_MS;
    const perUser = new Map<string, number>();
    let count = 0;
    for (const l of sorted) {
      if (!Number.isFinite(l.createdAt) || l.createdAt < cutoff) continue;
      const uid = String(l.userId || `anon:${l.id}`).slice(0, 64);
      const used = perUser.get(uid) ?? 0;
      if (used >= options.maxPerUser) continue;
      perUser.set(uid, used + 1);
      count++;
      if (count >= options.maxLetters) break;
    }
    return count;
  };

  for (const hours of windows) {
    const count = effectiveCount(hours);
    if (count >= options.minSample) return { windowHours: hours, sampleCount: count };
  }
  const hours = windows[windows.length - 1];
  return { windowHours: hours, sampleCount: effectiveCount(hours) };
};

/** 由簇内平均效价/唤醒度映射到冷暖色（低效价偏蓝，高效价偏金） */
const linkColor = (valence: number, arousal: number): [number, number, number] => {
  const t = clamp((valence - 1) / 9, 0, 1);
  const cool: [number, number, number] = [0.52, 0.72, 1.0];
  const warm: [number, number, number] = [1.0, 0.8, 0.44];
  const base = cool.map((c, i) => c + (warm[i] - c) * t) as [number, number, number];
  const lift = clamp(arousal / 10, 0, 1) * 0.12;
  return base.map((c) => round3(clamp(c + (1 - c) * lift, 0, 1))) as [number, number, number];
};

interface PreparedLetter extends ResonanceInput {
  unit: [number, number, number];
}

/**
 * 生成共鸣星链（主算法）。纯函数：同一输入 + 同一 now 输出完全一致。
 */
export const buildResonanceLinks = (
  input: readonly ResonanceInput[],
  now: number,
  options: ResonanceOptions = DEFAULT_RESONANCE_OPTIONS,
): ResonanceResult => {
  const base = input
    .filter((l) => l && Number.isFinite(l.createdAt) && Number.isFinite(l.starId))
    .map((l) => ({ ...l, createdAt: Number(l.createdAt) }))
    .sort((a, b) => b.createdAt - a.createdAt || String(a.id).localeCompare(String(b.id)));

  const { windowHours, sampleCount: rawCount } = pickAdaptiveWindow(base, now, options);
  const windowMs = windowHours * HOUR_MS;
  const cutoff = now - windowMs;

  // 时间窗 + 每用户配额：防止单个用户用多封信主导一个簇
  const perUser = new Map<string, number>();
  const inWindow: PreparedLetter[] = [];
  for (const l of base) {
    if (l.createdAt < cutoff) continue;
    const unit = unitOf(l.position);
    if (!unit) continue;
    const uid = String(l.userId || `anon:${l.id}`).slice(0, 64);
    const used = perUser.get(uid) ?? 0;
    if (used >= options.maxPerUser) continue;
    perUser.set(uid, used + 1);
    inWindow.push({ ...l, userId: uid, unit });
    if (inWindow.length >= options.maxLetters) break;
  }

  if (inWindow.length < options.minMembers) {
    return {
      links: [],
      windowHours,
      sampleCount: inWindow.length,
      suppressedCount: 0,
      policyVersion: RESONANCE_POLICY_VERSION,
    };
  }

  const halfLife = Math.max(windowMs / 2, HOUR_MS);
  const maxAngle = options.maxAngleDeg * DEG;
  const maxBandDistance = clamp(options.maxBandDistance, 0, 32);

  // 两两连边：情绪同频 × 天球相邻 × 时间衰减
  const adjacency: { to: number; weight: number }[][] = inWindow.map(() => []);
  for (let i = 0; i < inWindow.length; i++) {
    for (let j = i + 1; j < inWindow.length; j++) {
      const a = inWindow[i];
      const b = inWindow[j];
      const bandDistance = resonanceDistance(a.band, b.band);
      if (bandDistance > maxBandDistance) continue;
      const angle = angleBetween(a.unit, b.unit);
      if (angle > maxAngle) continue;
      const age = Math.max(0, now - Math.max(a.createdAt, b.createdAt));
      const temporal = Math.pow(0.5, age / halfLife);
      if (temporal < options.minTemporalWeight) continue;
      const bandSim = 1 - bandDistance / 32;
      const spatial = 1 - angle / maxAngle;
      const weight = Math.pow(bandSim, 1.5) * clamp(spatial, 0, 1) * Math.sqrt(temporal);
      if (weight <= 0.01) continue;
      adjacency[i].push({ to: j, weight });
      adjacency[j].push({ to: i, weight });
    }
  }

  const degree = adjacency.map((list) => list.reduce((sum, e) => sum + e.weight, 0));
  const order = inWindow
    .map((_, i) => i)
    .sort((a, b) => degree[b] - degree[a] || inWindow[b].createdAt - inWindow[a].createdAt || inWindow[a].starId - inWindow[b].starId);

  const visited = new Set<number>();
  const rawLinks: ResonanceLink[] = [];
  let suppressedCount = 0;
  const seedRadius = options.seedRadiusDeg * DEG;

  for (const seed of order) {
    if (visited.has(seed)) continue;
    const neighbours = adjacency[seed];
    if (neighbours.length < Math.max(1, options.minMembers - 1)) {
      visited.add(seed);
      continue;
    }

    const members = [seed];
    const memberSet = new Set<number>([seed]);
    visited.add(seed);
    const candidates = [...neighbours]
      .filter((e) => !visited.has(e.to) && !memberSet.has(e.to))
      .sort((a, b) => b.weight - a.weight || inWindow[a.to].starId - inWindow[b.to].starId);

    for (const edge of candidates) {
      if (members.length >= options.maxMembers) break;
      if (visited.has(edge.to)) continue;
      if (angleBetween(inWindow[seed].unit, inWindow[edge.to].unit) > seedRadius) continue;
      members.push(edge.to);
      memberSet.add(edge.to);
      visited.add(edge.to);
    }

    if (members.length < options.minMembers) {
      suppressedCount++;
      continue;
    }

    const userIds = new Set(members.map((i) => inWindow[i].userId));
    if (userIds.size < options.minUserCount) {
      suppressedCount++;
      continue;
    }

    // 同一星锚可能承载多封信：渲染时合并为单节点，避免零长度边
    const uniqueIndices: number[] = [];
    const seenStars = new Set<number>();
    for (const i of members) {
      const starId = inWindow[i].starId;
      if (seenStars.has(starId)) continue;
      seenStars.add(starId);
      uniqueIndices.push(i);
    }
    if (uniqueIndices.length < 2) {
      suppressedCount++;
      continue;
    }

    // 最小生成树：只连 n-1 条边，避免 O(n²) 连线糊成一团
    const inTree = new Set<number>([uniqueIndices[0]]);
    const edges: [number, number][] = [];
    let edgeWeightSum = 0;
    while (inTree.size < uniqueIndices.length) {
      let best: { from: number; to: number; weight: number; angle: number } | null = null;
      for (const from of inTree) {
        for (const to of uniqueIndices) {
          if (inTree.has(to)) continue;
          const angle = angleBetween(inWindow[from].unit, inWindow[to].unit);
          const weight = 1 - angle / Math.max(seedRadius, 1e-6);
          if (
            !best ||
            angle < best.angle ||
            (angle === best.angle && inWindow[to].starId < inWindow[best.to].starId)
          ) {
            best = { from, to, weight, angle };
          }
        }
      }
      if (!best) break;
      inTree.add(best.to);
      edges.push([inWindow[best.from].starId, inWindow[best.to].starId]);
      edgeWeightSum += clamp(best.weight, 0, 1);
    }

    let pairWeightSum = 0;
    let pairCount = 0;
    for (let i = 0; i < uniqueIndices.length; i++) {
      for (let j = i + 1; j < uniqueIndices.length; j++) {
        const edge = adjacency[uniqueIndices[i]].find((e) => e.to === uniqueIndices[j]);
        if (edge) {
          pairWeightSum += edge.weight;
          pairCount++;
        }
      }
    }

    const avgValence = members.reduce((s, i) => s + clamp(inWindow[i].valence, 1, 10), 0) / members.length;
    const avgArousal = members.reduce((s, i) => s + clamp(inWindow[i].arousal, 1, 10), 0) / members.length;
    const starIds = uniqueIndices.map((i) => inWindow[i].starId).sort((a, b) => a - b);

    rawLinks.push({
      id: resonanceLinkId(starIds),
      members: uniqueIndices
        .map((i) => ({
          starId: inWindow[i].starId,
          position: inWindow[i].position.map(round3) as [number, number, number],
        }))
        .sort((a, b) => a.starId - b.starId),
      edges,
      userCount: userIds.size,
      strength: round3(clamp(pairCount > 0 ? pairWeightSum / pairCount : edgeWeightSum / Math.max(edges.length, 1), 0, 1)),
      color: linkColor(avgValence, avgArousal),
    });
  }

  rawLinks.sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id));

  return {
    links: rawLinks,
    windowHours,
    sampleCount: inWindow.length,
    suppressedCount,
    policyVersion: RESONANCE_POLICY_VERSION,
  };
};

/**
 * 把星链转换成 LineSegments 需要的顶点与颜色数组。
 * 渲染几何也是纯函数：边数 × 2 个端点，颜色按簇强度/淡出透明度预乘。
 */
export const buildResonanceEdgeGeometry = (
  links: readonly ResonanceLink[],
): { positions: number[]; colors: number[] } => {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const link of links) {
    const byId = new Map(link.members.map((m) => [m.starId, m.position]));
    const alpha = (link.fading ? link.opacity ?? 0.35 : 1) * (0.55 + link.strength * 0.45);
    const rgb = link.color.map((c) => Math.min(1, Math.max(0, c * alpha)));
    for (const [from, to] of link.edges) {
      const a = byId.get(from);
      const b = byId.get(to);
      if (!a || !b) continue;
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      colors.push(rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2]);
    }
  }
  return { positions, colors };
};

/**
 * 时间迟滞：让同一组星链跨刷新保持 id，短暂消失时淡出而不是闪断。
 * 纯函数，memory 由调用方保存（服务端进程内即可）。
 */
export const applyResonanceHysteresis = (
  current: readonly ResonanceLink[],
  memory: ResonanceMemory,
  now: number,
  options: ResonanceOptions = DEFAULT_RESONANCE_OPTIONS,
): { links: ResonanceLink[]; memory: ResonanceMemory } => {
  const next: ResonanceMemory = {};
  const used = new Set<string>();
  const links: ResonanceLink[] = [];

  for (const link of current) {
    const ids = link.members.map((m) => m.starId);
    let bestId: string | null = null;
    let bestScore = 0;
    for (const [id, entry] of Object.entries(memory)) {
      if (used.has(id)) continue;
      const score = jaccard(ids, entry.link.members.map((m) => m.starId));
      if (score > bestScore && score >= 0.6) {
        bestScore = score;
        bestId = id;
      }
    }
    if (bestId) {
      used.add(bestId);
      next[bestId] = { link: { ...link, id: bestId }, firstSeen: memory[bestId].firstSeen, lastSeen: now };
      links.push(next[bestId].link);
    } else {
      next[link.id] = { link, firstSeen: now, lastSeen: now };
      links.push(link);
    }
  }

  // 上一轮存在、这一轮消失：在宽限期内保留并淡出
  for (const [id, entry] of Object.entries(memory)) {
    if (used.has(id) || next[id]) continue;
    const elapsed = now - entry.lastSeen;
    if (elapsed < 0 || elapsed > options.hysteresisMs) continue;
    const opacity = round3(clamp(1 - elapsed / options.hysteresisMs, 0, 1));
    if (opacity <= 0) continue;
    next[id] = entry;
    links.push({ ...entry.link, fading: true, opacity });
  }

  // 防止进程长期运行时 memory 无限增长
  const entries = Object.entries(next).sort((a, b) => b[1].lastSeen - a[1].lastSeen);
  const trimmed: ResonanceMemory = {};
  for (const [id, entry] of entries.slice(0, 50)) trimmed[id] = entry;

  links.sort((a, b) => Number(a.fading === true) - Number(b.fading === true) || b.strength - a.strength || a.id.localeCompare(b.id));
  return { links, memory: trimmed };
};
