/**
 * 星穹邮局 · 恒星知识库匹配测试
 * 验证：J2000 坐标能正确匹配到知名恒星知识卡
 */
import { describe, it, expect } from 'vitest';
import { STAR_KNOWLEDGE, matchStarKnowledge, matchStarKnowledgeWithDist } from '../src/data/starKnowledge';

describe('starKnowledge 数据完整性', () => {
  it('至少 20 颗知名恒星', () => {
    expect(STAR_KNOWLEDGE.length).toBeGreaterThanOrEqual(20);
  });

  it('每颗星都有完整字段', () => {
    for (const k of STAR_KNOWLEDGE) {
      expect(k.name.length).toBeGreaterThan(0);
      expect(k.constellation.length).toBeGreaterThan(0);
      expect(k.science.length).toBeGreaterThan(10);
      expect(k.ra).toBeGreaterThan(0);
      expect(k.ra).toBeLessThan(360);
      expect(k.dec).toBeGreaterThan(-90);
      expect(k.dec).toBeLessThan(90);
    }
  });

  it('覆盖多个真实星座', () => {
    const constellations = new Set(STAR_KNOWLEDGE.map((k) => k.constellationEn));
    expect(constellations.size).toBeGreaterThanOrEqual(15);
  });

  it('包含中国二十八宿文化条目', () => {
    const withChina = STAR_KNOWLEDGE.filter((k) => k.china);
    expect(withChina.length).toBeGreaterThanOrEqual(10);
  });
});

describe('matchStarKnowledge 坐标匹配', () => {
  const cases: Array<[string, number, number, string]> = [
    ['天狼星', 101.287, -16.716, '天狼星'],
    ['织女星', 279.235, 38.784, '织女星'],
    ['北极星', 37.955, 89.264, '北极星'],
    ['心宿二', 247.352, -26.432, '心宿二'],
    ['参宿四', 88.793, 7.407, '参宿四'],
    ['牛郎星', 297.696, 8.868, '牛郎星'],
  ];

  for (const [label, ra, dec, expected] of cases) {
    it(`${label} 精确坐标 → ${expected}`, () => {
      const hit = matchStarKnowledge(ra, dec);
      expect(hit?.name).toBe(expected);
    });
  }

  it('轻微偏移（0.1°）仍能匹配', () => {
    const hit = matchStarKnowledge(101.387, -16.716); // 天狼星东移 0.1°
    expect(hit?.name).toBe('天狼星');
  });

  it('远离知名星的坐标返回 null', () => {
    expect(matchStarKnowledge(180, 0)).toBeNull();
  });

  it('返回最近距离信息', () => {
    const hit = matchStarKnowledgeWithDist(101.287, -16.716);
    expect(hit).not.toBeNull();
    expect(hit!.distDeg).toBeLessThan(0.01);
  });
});
