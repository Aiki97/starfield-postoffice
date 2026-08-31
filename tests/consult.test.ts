/**
 * 星穹邮局 · 线上智能咨询链路测试
 *
 * 守护三件事：
 * 1. 无 API Key 时确定性降级（本地模板兜底，绝不打外网、绝不抛异常）——咨询流程不被打断
 * 2. 危机信号 → 必然给出求助通道（12356 / 120），这是合规红线
 * 3. 上下文注入（PHQ-9 / 情绪趋势）与历史裁剪不破坏对话结构
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { consult, detectIntent } from '../server/consult';

// 模块级捕获真实 Key，供 GLM_TEST=1 时做真实链路验证
const realGlmKey = process.env.GLM_API_KEY;

// 真实调用的集成用例：仅 GLM_TEST=1 时执行（避免每次跑测试都消耗额度）
const runLive = process.env.GLM_TEST === '1';

const PHQ9_CTX = { latestPhq9: { total: 16, level: 'moderately_severe', selfHarm: false } };
const TREND_CTX = { moodTrend: { level: 'care', avgValence: 3, lastType: 'loneliness' } };

describe('consult - 无 Key 时的确定性降级', () => {
  beforeEach(() => {
    vi.stubEnv('GLM_API_KEY', '');
    vi.stubEnv('DEEPSEEK_API_KEY', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('普通倾诉 → ok=true 且有回复（本地模板兜底，不发外网）', async () => {
    const r = await consult('今天有点累，但还好', {}, []);
    expect(r.ok).toBe(true);
    expect(r.reply.length).toBeGreaterThan(0);
    expect(r.crisis).toBeFalsy();
  });

  it('带 PHQ-9 重度 + 情绪趋势上下文 → 不崩溃、正常返回', async () => {
    const r = await consult('我最近总睡不好', { ...PHQ9_CTX, ...TREND_CTX }, []);
    expect(r.ok).toBe(true);
    expect(r.reply.length).toBeGreaterThan(0);
  });

  it('长历史（10 条）只保留结构，不抛异常', async () => {
    const history = Array.from({ length: 10 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: '第 ' + (i + 1) + ' 句话',
    }));
    const r = await consult('继续说说', {}, history);
    expect(r.ok).toBe(true);
  });

  it('非法角色历史被过滤，不影响对话', async () => {
    const history = [
      { role: 'system', content: '不应该进入的消息' },
      { role: 'user', content: '真实的话' },
    ] as unknown as { role: 'user' | 'assistant'; content: string }[];
    const r = await consult('嗯，然后呢', {}, history);
    expect(r.ok).toBe(true);
  });

  it('超长消息（600 字）被截断处理，仍正常返回', async () => {
    const long = '烦'.repeat(600);
    const r = await consult(long, {}, []);
    expect(r.ok).toBe(true);
    expect(r.reply.length).toBeGreaterThan(0);
  });

  it('空消息 → 兜底回复（不抛异常）', async () => {
    const r = await consult('', {}, []);
    expect(r.ok).toBe(true);
    expect(r.reply.length).toBeGreaterThan(0);
  });
});

describe('consult - 危机转介（合规红线）', () => {
  beforeEach(() => {
    vi.stubEnv('GLM_API_KEY', '');
    vi.stubEnv('DEEPSEEK_API_KEY', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('轻生表达 → crisis=true，回复中必然带出 12356 求助通道', async () => {
    const r = await consult('我真的撑不下去了，想过结束一切', {}, []);
    expect(r.crisis).toBe(true);
    expect(r.crisisMessage).toBeDefined();
    expect(r.crisisMessage).toContain('12356');
    // 回复正文或危机引导至少一处包含热线
    expect(r.reply + (r.crisisMessage || '')).toContain('12356');
  });

  it('自伤表达（割腕）→ crisis=true，含 120 指引', async () => {
    const r = await consult('我最近总想着割腕', {}, []);
    expect(r.crisis).toBe(true);
    expect((r.crisisMessage || '') + r.reply).toContain('120');
  });

  it('普通情绪不误触发危机', async () => {
    const r = await consult('看到久违的晚霞，心情好了一些', {}, []);
    expect(r.crisis).toBeFalsy();
  });
});

describe('consult - 真实链路（可选，GLM_TEST=1 时执行）', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.skipIf(!runLive)('配置 GLM Key 时返回结构完整的回复或确定性兜底', async () => {
    if (realGlmKey) vi.stubEnv('GLM_API_KEY', realGlmKey);
    const r = await consult('最近压力好大', PHQ9_CTX, []);
    expect(r.ok).toBe(true);
    expect(r.reply.length).toBeGreaterThan(0);
  });
});
describe('consult - 意图识别（P0/P2）', () => {
  it('问"咋办" → action（给可执行建议）', () => {
    expect(detectIntent('我失恋了咋办')).toBe('action');
  });
  it('问"怎么办" → action', () => {
    expect(detectIntent('最近睡不着怎么办')).toBe('action');
  });
  it('问星星跑题 → playful（顺着玩）', () => {
    expect(detectIntent('天上有多少颗星星')).toBe('playful');
  });
  it('普通倾诉 → emotion', () => {
    expect(detectIntent('今天有点累，但还好')).toBe('emotion');
  });
  it('轻度低落不误判为 action', () => {
    expect(detectIntent('我最近好像对什么都没了兴趣')).toBe('emotion');
  });
});