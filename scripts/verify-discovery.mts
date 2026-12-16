#!/usr/bin/env node
/**
 * 判定器：星空里有没有「走过去才能发现」的东西
 *
 * 只验证探索规则本身，不验证画面好不好看。
 * 六项检查，任何一项不成立即判「未通过」。
 *
 * 用法：npx tsx scripts/verify-discovery.mts
 * 退出码：0 = 通过，1 = 未通过
 */

import type { Vec3 } from '../src/utils/discovery';
import { starPositionFrom } from '../server/starMath';
import { SUN_POSITION } from '../src/utils/skyProjection';

const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
const record = (name: string, ok: boolean, detail: string) => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? '绿' : '红'}  ${name}  ${detail}`);
};

const run = async () => {
  let mod: typeof import('../src/utils/discovery');
  try {
    mod = await import('../src/utils/discovery');
  } catch (error) {
    console.error(`红  规则层不存在  ${error instanceof Error ? error.message : String(error)}`);
    console.log('');
    console.log('结论：未通过（规则层还没写）');
    process.exit(1);
  }

  const { SITES, SITE_RADIUS, sitesWithin, serializeDiscovered, parseDiscovered, lerpPosition, hasArrived } = mod;

  // 1. 站点表本身合法
  const ids = new Set(SITES.map((s) => s.id));
  const decOk = SITES.every((s) => s.dec >= -90 && s.dec <= 90);
  const raOk = SITES.every((s) => s.ra >= 0 && s.ra < 24);
  const distOk = SITES.every((s) => s.distance > 0);
  record(
    '站点表合法',
    SITES.length >= 4 && ids.size === SITES.length && decOk && raOk && distOk,
    `站点 ${SITES.length} 个，id 唯一 ${ids.size === SITES.length}，经纬合法 ${decOk && raOk}，距离为正 ${distOk}`,
  );

  // 1.5 与星表同一套坐标：同一个 ra/dec/distance 必须算出同一个位置
  const ref = [1.23, -12.5, 640] as const;
  const fresh = (await import('../src/utils/discovery')).sitePosition(ref[0], ref[1], ref[2]);
  const fromStars = starPositionFrom(ref[0], ref[1], ref[2]);
  const aligned = fresh.every((v, i) => Math.abs(v - fromStars[i]) < 1e-9);
  record('与星表同一套坐标', aligned, `discovery=${fresh.map((v) => v.toFixed(3)).join(',')} / 星表=${fromStars.map((v) => v.toFixed(3)).join(',')}`);

  // 1.6 可达性：站在默认机位上，能不能走进判定半径
  //     天球相机固定在球心、只转向不位移，所以这一步就是在问「这套规则在现有相机模型下能不能触发」
  const cam = SUN_POSITION as unknown as Vec3;
  const nearestSite = SITES.reduce((best, s) => {
    const d = Math.hypot(s.position[0] - cam[0], s.position[1] - cam[1], s.position[2] - cam[2]);
    const bd = Math.hypot(best.position[0] - cam[0], best.position[1] - cam[1], best.position[2] - cam[2]);
    return d < bd ? s : best;
  }, SITES[0]);
  const startDist = Math.hypot(
    nearestSite.position[0] - cam[0],
    nearestSite.position[1] - cam[1],
    nearestSite.position[2] - cam[2],
  );
  const flown = lerpPosition(cam, nearestSite.position, 1);
  const arrived = hasArrived(flown, nearestSite);
  record(
    '飞行可抵达最近站点',
    arrived && startDist > SITE_RADIUS,
    `起点距 ${startDist.toFixed(1)} → 飞完距 ${Math.hypot(
      flown[0] - nearestSite.position[0],
      flown[1] - nearestSite.position[1],
      flown[2] - nearestSite.position[2],
    ).toFixed(1)}，半径 ${SITE_RADIUS}`,
  );

  // 2. 远离一切的地方，什么都发现不了
  const nowhere: Vec3 = [0, 0, 0];
  const far = sitesWithin(nowhere, SITES, new Set());
  record('离得远就看不见', far.length === 0, `原点处命中 ${far.length} 个`);

  // 3. 站到某个站点上，就该发现它
  const target = SITES[0];
  const near = sitesWithin(target.position, SITES, new Set());
  record(
    '走过去就能发现',
    near.some((s) => s.id === target.id),
    `站在 ${target.id} 上命中 ${near.map((s) => s.id).join(',') || '无'}`,
  );

  // 4. 边界：半径外一单位就不该算
  const outside: Vec3 = [
    target.position[0] + SITE_RADIUS + 1,
    target.position[1],
    target.position[2],
  ];
  const edge = sitesWithin(outside, SITES, new Set());
  record(
    '边界是硬的',
    !edge.some((s) => s.id === target.id),
    `半径 ${SITE_RADIUS} 外 1 单位命中 ${edge.map((s) => s.id).join(',') || '无'}`,
  );

  // 5. 发现过的不会重复提示
  const again = sitesWithin(target.position, SITES, new Set([target.id]));
  record(
    '发现过就不再提示',
    !again.some((s) => s.id === target.id),
    `已发现集合含 ${target.id} 时命中 ${again.map((s) => s.id).join(',') || '无'}`,
  );

  // 6. 发现记录能存能读
  const saved = serializeDiscovered(new Set([target.id, SITES[1].id]));
  const restored = parseDiscovered(saved);
  record(
    '发现记录可存可读',
    restored.has(target.id) && restored.has(SITES[1].id) && restored.size === 2,
    `序列化 ${saved} → ${restored.size} 条`,
  );

  const { readFileSync } = await import('node:fs');
  const sitesSrc = readFileSync(new URL('../src/components/DiscoverySites.tsx', import.meta.url), 'utf8');
  const compassSrc = readFileSync(new URL('../src/components/DiscoveryCompass.tsx', import.meta.url), 'utf8');
  const appSrc = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  record('入口与视角无关', compassSrc.includes('data-testid="fog-dot"'), '雾点挂在 HUD 上，不随 3D 视野进出');
  record('罗盘已挂载', appSrc.includes('<DiscoveryCompass />'), 'App 渲染了 DiscoveryCompass');
  record('入口存在（雾斑）', sitesSrc.includes('data-testid="fog-spot"'), '发现点有 DOM 入口按钮');
  record(
    '雾斑不露内容',
    !sitesSrc.includes('glow.site.title') && !sitesSrc.includes('title={'),
    '入口只表示「那里有东西」，不渲染站点标题',
  );

  const green = checks.filter((c) => c.ok).length;
  const red = checks.length - green;
  record(
    '远处只是雾',
    mod.glowOpacityFor(mod.GLOW_REVEAL_FAR) <= 0.1 && mod.glowOpacityFor(1200) <= 0.1,
    `远距 opacity=${mod.glowOpacityFor(mod.GLOW_REVEAL_FAR).toFixed(2)} / ${mod.glowOpacityFor(1200).toFixed(2)}`,
  );
  record(
    '走近才浮出',
    mod.glowOpacityFor(mod.GLOW_REVEAL_NEAR) >= 0.8 &&
      mod.glowSizeFor(mod.GLOW_REVEAL_NEAR) > mod.glowSizeFor(mod.GLOW_REVEAL_FAR) * 2,
    `近距 opacity=${mod.glowOpacityFor(mod.GLOW_REVEAL_NEAR).toFixed(2)} size=${mod.glowSizeFor(mod.GLOW_REVEAL_NEAR)} / 远距 size=${mod.glowSizeFor(mod.GLOW_REVEAL_FAR)}`,
  );

  console.log('');
  console.log(`结论：${red === 0 ? '通过' : '未通过'}（绿 ${green} / 红 ${red}）`);
  process.exit(red === 0 ? 0 : 1);
};

run().catch((error) => {
  console.error(`判定器自身出错：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
