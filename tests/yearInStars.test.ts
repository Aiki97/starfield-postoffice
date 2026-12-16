import { describe, it, expect } from 'vitest';
import type { EmotionVector, StarLetter } from '../src/store/starStore';
import { summarizeYear } from '../src/utils/yearInStars';

const emotion = (type: EmotionVector['type']): EmotionVector => ({
  type,
  temperature: 'neutral',
  weight: 5,
  timeFeel: 'present',
  intensity: 5,
  valence: 5,
  arousal: 5,
  dominance: 5,
});

const letter = (
  iso: string,
  type: EmotionVector['type'],
  echoes = { same: 0, understand: 0, better: 0, cheer: 0 },
  capsuleOpenAt?: number,
): StarLetter => ({
  starId: 1,
  content: '测试',
  emotion: emotion(type),
  createdAt: new Date(iso).getTime(),
  echoes,
  isPublic: false,
  capsuleOpenAt,
  delivery: 'sent',
});

describe('yearInStars：年度星轨统计', () => {
  const now = new Date('2026-11-12T00:00:00+08:00').getTime();

  it('只统计目标年份，并按月分桶', () => {
    const summary = summarizeYear([
      letter('2026-01-05T10:00:00+08:00', 'hope'),
      letter('2026-01-20T10:00:00+08:00', 'hope'),
      letter('2026-11-01T10:00:00+08:00', 'loneliness'),
      letter('2025-12-31T10:00:00+08:00', 'regret'),
    ], 2026, now);

    expect(summary.count).toBe(3);
    expect(summary.months[0]).toBe(2);
    expect(summary.months[10]).toBe(1);
    expect(summary.months.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('汇总回声、封印信与主导情绪', () => {
    const summary = summarizeYear([
      letter('2026-03-01T10:00:00+08:00', 'longing', { same: 2, understand: 1, better: 0, cheer: 0 }),
      letter('2026-04-01T10:00:00+08:00', 'longing', { same: 0, understand: 3, better: 1, cheer: 0 }),
      letter('2026-05-01T10:00:00+08:00', 'hope', { same: 0, understand: 0, better: 0, cheer: 4 }, now + 86400000),
    ], 2026, now);

    expect(summary.echoes).toBe(11);
    expect(summary.sealed).toBe(1);
    expect(summary.dominantEmotion).toBe('longing');
    expect(summary.dominantCount).toBe(2);
  });

  it('情绪并列时按稳定顺序取「希望」', () => {
    const summary = summarizeYear([
      letter('2026-02-01T10:00:00+08:00', 'loneliness'),
      letter('2026-02-02T10:00:00+08:00', 'hope'),
    ], 2026, now);
    expect(summary.dominantEmotion).toBe('hope');
    expect(summary.dominantCount).toBe(1);
  });

  it('没有当年信件时返回空统计而不是 NaN', () => {
    const summary = summarizeYear([letter('2024-01-01T10:00:00+08:00', 'relief')], 2026, now);
    expect(summary.count).toBe(0);
    expect(summary.echoes).toBe(0);
    expect(summary.sealed).toBe(0);
    expect(summary.dominantEmotion).toBeNull();
    expect(summary.months).toEqual(Array(12).fill(0));
  });
});
