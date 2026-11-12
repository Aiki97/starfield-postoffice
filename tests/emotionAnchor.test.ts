/**
 * 星穹邮局 · EADSM 一信一星锚定 + 旧情绪归一化 + 绝对星等
 *
 * 这些算法是「同一封信永远落在同一颗星」的核心承诺，必须有回归测试：
 * 任何一次星表/排序改动都不能悄悄让历史信件改变位置。
 */
import { describe, it, expect } from 'vitest';
import {
  absoluteMagnitude,
  anchorFingerprint,
  anchorReceipt,
  buildMatchTargets,
  emotionResonanceBand,
  hash32,
  normalizeEmotionType,
  pickAnchoredStar,
  resonanceDistance,
  skyAffinity,
  starMatchScore,
  verifyAnchorReceipt,
  type EmotionResult,
  type StarLike,
} from '../src/utils/emotionCore';

interface TestStar extends StarLike {
  id: number;
}

/** 构造一批落在可见星带内的测试恒星（id 固定，保证可复现） */
const makeStars = (count = 120): TestStar[] =>
  Array.from({ length: count }, (_, i) => {
    const magnitude = -0.2 + (i % 60) * 0.1;
    const distance = 20 + (i % 30) * 40;
    return {
      id: 1000 + i,
      bv: -0.2 + (i % 20) * 0.06,
      magnitude,
      absMagnitude: absoluteMagnitude(magnitude, distance),
      distance,
      position: [
        Math.cos((i / count) * Math.PI * 2) * 500,
        Math.sin((i / count) * Math.PI * 2) * 500,
        400,
      ] as [number, number, number],
    };
  });

const EMOTION: EmotionResult = {
  type: 'loneliness',
  temperature: 'cold',
  weight: 7,
  timeFeel: 'past',
  intensity: 6,
  valence: 3,
  arousal: 3,
  dominance: 3,
};

describe('EADSM 确定性锚定', () => {
  const stars = makeStars();
  const targets = buildMatchTargets(EMOTION);

  it('同一 seed + 同一星表永远返回同一颗星与同一指纹', () => {
    const runs = Array.from({ length: 5 }, () => pickAnchoredStar(stars, targets, 'sf1-fixed-seed'));
    const first = runs[0]!;
    for (const run of runs) {
      expect(run).not.toBeNull();
      expect(run!.star.id).toBe(first.star.id);
      expect(run!.fingerprint).toBe(first.fingerprint);
      expect(run!.rank).toBe(first.rank);
      expect(run!.collision).toBe(false);
    }
  });

  it('不同 seed 会分散到不同恒星（不是永远选第一名）', () => {
    const ids = new Set(
      Array.from({ length: 40 }, (_, i) => pickAnchoredStar(stars, targets, `sf1-seed-${i}`)!.star.id),
    );
    expect(ids.size).toBeGreaterThan(5);
  });

  it('返回的名次与评分和排序结果一致', () => {
    const anchored = pickAnchoredStar(stars, targets, 'sf1-rank-check')!;
    const scored = stars
      .filter((s) => s.magnitude >= -0.5 && s.magnitude <= 6.5)
      .map((s) => ({ s, score: starMatchScore(s, targets) - skyAffinity(s, targets) }))
      .sort((a, b) => a.score - b.score || a.s.id - b.s.id);
    expect(anchored.star.id).toBe(scored[anchored.rank].s.id);
    expect(anchored.score).toBeCloseTo(scored[anchored.rank].score, 10);
  });

  it('已占用的星会被跳过，实现一信一星', () => {
    const first = pickAnchoredStar(stars, targets, 'sf1-unique-seed')!;
    const second = pickAnchoredStar(stars, targets, 'sf1-unique-seed', new Set([first.star.id]))!;
    expect(second.star.id).not.toBe(first.star.id);
    expect(second.rank).toBeGreaterThanOrEqual(0);
  });

  it('整个候选池都被占用时回退并显式标记 collision，不丢信', () => {
    const pooled = stars.filter((s) => s.magnitude >= -0.5 && s.magnitude <= 6.5);
    const claimed = new Set(pooled.map((s) => s.id));
    const best = [...pooled].sort(
      (a, b) =>
        starMatchScore(a, targets) - skyAffinity(a, targets) -
        (starMatchScore(b, targets) - skyAffinity(b, targets)) || a.id - b.id,
    )[0];
    const result = pickAnchoredStar(stars, targets, 'sf1-collision-seed', claimed);
    expect(result).not.toBeNull();
    expect(result!.collision).toBe(true);
    expect(result!.star.id).toBe(best.id); // 排序后第一名，不丢信
  });

  it('移除未被选中的星不会改变结果（最小重映射）', () => {
    const anchored = pickAnchoredStar(stars, targets, 'sf1-remap-seed')!;
    const reduced = stars.filter((s) => s.id !== stars[0].id || s.id === anchored.star.id);
    // 确保确实移除了另一颗星
    expect(reduced.length).toBe(stars.length - 1);
    const again = pickAnchoredStar(reduced, targets, 'sf1-remap-seed')!;
    expect(again.star.id).toBe(anchored.star.id);
  });

  it('移除被选中的星后才会重新锚定', () => {
    const anchored = pickAnchoredStar(stars, targets, 'sf1-remap-seed')!;
    const reduced = stars.filter((s) => s.id !== anchored.star.id);
    const again = pickAnchoredStar(reduced, targets, 'sf1-remap-seed')!;
    expect(again.star.id).not.toBe(anchored.star.id);
  });

  it('空星表返回 null', () => {
    expect(pickAnchoredStar([], targets, 'sf1-empty')).toBeNull();
  });

  it('锚定结果自带可离线复核的回执', () => {
    const anchored = pickAnchoredStar(stars, targets, 'sf1-receipt-seed')!;
    expect(anchored.receipt).toBe(anchorReceipt('sf1-receipt-seed', anchored.star.id));
    expect(verifyAnchorReceipt(anchored.receipt, 'sf1-receipt-seed', anchored.star.id)).toBe(true);
    expect(verifyAnchorReceipt(anchored.receipt, 'sf1-other-seed', anchored.star.id)).toBe(false);
    expect(verifyAnchorReceipt(anchored.receipt, 'sf1-receipt-seed', anchored.star.id + 1)).toBe(false);
    expect(anchored.receipt).not.toContain(String(anchored.star.id));
  });
});

describe('星位回执', () => {
  it('格式固定且不含正文', () => {
    const receipt = anchorReceipt('sf1-abc', 123456);
    expect(receipt).toMatch(/^sf1\.[0-9a-z]+\.[0-9a-z]{8}\.[0-9a-z]{1,7}$/);
    expect(receipt).not.toContain('seed');
  });

  it('同 seed + 同星恒定，任一变化即失效', () => {
    const receipt = anchorReceipt('sf1-abc', 123456);
    expect(anchorReceipt('sf1-abc', 123456)).toBe(receipt);
    expect(anchorReceipt('sf1-abd', 123456)).not.toBe(receipt);
    expect(anchorReceipt('sf1-abc', 123457)).not.toBe(receipt);
    expect(verifyAnchorReceipt(receipt, 'sf1-abc', 123456)).toBe(true);
    expect(verifyAnchorReceipt('sf1.abc.def', 'sf1-abc', 123456)).toBe(false);
  });
});

describe('情绪共鸣频段（ERF）', () => {
  it('同一情绪向量恒定且格式正确', () => {
    const a = emotionResonanceBand(EMOTION);
    expect(a).toBe(emotionResonanceBand({ ...EMOTION }));
    expect(a).toMatch(/^ERF-[0-9A-F]{8}$/);
    expect(resonanceDistance(a, a)).toBe(0);
  });

  it('情绪类型不同会产生明显距离', () => {
    const lonely = emotionResonanceBand(EMOTION);
    const hopeful = emotionResonanceBand({ ...EMOTION, type: 'hope', valence: 9, arousal: 8 });
    const distance = resonanceDistance(lonely, hopeful);
    expect(distance).toBeGreaterThan(6);
    expect(resonanceDistance(hopeful, lonely)).toBe(distance);
  });

  it('轻微情绪变化只翻转少量 bit（可用于同频匹配）', () => {
    const base = emotionResonanceBand(EMOTION);
    const near = emotionResonanceBand({ ...EMOTION, valence: EMOTION.valence + 0.2 });
    expect(resonanceDistance(base, near)).toBeLessThanOrEqual(8);
  });

  it('非法频段返回最大距离，不抛异常', () => {
    expect(resonanceDistance('', 'ERF-00000000')).toBe(32);
    expect(resonanceDistance('ERF-123', 'ERF-00000000')).toBe(32);
  });
});

describe('星位指纹', () => {
  it('固定长度且同输入恒定', () => {
    const a = anchorFingerprint('sf1-abc', 123);
    const b = anchorFingerprint('sf1-abc', 123);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-z]{8}$/);
  });

  it('seed 或星 id 变化时指纹变化', () => {
    expect(anchorFingerprint('sf1-abc', 123)).not.toBe(anchorFingerprint('sf1-abd', 123));
    expect(anchorFingerprint('sf1-abc', 123)).not.toBe(anchorFingerprint('sf1-abc', 124));
  });

  it('hash32 跨平台稳定（FNV-1a 参考值）', () => {
    expect(hash32('')).toBe(0x811c9dc5);
    expect(hash32('a')).toBe(0xe40c292c);
    expect(hash32('foobar')).toBe(0xbf9cf968);
  });
});

describe('绝对星等', () => {
  it('10 秒差距处等于视星等', () => {
    expect(absoluteMagnitude(4.2, 10)).toBeCloseTo(4.2, 10);
  });

  it('100 秒差距处暗 5 等', () => {
    expect(absoluteMagnitude(6, 100)).toBeCloseTo(1, 10);
  });

  it('1 秒差距处亮 5 等', () => {
    expect(absoluteMagnitude(6, 1)).toBeCloseTo(11, 10);
  });

  it('非法距离回退到 10 秒差距，不产生 NaN', () => {
    expect(absoluteMagnitude(3, 0)).toBeCloseTo(3, 10);
    expect(absoluteMagnitude(3, -5)).toBeCloseTo(3, 10);
    expect(absoluteMagnitude(3, Number.NaN)).toBeCloseTo(3, 10);
  });
});

describe('历史情绪类型归一化', () => {
  it('现行六类原样返回', () => {
    for (const t of ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'] as const) {
      expect(normalizeEmotionType(t)).toBe(t);
    }
  });

  it('旧标签映射到最接近的现行类型', () => {
    expect(normalizeEmotionType('guilt')).toBe('regret');
    expect(normalizeEmotionType('gratitude')).toBe('relief');
    expect(normalizeEmotionType('sadness')).toBe('loneliness');
    expect(normalizeEmotionType('fear')).toBe('anxiety');
    expect(normalizeEmotionType('love')).toBe('longing');
    expect(normalizeEmotionType('joy')).toBe('hope');
  });

  it('大小写/空白/未知值有安全兜底', () => {
    expect(normalizeEmotionType(' HOPE ')).toBe('hope');
    expect(normalizeEmotionType('unknown-type')).toBe('hope');
    expect(normalizeEmotionType(null)).toBe('hope');
    expect(normalizeEmotionType(undefined)).toBe('hope');
  });
});
