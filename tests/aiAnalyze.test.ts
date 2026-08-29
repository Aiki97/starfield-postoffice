/**
 * 星穹邮局 · AI 情绪分析层测试
 *
 * 覆盖：
 * - parseEmotion：模型输出解析与全字段校验（含 VAD 维度、非法值 clamp/拒绝）
 * - 无任何 API Key 时 analyzeWithAI 优雅返回 null（不发起网络、不崩溃）
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  parseEmotion,
  AI_PROMPT,
  analyzeWithAI,
} from '../server/aiAnalyze';

/** 真实调用智谱 API 的集成用例：仅 GLM_TEST=1 时执行（避免每次跑测试都消耗额度） */
const runLive = process.env.GLM_TEST === '1';

describe('parseEmotion - 解析与校验', () => {
  it('解析合法 JSON，返回完整结构（含 VAD 维度）', () => {
    const r = parseEmotion(
      '{"type":"longing","temperature":"cold","weight":8,"timeFeel":"past","intensity":9,"valence":2,"arousal":4,"dominance":3}',
    );
    expect(r).toEqual({
      type: 'longing',
      temperature: 'cold',
      weight: 8,
      timeFeel: 'past',
      intensity: 9,
      valence: 2,
      arousal: 4,
      dominance: 3,
    });
  });

  it('容忍 JSON 之外的冗余文本（模型偶尔会带解释）', () => {
    const r = parseEmotion('根据分析，结果如下：\n{"type":"hope","temperature":"warm","weight":2,"timeFeel":"future","intensity":6,"valence":8,"arousal":6,"dominance":7}\n完毕');
    expect(r?.type).toBe('hope');
    expect(r?.valence).toBe(8);
  });

  it('非法情绪类型 → 拒绝（返回 null，交给降级）', () => {
    const r = parseEmotion('{"type":"angry","temperature":"warm","weight":5,"timeFeel":"present","intensity":5,"valence":5,"arousal":5,"dominance":5}');
    expect(r).toBeNull();
  });

  it('非法 temperature/timeFeel → 拒绝', () => {
    const bad = '{"type":"hope","temperature":"hot","weight":5,"timeFeel":"future","intensity":5,"valence":5,"arousal":5,"dominance":5}';
    expect(parseEmotion(bad)).toBeNull();
  });

  it('超出范围的值会被钳制到 1-10', () => {
    const r = parseEmotion('{"type":"relief","temperature":"warm","weight":99,"timeFeel":"present","intensity":-5,"valence":0,"arousal":11,"dominance":5}');
    expect(r?.weight).toBe(10);
    expect(r?.intensity).toBe(1);
    expect(r?.valence).toBe(1);
    expect(r?.arousal).toBe(10);
  });

  it('非 JSON 输出 → 拒绝', () => {
    expect(parseEmotion('我今天心情不错')).toBeNull();
  });
});

describe('parseEmotion - 疏导回音字段（reply/advice）', () => {
  it('解析合法 JSON 时提取 reply/advice', () => {
    const r = parseEmotion(
      '{"type":"regret","temperature":"cold","weight":8,"timeFeel":"past","intensity":9,"valence":2,"arousal":5,"dominance":4,"reply":"那时的遗憾，星星替你收好了。","advice":"今晚给自己留 10 分钟，只做一件开心的事。"}',
    );
    expect(r?.reply).toBe('那时的遗憾，星星替你收好了。');
    expect(r?.advice).toContain('10 分钟');
  });

  it('reply 类型非法时安全缺省为 undefined（不整体否决）', () => {
    const r = parseEmotion(
      '{"type":"hope","temperature":"warm","weight":3,"timeFeel":"future","intensity":7,"valence":8,"arousal":7,"dominance":7,"reply":123}',
    );
    expect(r).not.toBeNull();
    expect((r as { reply?: string }).reply).toBeUndefined();
  });

  it('无 reply/advice 字段时返回 undefined（与旧行为兼容）', () => {
    const r = parseEmotion(
      '{"type":"longing","temperature":"cold","weight":7,"timeFeel":"past","intensity":8,"valence":3,"arousal":4,"dominance":2}',
    );
    expect(r?.reply).toBeUndefined();
  });
});
describe('analyzeWithAI - 无 Key 降级', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('清空 Key 后优雅返回 null（绝不打外网、不中断写信流程）', async () => {
    vi.stubEnv('GLM_API_KEY', '');
    vi.stubEnv('DEEPSEEK_API_KEY', '');
    const r = await analyzeWithAI('今天有点累，但还好');
    expect(r).toBeNull();
  });

  it.skipIf(!runLive)('配置 Key 后返回合法的 EmotionResult 或 null（不会抛异常）', async () => {
    // 有 Key 的真实调用可能打外网，只在显式 GLM_TEST=1 时验证真实链路
    const r = await analyzeWithAI('今天有点累，但还好');
    // 要么 null，要么是结构完整的 EmotionResult
    expect(r === null || (r && typeof r.type === 'string' && 'valence' in r)).toBe(true);
  });
});
describe('疏导边界（危机与严重度引导规则必须保留）', () => {
  it('AI_PROMPT 必须包含危机转介引导（心理援助热线）', () => {
    expect(AI_PROMPT).toContain('12356');
    expect(AI_PROMPT).toContain('心理援助');
  });

  it('AI_PROMPT 必须包含严重度感知的 advice 规则（低落时不强推大目标）', () => {
    expect(AI_PROMPT).toContain('先求稳');
  });
});
