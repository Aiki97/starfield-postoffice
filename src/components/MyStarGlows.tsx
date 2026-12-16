/**
 * 星穹邮局 · 我的星 · 常驻情绪辉光
 *
 * 认领过的星星，带着它的情绪色在星海里安静发光：
 * 信写完的那一刻，情绪也留在了那颗星上，继续陪着你看夜空。
 * 点击辉光 = 打开这颗星（看到自己写下的话与回声）。
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useStarStore, type StarLetter } from '../store/starStore';
import type { StarData } from '../utils/parseHYG';
import { latestPerStar } from '../utils/starGlow';
import { projectToSky } from '../utils/skyProjection';

/** 情绪 → 辉光色（温柔而亮眼，让"我的星"在星海里被一眼认出） */
const EMOTION_GLOW: Record<string, string> = {
  longing: '#ffb98a',
  regret: '#a8bce0',
  anxiety: '#ff9c8a',
  loneliness: '#a8ccff',
  hope: '#ffdf9c',
  relief: '#b0f0cc',
};

const GLOW_SIZE = 58;
/** 屏幕上的辉光直径（像素）：飞近后保持克制，不遮住恒星本身 */
const GLOW_PX = 38;

/** 柔和的径向光晕纹理（一次生成，多星复用） */
const makeGlowTexture = (): THREE.Texture => {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
};

export const MyStarGlows = () => {
  const stars = useStarStore((s) => s.stars);
  const letters = useStarStore((s) => s.letters);
  const viewMode = useStarStore((s) => s.viewMode);
  const setSelectedStar = useStarStore((s) => s.setSelectedStar);
  const setCameraTarget = useStarStore((s) => s.setCameraTarget);
  const glowTexture = useMemo(makeGlowTexture, []);
  useEffect(() => () => { glowTexture.dispose(); }, [glowTexture]);
  const refs = useRef<(THREE.Sprite | null)[]>([]);
  const phase = useRef(0);

  // 每颗认领的星 → 找到它在星表里的位置（无法定位的跳过）
  const items = useMemo(() => {
    const list = latestPerStar(letters)
      .map((l) => ({ l, star: stars.find((s) => s.id === l.starId) }))
      .filter((x): x is { l: StarLetter; star: StarData } => !!x.star);
    refs.current = list.map(() => null);
    return list;
  }, [letters, stars]);

  // 柔和呼吸：各自错相位，安静不抢眼（世界尺寸随距离补偿，屏幕上恒定约 GLOW_PX 像素）
  useFrame((state, delta) => {
    phase.current += delta;
    const cam = state.camera as THREE.PerspectiveCamera;
    const pxPerWorld = state.size.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    refs.current.forEach((sp, i) => {
      if (!sp) return;
      const pulse = 1 + Math.sin(phase.current * 1.4 + i * 1.9) * 0.2;
      const dist = cam.position.distanceTo(sp.position);
      sp.scale.setScalar((GLOW_PX / pxPerWorld) * dist * pulse);
    });
  });

  return (
    <>
      {items.map(({ l, star }, i) => {
        const color = EMOTION_GLOW[l.emotion.type] || '#ffffff';
        const position = viewMode === 'sky'
          ? projectToSky(star.ra * 15, star.dec)
          : star.position;
        return (
          <sprite
            key={`${l.starId}-${l.emotionId ?? l.createdAt}`}
            ref={(el) => { refs.current[i] = el; }}
            position={position}
            scale={[GLOW_SIZE, GLOW_SIZE, 1]}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedStar(star);
              if (viewMode === 'sky') setCameraTarget(position);
            }}
          >
            <spriteMaterial
              map={glowTexture}
              color={color}
              transparent
              opacity={0.9}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </sprite>
        );
      })}
    </>
  );
};