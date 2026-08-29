/**
 * AI 疏导链路 · 本地兜底回音（emotionCore.emotionReplyText）单测
 * 验证：六种情绪都有专属回音；风格不诊断不说教；未知类型安全回退。
 */
import { describe, it, expect } from 'vitest';
import { emotionReplyText } from '../src/utils/emotionCore';

describe('emotionReplyText - AI 疏导本地兜底回音', () => {
  it('六种情绪均有专属回音且非空', () => {
    for (const t of ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope']) {
      const r = emotionReplyText(t);
      expect(r.length).toBeGreaterThan(10);
      expect(r).not.toContain('诊断');
      expect(r).not.toContain('症');
    }
  });

  it('未知类型回退到默认回音', () => {
    expect(emotionReplyText('whatever')).toContain('星星');
  });

  it('回音风格：共情、具体、不诊断不说教', () => {
    const text = emotionReplyText('loneliness');
    expect(text).not.toMatch(/你必须|你应该|你需要治疗|抑郁症|焦虑症/);
    expect(text).toContain('陪着你');
  });
});