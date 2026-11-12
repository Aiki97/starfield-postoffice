import { describe, it, expect } from 'vitest';
import { starPositionFrom, starColorFromBv } from '../server/starMath';

/**
 * 回归样本直接取自迁移前的 star_post.db（id 27 / 41 / 43），
 * 保证「删掉 x/y/z/color 列、按需推导」与旧库逐位一致。
 */
describe('starMath：入库字段瘦身后的坐标/颜色还原', () => {
  it('赤道坐标还原 HYG x/y/z', () => {
    const cases = [
      { ra: 0.00033463, dec: 38.85927781, distance: 334.1479, xyz: [260.197, 0.023, 209.648] },
      { ra: 0.000576, dec: -51.89353904, distance: 136.7402, xyz: [84.386, 0.013, -107.596] },
      { ra: 0.00066432, dec: -40.59120296, distance: 383.802, xyz: [291.448, 0.051, -249.724] },
    ];
    for (const c of cases) {
      const [x, y, z] = starPositionFrom(c.ra, c.dec, c.distance);
      expect(x).toBeCloseTo(c.xyz[0], 2);
      expect(y).toBeCloseTo(c.xyz[1], 2);
      expect(z).toBeCloseTo(c.xyz[2], 2);
    }
  });

  it('B-V 还原入库 RGB', () => {
    expect(starColorFromBv(-0.019)[0]).toBeCloseTo(0.981475, 5);
    expect(starColorFromBv(0.37)[1]).toBeCloseTo(0.71325, 5);
    expect(starColorFromBv(0.902)[2]).toBeCloseTo(0.1845, 5);
  });

  it('缺失/非法 bv 回退到 0.5', () => {
    expect(starColorFromBv(NaN)).toEqual(starColorFromBv(0.5));
  });
});
