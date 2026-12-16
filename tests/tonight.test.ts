/**
 * 星穹邮局 · 「此刻抬头」测试
 * 验证：只推荐地平线以上的星、按可看性排序、北京能看到北极星。
 */
import { describe, it, expect } from 'vitest';
import {
  formatClock,
  pickEpochStar,
  pickTonightStar,
  visibleStars,
} from '../src/utils/tonight';

const when = new Date('2026-11-13T14:14:00Z'); // 北京时间 22:14

describe('visibleStars', () => {
  it('只返回地平线以上至少 8° 的星', () => {
    const list = visibleStars(when);
    expect(list.length).toBeGreaterThan(0);
    for (const item of list) {
      expect(item.altitude).toBeGreaterThan(8);
      expect(item.azimuth).toBeGreaterThanOrEqual(0);
      expect(item.azimuth).toBeLessThan(360);
    }
  });

  it('按「亮星优先 + 高度」排序', () => {
    const list = visibleStars(when);
    const score = (item: (typeof list)[number]) =>
      item.altitude + Math.max(0, 3.5 - item.knowledge.magnitude) * 10;
    for (let i = 1; i < list.length; i++) {
      expect(score(list[i])).toBeLessThanOrEqual(score(list[i - 1]));
    }
  });

  it('北京夜晚能看到北极星', () => {
    const names = visibleStars(when).map((x) => x.knowledge.name);
    expect(names).toContain('北极星');
  });
});

describe('pickTonightStar / pickEpochStar', () => {
  it('都能给出一颗可见星', () => {
    expect(pickTonightStar(when)?.altitude).toBeGreaterThan(8);
    expect(pickEpochStar(when).altitude).toBeGreaterThan(0);
  });

  it('时刻天球优先选舒适高度带的亮星，而不是天顶附近', () => {
    // 2026-09-02 07:02 北京：五车二在 83°，天狼星在 31°
    const pick = pickEpochStar(new Date('2026-09-02T07:02:48+08:00'));
    expect(pick.altitude).toBeGreaterThanOrEqual(15);
    expect(pick.altitude).toBeLessThanOrEqual(70);
    expect(pick.knowledge.name).toBe('天狼星');
  });
});

describe('formatClock', () => {
  it('输出本地时间 HH:MM', () => {
    expect(formatClock(new Date(2026, 10, 13, 22, 4))).toBe('22:04');
  });
});
