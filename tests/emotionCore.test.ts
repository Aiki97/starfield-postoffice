/**
 * 星穹邮局 · 情绪引擎 golden tests
 *
 * 覆盖 emotionCore 的核心逻辑：
 * - 情绪分类（关键词 + 语义 + 语法敏感）
 * - 温度 / 重量 / 时间感 / VAD 取值区间
 * - 星配评分与最优选择
 * - B-V → RGB 映射边界
 */
import { describe, it, expect } from 'vitest';
import {
  analyzeEmotionLocal,
  buildMatchTargets,
  starMatchScore,
  pickBestStar,
  bvToRGB,
  syntaxModifier,
  buildSemanticVector,
  cosineSimilarity,
  EMOTION_VAD,
  typeToBV,
  timeToDistance,
} from '../src/utils/emotionCore';

// ============================================================
// 情绪分类 golden cases
// ============================================================

describe('analyzeEmotionLocal 情绪分类', () => {
  const cases: Array<[string, string, Partial<Record<string, unknown>>?]> = [
    // 思念
    ['凌晨三点，我又想起你了，那些回不去的旧时光。', 'longing'],
    ['好想念从前一起看星星的那个夏天。', 'longing'],
    // 遗憾
    ['如果当初没有错过，也许一切都会不一样。', 'regret'],
    ['我真的很后悔，当初没有勇气说出口。', 'regret'],
    // 释然
    ['终于放下了，感觉整个人都轻松了。', 'relief'],
    ['过去的事就让它过去吧，我释怀了。', 'relief'],
    // 焦虑
    ['明天就要交论文了，我好焦虑，紧张得睡不着。', 'anxiety'],
    ['最近压力好大，对未来感到恐惧和不安。', 'anxiety'],
    // 孤独
    ['一个人吃饭，一个人走路，一个人看日落，好孤独。', 'loneliness'],
    ['在这座城市里，没有人理解我，我格格不入。', 'loneliness'],
    // 希望
    ['我相信明天会更好，未来可期，加油！', 'hope'],
    ['新的开始，充满希望，一切都会好起来的。', 'hope'],
  ];

  for (const [text, expected] of cases) {
    it(`"${text.slice(0, 12)}..." → ${expected}`, () => {
      const r = analyzeEmotionLocal(text);
      expect(r.type).toBe(expected);
    });
  }
});

// ============================================================
// 语法敏感评分
// ============================================================

describe('syntaxModifier 语法敏感', () => {
  it('程度副词增强', () => {
    expect(syntaxModifier('我特别特别难过')).toBeGreaterThan(1);
    expect(syntaxModifier('我很难过')).toBeGreaterThan(1);
  });

  it('减弱词降低', () => {
    expect(syntaxModifier('我有点难过')).toBeLessThan(1);
  });

  it('奇数否定大幅降低', () => {
    expect(syntaxModifier('我一点都不难过')).toBeLessThan(0.5);
  });

  it('输出被限制在 [0.2, 5]', () => {
    expect(syntaxModifier('极其极其极其极其极其极其难过')).toBeLessThanOrEqual(5);
  });
});

// ============================================================
// 语义向量
// ============================================================

describe('语义向量与相似度', () => {
  it('8 维向量', () => {
    const v = buildSemanticVector('我想念曾经的朋友');
    expect(v).toHaveLength(8);
    v.forEach((x) => expect(x).toBeGreaterThanOrEqual(0));
  });

  it('相同向量余弦为 1', () => {
    const a = [1, 0, 0, 1, 0, 0, 1, 0];
    expect(cosineSimilarity(a, a)).toBeCloseTo(1);
  });

  it('正交向量余弦为 0', () => {
    const a = [1, 0, 0, 0, 0, 0, 0, 0];
    const b = [0, 1, 0, 0, 0, 0, 0, 0];
    expect(cosineSimilarity(a, b)).toBeCloseTo(0);
  });
});

// ============================================================
// 匹配目标与评分
// ============================================================

describe('星配：buildMatchTargets + starMatchScore + pickBestStar', () => {
  it('目标参数在合理区间', () => {
    const emotion = analyzeEmotionLocal('我好孤独，没有人陪我');
    const targets = buildMatchTargets(emotion);
    expect(targets.targetBV).toBeGreaterThan(-1);
    expect(targets.targetBV).toBeLessThan(2);
    expect(targets.targetMag).toBeGreaterThan(0);
    expect(targets.targetMag).toBeLessThan(7);
    expect(targets.targetDist).toBeOneOf(Object.values(timeToDistance));
  });

  it('更契合的恒星得分更低', () => {
    const emotion = analyzeEmotionLocal('我好孤独，没有人陪我');
    const targets = buildMatchTargets(emotion);
    const exact = { bv: targets.targetBV, magnitude: targets.targetMag, absMagnitude: targets.targetAbsMag, distance: targets.targetDist };
    const far = { bv: (targets.targetBV + 1) % 2, magnitude: targets.targetMag + 3, absMagnitude: targets.targetAbsMag + 5, distance: targets.targetDist + 900 };
    expect(starMatchScore(exact, targets)).toBeLessThan(starMatchScore(far, targets));
  });

  it('pickBestStar 返回得分最低者', () => {
    const emotion = analyzeEmotionLocal('孤独');
    const targets = buildMatchTargets(emotion);
    const near = { id: 1, bv: targets.targetBV, magnitude: targets.targetMag, absMagnitude: targets.targetAbsMag, distance: targets.targetDist };
    const mid = { id: 2, bv: targets.targetBV + 0.4, magnitude: targets.targetMag + 1, absMagnitude: targets.targetAbsMag + 2, distance: targets.targetDist + 300 };
    const far = { id: 3, bv: targets.targetBV + 0.9, magnitude: targets.targetMag + 2.5, absMagnitude: targets.targetAbsMag + 4, distance: targets.targetDist + 800 };
    const best = pickBestStar([far, mid, near], targets);
    expect(best?.id).toBe(1);
  });

  it('空数组返回 null', () => {
    const emotion = analyzeEmotionLocal('希望明天会更好');
    expect(pickBestStar([], buildMatchTargets(emotion))).toBeNull();
  });
});

// ============================================================
// VAD 区间
// ============================================================

describe('VAD 连续维度', () => {
  const samples = [
    '我真的好难过，心都碎了，眼泪止不住地流',
    '太开心了，感觉幸福到要飞起来！',
    '有点紧张，不太确定未来会怎样',
    '这是一个普通的句子',
  ];
  for (const text of samples) {
    it(`"${text.slice(0, 10)}..." VAD ∈ [1,10]`, () => {
      const r = analyzeEmotionLocal(text);
      expect(r.valence).toBeGreaterThanOrEqual(1);
      expect(r.valence).toBeLessThanOrEqual(10);
      expect(r.arousal).toBeGreaterThanOrEqual(1);
      expect(r.arousal).toBeLessThanOrEqual(10);
      expect(r.dominance).toBeGreaterThanOrEqual(1);
      expect(r.dominance).toBeLessThanOrEqual(10);
    });
  }

  it('每个情绪类型都有 VAD 基准与中文子类', () => {
    for (const type of Object.keys(EMOTION_VAD)) {
      expect(EMOTION_VAD[type as keyof typeof EMOTION_VAD].subTypes.length).toBeGreaterThanOrEqual(5);
    }
  });
});

// ============================================================
// B-V → RGB
// ============================================================

describe('bvToRGB 映射', () => {
  it('边界值不越界', () => {
    for (const bv of [-5, -0.4, 0, 0.5, 1, 2, 10]) {
      const [r, g, b] = bvToRGB(bv);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(1);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
    }
  });

  it('蓝星（负 B-V）蓝色分量最高', () => {
    const [r, g, b] = bvToRGB(-0.3);
    expect(b).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(g);
  });

  it('红星（高 B-V）红色分量最高', () => {
    const [r, g, b] = bvToRGB(1.8);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThanOrEqual(b);
  });

  it('typeToBV 覆盖全部情绪类型', () => {
    expect(Object.keys(typeToBV)).toEqual(['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope']);
  });
});

// ============================================================
// 温度/时间感
// ============================================================

describe('温度与时间感', () => {
  it('温暖词 → warm', () => {
    expect(analyzeEmotionLocal('谢谢你，我真的很开心，很幸福').temperature).toBe('warm');
  });
  it('寒冷词 → cold', () => {
    expect(analyzeEmotionLocal('我好孤独，难过，绝望，心碎').temperature).toBe('cold');
  });
  it('过去词 → past', () => {
    expect(analyzeEmotionLocal('曾经的那些回忆，回不去了').timeFeel).toBe('past');
  });
  it('未来词 → future', () => {
    expect(analyzeEmotionLocal('我相信未来，期待明天').timeFeel).toBe('future');
  });
});