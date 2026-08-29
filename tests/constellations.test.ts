/**
 * 星穹邮局 · 星座数据与内容安全测试
 */
import { describe, it, expect } from 'vitest';
import { CONSTELLATIONS, STAR_MANSIONS, constellationById } from '../src/data/constellations';
import { checkContent } from '../server/sensitive';

describe('88 星座数据', () => {
  it('包含 88 个星座', () => {
    expect(CONSTELLATIONS.length).toBe(88);
  });

  it('黄道十二星座都在其中', () => {
    const ids = CONSTELLATIONS.map((c) => c.id);
    for (const z of ['Ari', 'Tau', 'Gem', 'Cnc', 'Leo', 'Vir', 'Lib', 'Sco', 'Sgr', 'Cap', 'Aqr', 'Psc']) {
      expect(ids).toContain(z);
    }
  });

  it('每个星座都有中文名/神话/连线', () => {
    for (const c of CONSTELLATIONS) {
      expect(c.nameZh.length).toBeGreaterThan(0);
      expect(c.mythology.length).toBeGreaterThan(3);
      expect(c.lines.length).toBeGreaterThan(0);
      // 坐标在合理范围
      for (const seg of c.lines) {
        for (const p of seg) {
          expect(Math.abs(p[0])).toBeLessThan(5000);
          expect(Math.abs(p[1])).toBeLessThan(5000);
          expect(Math.abs(p[2])).toBeLessThan(5000);
        }
      }
    }
  });

  it('constellationById 可查询', () => {
    expect(constellationById('Ori')?.nameZh).toBe('猎户座');
    expect(constellationById('Ursa')).toBeUndefined();
  });
});

describe('二十八宿', () => {
  it('28 个星宿，四象各 7 宿', () => {
    expect(STAR_MANSIONS.length).toBe(28);
    const dirs = new Set(STAR_MANSIONS.map((m) => m.direction));
    expect(dirs.size).toBe(4);
    for (const d of dirs) {
      expect(STAR_MANSIONS.filter((m) => m.direction === d).length).toBe(7);
    }
  });

  it('序号 1-28 连续', () => {
    const ords = STAR_MANSIONS.map((m) => m.ordinal).sort((a, b) => a - b);
    expect(ords).toEqual(Array.from({ length: 28 }, (_, i) => i + 1));
  });
});

describe('内容安全审核', () => {
  it('正常内容通过', () => {
    expect(checkContent('今晚的月亮真美，我想念远方的朋友').ok).toBe(true);
  });

  it('暴力词拦截', () => {
    const r = checkContent('我想去杀人');
    expect(r.ok).toBe(false);
    expect(r.level).toBe('block');
  });

  it('广告词提示', () => {
    const r = checkContent('加微信看更多');
    expect(r.ok).toBe(false);
    expect(r.level).toBe('prompt');
  });

  it('正常表达不误伤', () => {
    expect(checkContent('我好像有点难过，但会好起来的').ok).toBe(true);
  });
});
