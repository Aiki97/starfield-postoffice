/**
 * 星穹邮局 · 流星特效
 *
 * 当有人新写下一封信、认领了一颗星时，星海里划过的流星。
 * 来源：本机提交（LetterModal 就地触发）+ 实时频道（他人的信）。
 * 一颗流星从远处缓缓划过，约 1.4s 淡出。
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useStarStore } from '../store/starStore';

const EMOTION_COLOR: Record<string, string> = {
  longing: '#ffd79a',
  regret: '#ffb0a0',
  relief: '#ffffff',
  anxiety: '#9fc8ff',
  loneliness: '#c8b8ff',
  hope: '#a5f0d0',
};

/** 与 PublicStarGlows 相同画法的柔光晕纹理 */
const makeGlowTexture = (): THREE.Texture => {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
};

/** 流星生命周期（ms） */
const LIFE = 1400;

/** 基于 starId 的确定性伪随机，保证同一颗星划过的轨迹一致 */
const hash = (n: number): number => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

/** 计算一颗流星的起点 → 终点（世界坐标，远处的斜上方划向下方） */
const trajectory = (starId: number): { from: THREE.Vector3; to: THREE.Vector3 } => {
  const r1 = hash(starId);
  const r2 = hash(starId + 7);
  const r3 = hash(starId + 13);
  const from = new THREE.Vector3(
    -1400 + r1 * 2800,
    500 + r2 * 900,
    -2600 + r3 * 1600,
  );
  const to = from.clone().add(new THREE.Vector3(140 + r3 * 220, -520 - r2 * 200, 260 + r1 * 300));
  return { from, to };
};

export const ShootingStarFX = () => {
  const shootingStars = useStarStore((s) => s.shootingStars);
  const glow = useMemo(makeGlowTexture, []);
  useEffect(() => () => { glow.dispose(); }, [glow]);
  const refs = useRef<(THREE.Sprite | null)[]>([]);

  // 每帧清理过期的流星（只删过期项；旧实现把条件写反，清理的是未过期的流星）
  useFrame(() => {
    const now = Date.now();
    const store = useStarStore.getState();
    for (const st of store.shootingStars) {
      if (now - st.ts > LIFE) store.removeShootingStar(st.id);
    }
  });

  return (
    <>
      {shootingStars.map((st, i) => {
        const { from, to } = trajectory(st.starId);
        const t = Math.min((Date.now() - st.ts) / LIFE, 1);
        const pos = from.lerpVectors(from, to, t);
        const scale = 16 * (1 - t) + 0.5;
        const color = EMOTION_COLOR[st.emotion] || '#ffffff';
        return (
          <sprite
            key={st.id}
            ref={(el) => { refs.current[i] = el; }}
            position={[pos.x, pos.y, pos.z]}
            scale={[scale, scale, 1]}
          >
            <spriteMaterial
              map={glow}
              color={color}
              transparent
              opacity={0.95 * (1 - t)}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </sprite>
        );
      })}
    </>
  );
};