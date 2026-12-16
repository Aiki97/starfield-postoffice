/**
 * 共鸣星链 v1 回归测试
 *
 * 重点不是"能连起来"，而是：
 * - k-匿名：少于阈值用户数的簇必须整簇丢弃；
 * - 单用户配额：一个人不能靠自己刷出一组星链；
 * - 稳定：输入顺序变化不改变 id 与成员；
 * - 迟滞：同一组星链跨轮次保持 id，短暂消失时淡出；
 * - 隐私：输出不含 userId / 信件 id / 正文。
 */
import { describe, it, expect } from 'vitest';
import {
  applyResonanceHysteresis,
  buildResonanceEdgeGeometry,
  buildResonanceLinks,
  DEFAULT_RESONANCE_OPTIONS,
  pickAdaptiveWindow,
  resonanceLinkId,
  type ResonanceInput,
  type ResonanceOptions,
} from '../src/utils/resonanceLinks';

const NOW = Date.UTC(2026, 10, 13, 12, 0, 0);
const DEG = Math.PI / 180;

const OPTS: ResonanceOptions = {
  ...DEFAULT_RESONANCE_OPTIONS,
  minSample: 3,
  windowHours: [24, 72],
};

const atAngle = (deg: number): [number, number, number] => [
  Math.cos(deg * DEG),
  Math.sin(deg * DEG),
  0,
];

const letter = (i: number, extra: Partial<ResonanceInput> = {}): ResonanceInput => ({
  id: 100 + i,
  userId: `secret-user-${i}`,
  starId: 5000 + i,
  band: 'ERF-00000000',
  createdAt: NOW - i * 60_000,
  position: atAngle(i * 2),
  valence: 4,
  arousal: 5,
  ...extra,
});

const makeLetters = (count: number, extra: (i: number) => Partial<ResonanceInput> = () => ({})) =>
  Array.from({ length: count }, (_, i) => letter(i, extra(i)));

describe('共鸣星链：基本生成', () => {
  it('同频 + 相邻 + 同时段的 5 封信形成 1 组星链', () => {
    const result = buildResonanceLinks(makeLetters(5), NOW, OPTS);
    expect(result.links).toHaveLength(1);
    const link = result.links[0];
    expect(link.members).toHaveLength(5);
    expect(link.edges).toHaveLength(4); // 最小生成树：n-1
    expect(link.userCount).toBe(5);
    expect(link.id).toMatch(/^rc1\.[0-9a-f]{8}$/);
    expect(link.strength).toBeGreaterThan(0);
    expect(link.strength).toBeLessThanOrEqual(1);
    expect(link.color).toHaveLength(3);
    expect(link.color.every((c) => c >= 0 && c <= 1)).toBe(true);
  });

  it('成员按 starId 排序，边只引用成员', () => {
    const result = buildResonanceLinks(makeLetters(8).reverse(), NOW, OPTS);
    const link = result.links[0];
    const ids = link.members.map((m) => m.starId);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    const members = new Set(ids);
    for (const [a, b] of link.edges) {
      expect(members.has(a)).toBe(true);
      expect(members.has(b)).toBe(true);
    }
  });

  it('输出不包含 userId / 信件 id / 正文', () => {
    const result = buildResonanceLinks(makeLetters(5), NOW, OPTS);
    const text = JSON.stringify(result);
    expect(text).not.toContain('secret-user');
    expect(text).not.toContain('userId');
    expect(text).not.toContain('letter');
    expect(text).not.toContain('content');
  });

  it('同一星锚多封信合并为单节点，不产生零长度边', () => {
    const letters = makeLetters(5, (i) => ({
      starId: 8000 + (i < 3 ? 0 : i - 2),
      position: atAngle(1 + i * 0.5),
    }));
    const result = buildResonanceLinks(letters, NOW, OPTS);
    expect(result.links).toHaveLength(1);
    const link = result.links[0];
    const starIds = link.members.map((m) => m.starId);
    expect(new Set(starIds).size).toBe(starIds.length);
    expect(starIds).toHaveLength(3);
    expect(link.edges).toHaveLength(2);
    expect(link.userCount).toBe(5);
  });

  it('所有信都落在同一颗星时不输出星链', () => {
    const letters = makeLetters(5, () => ({ starId: 8100, position: atAngle(2) }));
    const result = buildResonanceLinks(letters, NOW, OPTS);
    expect(result.links).toEqual([]);
    expect(result.suppressedCount).toBeGreaterThan(0);
  });

  it('输入顺序不影响结果（确定性）', () => {
    const letters = makeLetters(6);
    const a = buildResonanceLinks(letters, NOW, OPTS);
    const b = buildResonanceLinks([...letters].reverse(), NOW, OPTS);
    expect(a.links).toHaveLength(b.links.length);
    expect(a.links[0].id).toBe(b.links[0].id);
    expect(a.links[0].members).toEqual(b.links[0].members);
    expect(a.links[0].edges).toEqual(b.links[0].edges);
  });

  it('空输入 / 非法坐标 / 缺少频段都不抛异常', () => {
    expect(buildResonanceLinks([], NOW, OPTS).links).toEqual([]);
    const bad = [
      letter(0, { position: [Number.NaN, 0, 0] }),
      letter(1, { position: [0, 0, 0] }),
      letter(2, { band: 'not-a-band' }),
      letter(3, { band: 'not-a-band' }),
      letter(4, { band: 'not-a-band' }),
    ];
    expect(() => buildResonanceLinks(bad, NOW, OPTS)).not.toThrow();
    expect(buildResonanceLinks(bad, NOW, OPTS).links).toEqual([]);
  });
});

describe('共鸣星链：隐私与配额', () => {
  it('不同用户数低于 k-匿名阈值时整簇丢弃', () => {
    const result = buildResonanceLinks(makeLetters(5), NOW, { ...OPTS, minUserCount: 6 });
    expect(result.links).toEqual([]);
    expect(result.suppressedCount).toBeGreaterThan(0);
  });

  it('单用户超过 maxPerUser 的信件被截断，不能自己刷出一组星链', () => {
    const letters = makeLetters(6, (i) => ({ userId: 'one-same-user', starId: 7000 + i }));
    const result = buildResonanceLinks(letters, NOW, OPTS);
    expect(result.links).toEqual([]);
  });

  it('天球夹角超过上限不连边', () => {
    const letters = makeLetters(5, (i) => ({ position: atAngle(i * 30) }));
    expect(buildResonanceLinks(letters, NOW, OPTS).links).toEqual([]);
  });

  it('ERF 频段不相近不连边', () => {
    const letters = makeLetters(5, () => ({ band: 'invalid-band' }));
    expect(buildResonanceLinks(letters, NOW, OPTS).links).toEqual([]);
  });

  it('超出所有时间窗的旧信不参与', () => {
    const letters = makeLetters(5, (i) => ({ createdAt: NOW - (10 * 24 + i) * 3600_000 }));
    const result = buildResonanceLinks(letters, NOW, OPTS);
    expect(result.sampleCount).toBe(0);
    expect(result.links).toEqual([]);
  });
});

describe('共鸣星链：自适应时间窗', () => {
  it('样本足够时选最短窗口', () => {
    const letters = makeLetters(5);
    const picked = pickAdaptiveWindow(letters, NOW, { ...OPTS, windowHours: [1, 24, 72] });
    expect(picked.windowHours).toBe(1);
    expect(picked.sampleCount).toBe(5);
  });

  it('短窗口样本不足时自动扩大到满足下限的窗口', () => {
    const letters = makeLetters(5, (i) => ({ createdAt: NOW - (i + 1) * 2 * 3600_000 }));
    const picked = pickAdaptiveWindow(letters, NOW, { ...OPTS, windowHours: [1, 6, 24] });
    expect(picked.windowHours).toBe(6);
    expect(picked.sampleCount).toBe(3);
  });

  it('所有窗口都不足时回退到最长窗口', () => {
    const letters = makeLetters(2);
    const picked = pickAdaptiveWindow(letters, NOW, { ...OPTS, windowHours: [1, 6, 24] });
    expect(picked.windowHours).toBe(24);
    expect(picked.sampleCount).toBe(2);
  });
});

describe('共鸣星链：渲染几何', () => {
  it('每条最小生成树边生成两个端点，颜色合法且无 NaN', () => {
    const result = buildResonanceLinks(makeLetters(5), NOW, OPTS);
    const { positions, colors } = buildResonanceEdgeGeometry(result.links);
    const edgeCount = result.links.reduce((n, l) => n + l.edges.length, 0);
    expect(positions).toHaveLength(edgeCount * 6);
    expect(colors).toHaveLength(edgeCount * 6);
    expect(positions.every((v) => Number.isFinite(v))).toBe(true);
    expect(colors.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
  });

  it('空输入 / 缺失端点不产生几何', () => {
    expect(buildResonanceEdgeGeometry([])).toEqual({ positions: [], colors: [] });
    const broken = [{
      id: 'rc1.00000000',
      members: [{ starId: 1, position: [0, 0, 0] as [number, number, number] }],
      edges: [[1, 2] as [number, number]],
      userCount: 3,
      strength: 0.5,
      color: [1, 1, 1] as [number, number, number],
    }];
    expect(buildResonanceEdgeGeometry(broken)).toEqual({ positions: [], colors: [] });
  });

  it('淡出簇的颜色按透明度衰减', () => {
    const link = {
      id: 'rc1.00000001',
      members: [
        { starId: 1, position: [1, 0, 0] as [number, number, number] },
        { starId: 2, position: [0, 1, 0] as [number, number, number] },
      ],
      edges: [[1, 2] as [number, number]],
      userCount: 3,
      strength: 1,
      color: [1, 1, 1] as [number, number, number],
      fading: true,
      opacity: 0.2,
    };
    const on = buildResonanceEdgeGeometry([{ ...link, fading: false, opacity: undefined }]);
    const off = buildResonanceEdgeGeometry([link]);
    expect(off.colors[0]).toBeLessThan(on.colors[0]);
  });
});

describe('共鸣星链：时间迟滞', () => {
  it('同一组星链跨轮次复用 id；消失后在宽限期内淡出，超时移除', () => {
    const first = buildResonanceLinks(makeLetters(5), NOW, OPTS);
    const step1 = applyResonanceHysteresis(first.links, {}, NOW, OPTS);
    expect(step1.links).toHaveLength(1);
    const id = step1.links[0].id;

    // 换掉一颗星，重叠 4/5，Jaccard = 4/5 = 0.8，应复用 id
    const changed = makeLetters(5, (i) =>
      i === 4 ? { starId: 9999, position: atAngle(3) } : {},
    );
    const second = buildResonanceLinks(changed, NOW + 1000, OPTS);
    const step2 = applyResonanceHysteresis(second.links, step1.memory, NOW + 1000, OPTS);
    expect(step2.links[0].id).toBe(id);

    // 本轮没有簇：旧簇淡出
    const step3 = applyResonanceHysteresis([], step2.memory, NOW + 2000, OPTS);
    expect(step3.links).toHaveLength(1);
    expect(step3.links[0].id).toBe(id);
    expect(step3.links[0].fading).toBe(true);
    expect(step3.links[0].opacity).toBeGreaterThan(0);
    expect(step3.links[0].opacity).toBeLessThan(1);

    // 超过宽限期：彻底移除
    const step4 = applyResonanceHysteresis([], step3.memory, NOW + 2000 + OPTS.hysteresisMs + 1, OPTS);
    expect(step4.links).toEqual([]);
  });

  it('稳定 id 只依赖成员星 id 集合', () => {
    expect(resonanceLinkId([3, 1, 2])).toBe(resonanceLinkId([1, 2, 3]));
    expect(resonanceLinkId([1, 2, 3])).not.toBe(resonanceLinkId([1, 2, 4]));
  });
});
