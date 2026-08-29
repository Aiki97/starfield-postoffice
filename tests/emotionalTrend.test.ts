/**
 * 情绪趋势分析 · 单元测试（server/emotionalTrend.ts 纯函数）
 */
import { describe, it, expect } from 'vitest';
import { computeMoodTrend, MOOD_WINDOW, LOW_VALENCE, HEAVY_WEIGHT } from '../server/emotionalTrend';

/** 便捷构造一条记录（默认中性，仅指定要覆盖的字段） */
const rec = (over: Partial<{ valence: number; weight: number; emotion_type: string }> = {}) => ({
  valence: 5,
  weight: 5,
  intensity: 5,
  emotion_type: 'present',
  ...over,
});

describe('computeMoodTrend - 情绪趋势判定', () => {
  it('无记录 → none（绝不打扰）', () => {
    const t = computeMoodTrend([]);
    expect(t.level).toBe('none');
    expect(t.message).toBeUndefined();
  });

  it('单封正常 → none', () => {
    expect(computeMoodTrend([rec({ valence: 6 })]).level).toBe('none');
  });

  it('单封明显低落（valence≤3）→ low', () => {
    const t = computeMoodTrend([rec({ valence: 2, emotion_type: 'loneliness' })]);
    expect(t.level).toBe('low');
    expect(t.lastType).toBe('loneliness');
    expect(t.message).toBeTruthy();
  });

  it('单封极沉重（weight≥8）→ low', () => {
    expect(computeMoodTrend([rec({ weight: 9 })]).level).toBe('low');
  });

  it('两封连续低落 → low（雏形信号）', () => {
    const t = computeMoodTrend([rec({ valence: 3 }), rec({ valence: 3 })]);
    expect(t.level).toBe('low');
  });

  it('三封及以上持续低落 → care（郑重接住 + 求助通道）', () => {
    const t = computeMoodTrend([
      rec({ valence: 2, emotion_type: 'regret' }),
      rec({ valence: 3, emotion_type: 'loneliness' }),
      rec({ valence: 2, emotion_type: 'anxiety' }),
    ]);
    expect(t.level).toBe('care');
    expect(t.count).toBe(3);
    expect(t.lowCount).toBe(3);
    expect(t.message).toContain('12356');
  });

  it('持续低落中夹杂一封好转 → 仍判 care（窗口过半低落）', () => {
    const t = computeMoodTrend([
      rec({ valence: 8, emotion_type: 'hope' }), // 最近一封好转了
      rec({ valence: 2, emotion_type: 'loneliness' }),
      rec({ valence: 2, emotion_type: 'regret' }),
      rec({ valence: 3, emotion_type: 'anxiety' }),
    ]);
    expect(t.level).toBe('care');
  });

  it('窗口只取最近 MOOD_WINDOW 封（窗口外的旧低落不参与）', () => {
    // 12 封：最近 5 封全部正常（valence=6），更早的 7 封全部低落（不参与判定）
    const all = Array.from({ length: 12 }, (_, i) => rec({ valence: i < 5 ? 6 : 2 }));
    const t = computeMoodTrend(all);
    expect(t.windowCount).toBeLessThanOrEqual(MOOD_WINDOW);
    expect(t.level).toBe('none');
  });

  it('阈值边界：valence=4 恰好不是低落（> LOW_VALENCE 才触发）', () => {
    expect(computeMoodTrend([rec({ valence: 4 })])).toMatchObject({ level: 'none' });
  });

  it('暴露可调阈值常量', () => {
    expect(LOW_VALENCE).toBe(4);
    expect(HEAVY_WEIGHT).toBe(8);
    expect(MOOD_WINDOW).toBe(5);
  });
});