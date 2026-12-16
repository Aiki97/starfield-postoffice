import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import type { Vec3 } from '../utils/discovery';
import {
  SITES,
  SITE_RADIUS,
  loadDiscovered,
  saveDiscovered,
  sitesWithin,
  glowOpacityFor,
  glowSizeFor,
} from '../utils/discovery';
import { useStarStore } from '../store/starStore';

/** 飞行落点与站点的距离，须小于判定半径，人到了才算发现 */
const APPROACH_DISTANCE = 100;

let glowTexture: THREE.Texture | null = null;

/** 一次性生成的柔光贴图 */
const getGlowTexture = (): THREE.Texture => {
  if (glowTexture) return glowTexture;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(226,246,255,1)');
    grad.addColorStop(0.35, 'rgba(160,220,255,0.5)');
    grad.addColorStop(1, 'rgba(120,180,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  glowTexture = new THREE.CanvasTexture(canvas);
  return glowTexture;
};

/**
 * 星空里的六个可发现点。
 *
 * 远景是一层几乎看不出的雾（不透明度 6%），相机进到 700 以内才开始浮出，
 * 300 以内完全亮起。点它会让相机连续位移过去（航点飞行），落地距站点 100，
 * 落在 SITE_RADIUS 内，因此「点过去」与「走过去」共用同一套发现规则。
 *
 * @returns 站点微光（发现后从天空消失）
 */
export const DiscoverySites = () => {
  const setFlightTarget = useStarStore((s) => s.setFlightTarget);
  const setCameraTarget = useStarStore((s) => s.setCameraTarget);
  const groupRef = useRef<THREE.Group>(null);
  const [found, setFound] = useState<Set<string>>(() => loadDiscovered());
  const lastCheck = useRef(0);
  const camera = useThree((s) => s.camera);
  const texture = useMemo(getGlowTexture, []);

  const remaining = useMemo(() => SITES.filter((s) => !found.has(s.id)), [found]);


  const glows = useMemo(
    () =>
      remaining.map((site) => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(new Float32Array(site.position), 3),
        );
        const material = new THREE.PointsMaterial({
          size: 40,
          sizeAttenuation: true,
          map: texture,
          transparent: true,
          depthWrite: false,
          opacity: 0.06,
          color: 0xbfe8ff,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        });
        return { site, points: new THREE.Points(geometry, material) };
      }),
    [remaining, texture],
  );

  const flyTo = (siteId: string) => {
    const site = SITES.find((s) => s.id === siteId);
    const group = groupRef.current;
    if (!site || !group) return;
    const local = site.position;
    const len = Math.hypot(local[0], local[1], local[2]) || 1;
    const k = Math.max(0.2, (len - APPROACH_DISTANCE) / len);
    const approach = group.localToWorld(new THREE.Vector3(local[0] * k, local[1] * k, local[2] * k));
    setCameraTarget([local[0] / len, local[1] / len, local[2] / len]);
    setFlightTarget([approach.x, approach.y, approach.z]);
  };

  useEffect(() => {
    const onFly = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (id) flyTo(id);
    };
    window.addEventListener('th:fly-to', onFly);
    return () => window.removeEventListener('th:fly-to', onFly);
    // flyTo 只用到 ref 与 store setter，首帧闭包即可
  }, []);

  useFrame((_, delta) => {
    const group = groupRef.current;
    if (!group) return;


    // 浮现：远处几乎不可见，走近才亮起来
    for (const glow of glows) {
      const world = group.localToWorld(new THREE.Vector3(...glow.site.position));
      const distance = camera.position.distanceTo(world);
      const material = glow.points.material as THREE.PointsMaterial;
      material.opacity = glowOpacityFor(distance);
      material.size = glowSizeFor(distance);
    }

    lastCheck.current += delta;
    if (lastCheck.current < 0.4) return;
    lastCheck.current = 0;
    const local = group.worldToLocal(camera.position.clone());
    const hits = sitesWithin([local.x, local.y, local.z] as Vec3, SITES, found, SITE_RADIUS);
    if (hits.length === 0) return;
    const next = new Set([...found, ...hits.map((s) => s.id)]);
    saveDiscovered(next);
    setFound(next);
    for (const site of hits) {
      console.info(`[discovery] ${site.id} ${site.title} ${site.text}`);
    }
  });

  return (
    <group ref={groupRef}>
      {glows.map((glow) => (
        <group key={glow.site.id}>
          <primitive
            object={glow.points}
            onClick={(event: ThreeEvent<MouseEvent>) => {
              event.stopPropagation();
              flyTo(glow.site.id);
            }}
          />
          {/*
            入口：星图上的一团雾。
            WebGL 那层在远处只有 6% 不透明度，肉眼与射线都靠不住，所以入口用 DOM 元素做——
            它一定渲染得出来、一定接得到点击，且只暴露「那里有东西」，不暴露是什么。
          */}
          <Html position={glow.site.position} center zIndexRange={[20, 0]}>
            <button
              type="button"
              data-testid="fog-spot"
              className="fog-spot"
              aria-label="附近似乎有东西"
              onClick={() => flyTo(glow.site.id)}
            />
          </Html>
        </group>
      ))}
    </group>
  );
};
