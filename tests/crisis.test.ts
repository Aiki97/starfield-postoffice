/**
 * 星穹邮局 · 危机检测回归测试
 *
 * 守护：关键词表必须覆盖常见的口语化/委婉轻生表达（含非字面的表述），
 * 防止将来误删词条导致"求助通道"在该触发时失效。
 */
import { describe, it, expect } from 'vitest';
import { detectCrisis } from '../server/crisis';

describe('detectCrisis - 危机信号识别', () => {
  it('命中直白表达（想死/自杀）', () => {
    expect(detectCrisis('我觉得活着没意思，甚至想死')).toBe(true);
    expect(detectCrisis('不想活了，整天都是煎熬')).toBe(true);
  });

  it('命中委婉表达（结束一切/一了百了/撑不下去）', () => {
    expect(detectCrisis('最近太累了，想过结束一切')).toBe(true);
    expect(detectCrisis('不如一了百了算了')).toBe(true);
    expect(detectCrisis('我真的撑不下去了')).toBe(true);
  });

  it('不误伤普通情绪表达', () => {
    expect(detectCrisis('好久没见老朋友，有点想念以前的日子')).toBe(false);
    expect(detectCrisis('终于把拖欠的作业赶完了，解脱了不少')).toBe(false);
    expect(detectCrisis('今晚的月亮很亮，一个人散步很安静')).toBe(false);
  });
});