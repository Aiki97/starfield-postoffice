/**
 * 星穹邮局 · 首屏"别人的星"点缀
 *
 * 从公开星穹中挑出几颗他人的星星，在 3D 星海中用柔光晕标出来：
 * 让第一次进入的人看到"这片宇宙不是空的"——有人在这里留下过心情。
 * 点击这些星星即可看到匿名信件与回声（StarPanel 已支持 publicStar）。
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useStarStore } from '../store/starStore';
import { latestPerStar } from '../utils/starGlow';

const EMOTION_COLOR: Record<string, string> = {
  longing: '#ff9d6f',
  regret: '#ff7b6f',
  relief: '#ffe9c9',
  anxiety: '#9fc8ff',
  loneliness: '#b0a8ff',
  hope: '#a5f0d0',
};

/** 在 canvas 上画一张柔和的径向光晕纹理（一次生成，多星复用） */
const makeGlowTexture = (): THREE.Texture => {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
};

/** 点缀数量（少而克制，不抢主行动） */
const GLOW_COUNT = 3;

export const PublicStarGlows = () => {
  const stars = useStarStore((s) => s.stars);
  const publicStars = useStarStore((s) => s.publicStars);
  const glowTexture = useMemo(makeGlowTexture, []);
  useEffect(() => () => { glowTexture.dispose(); }, [glowTexture]);
  const refs = useRef<(THREE.Sprite | null)[]>([]);
  const phase = useRef(0);

  // 挑几颗能找到位置的他人的星（按最新排序）
  const items = useMemo(() => {
    const positioned = latestPerStar(publicStars)
      .map((p) => ({ p, star: stars.find((s) => s.id === p.starId) }))
      .filter((x): x is { p: (typeof publicStars)[number]; star: NonNullable<typeof x.star> } => !!x.star)
      .sort((a, b) => b.p.createdAt - a.p.createdAt)
      .slice(0, GLOW_COUNT);
    // 保持 refs 数组长度一致
    refs.current = positioned.map(() => null);
    return positioned;
  }, [publicStars, stars]);

  useFrame((_, delta) => {
    phase.current += delta;
    refs.current.forEach((sp, i) => {
      if (!sp) return;
      const pulse = 1 + Math.sin(phase.current * 1.6 + i * 1.7) * 0.18;
      sp.scale.setScalar(pulse * 46);
    });
  });

  return (
    <>
      {items.map(({ p, star }, i) => {
        const color = EMOTION_COLOR[p.emotion.type] || '#ffffff';
        return (
          <sprite
            key={String(p.id)}
            ref={(el) => { refs.current[i] = el; }}
            position={[star.position[0], star.position[1], star.position[2]]}
            scale={[46, 46, 1]}
          >
            <spriteMaterial
              map={glowTexture}
              color={color}
              transparent
              opacity={0.85}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </sprite>
        );
      })}
    </>
  );
};