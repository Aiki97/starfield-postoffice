/**
 * 星穹邮局 · 疏导链路升级：高危情绪回复的兜底求助引导（ensureCareGuidance）测试
 *
 * 目标：AI 回复的求助引导不能只依赖模型自觉（免费模型实测会漏），
 * 用确定性规则兜底——高危情绪下无论 LLM 是否给出引导，回复最终都必须带出求助通道。
 * 同时保证：不重复追加、不耽误积极情绪、不污染低危回复。
 */
import { describe, it, expect } from 'vitest';
import { ensureCareGuidance, isHighCare, careGuidanceText } from '../server/careGuidance';

describe('isHighCare - 高危（需兜底引导）判定', () => {
  it('intensity>=8 且非积极情绪 → 高危', () => {
    expect(isHighCare({ type: 'anxiety', intensity: 8, valence: 2, weight: 7 })).toBe(true);
  });

  it('valence<=3 且 weight>=6 → 高危（即使 intensity 不高）', () => {
    expect(isHighCare({ type: 'loneliness', intensity: 5, valence: 2, weight: 8 })).toBe(true);
  });

  it('hope / relief 积极情绪 → 永远不高危（不强行上引导）', () => {
    expect(isHighCare({ type: 'hope', intensity: 9, valence: 2, weight: 8 })).toBe(false);
    expect(isHighCare({ type: 'relief', intensity: 8, valence: 7, weight: 6 })).toBe(false);
  });

  it('轻中度情绪 → 不高危', () => {
    expect(isHighCare({ type: 'longing', intensity: 4, valence: 5, weight: 3 })).toBe(false);
    expect(isHighCare({ type: 'anxiety', intensity: 7, valence: 4, weight: 4 })).toBe(false);
  });
});

describe('ensureCareGuidance - 高危时必带引导', () => {
  it('高危 + 回复无引导 → 追加（含热线号码）', () => {
    const r = ensureCareGuidance('我明白你现在很累，你的感受是真的。', { type: 'anxiety', intensity: 8, valence: 2, weight: 7 });
    expect(r).toContain('12356');
    expect(r).toContain('我明白你现在很累');
  });

  it('高危 + valence<=3/weight>=6 → 同样追加', () => {
    const r = ensureCareGuidance('一个人待着的时候，心里空空的。', { type: 'loneliness', intensity: 5, valence: 2, weight: 8 });
    expect(r).toContain('12356');
  });

  it('高危 + 回复已含引导 → 不重复追加', () => {
    const reply = '这样的感受不要一个人扛，可以拨打 24 小时心理援助热线 12356。';
    expect(ensureCareGuidance(reply, { type: 'anxiety', intensity: 9, valence: 2, weight: 8 })).toBe(reply);
  });

  it('高危 + 无回复 → 生成完整安抚 + 引导', () => {
    const r = ensureCareGuidance('', { type: 'anxiety', intensity: 9, valence: 2, weight: 8 });
    expect(r).toContain('12356');
    expect(r.length).toBeGreaterThan(15);
  });
});

describe('ensureCareGuidance - 不误伤', () => {
  it('积极情绪（hope/relief）→ 保持原回复，不加热线', () => {
    const reply = '终于放下了，心里一下子轻了。';
    const r = ensureCareGuidance(reply, { type: 'relief', intensity: 8, valence: 7, weight: 2 });
    expect(r).toBe(reply);
    expect(r).not.toContain('12356');
  });

  it('轻中度回复 → 一字不改', () => {
    const reply = '那份想念很轻，但很真。';
    const r = ensureCareGuidance(reply, { type: 'longing', intensity: 4, valence: 5, weight: 3 });
    expect(r).toBe(reply);
  });

  it('valence 高（>=6）即使 weight 大 → 不加引导', () => {
    const reply = '虽然有点累，但做完很有成就感。';
    const r = ensureCareGuidance(reply, { type: 'anxiety', intensity: 6, valence: 7, weight: 6 });
    expect(r).toBe(reply);
  });
});

describe('careGuidanceText - 模板池', () => {
  it('引导文案必须包含可执行的热线渠道（12356）', () => {
    expect(careGuidanceText()).toContain('12356');
  });
});