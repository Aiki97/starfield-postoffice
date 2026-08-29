/**
 * 星穹邮局 · 星座连线渲染组件
 *
 * 88 个真实星座的连线（天球投影，与 HYG 恒星同一坐标空间）：
 * - 全量显示：半透明青色细线
 * - 聚焦显示：点击某星座时（由外部传入 highlightedId）高亮为金色
 * 数据：src/data/constellations.ts（自动生成，来源 d3-celestial MIT）
 */
import { useMemo, useRef, useCallback, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  BufferGeometry,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
} from 'three';
import { CONSTELLATIONS } from '../data/constellations';

interface ConstellationLinesProps {
  /** 高亮的星座缩写（如 'Ori'），null 表示不高亮 */
  highlightedId?: string | null;
  /** 是否可见 */
  visible?: boolean;
  /** 点击星座连线时的回调 */
  onSelect?: (id: string) => void;
}

export const ConstellationLines = ({
  highlightedId = null,
  visible = true,
  onSelect,
}: ConstellationLinesProps) => {
  const groupRef = useRef<LineSegments | null>(null);
  const matRef = useRef<LineBasicMaterial | null>(null);

  // 全量连线（一次构建）
  const { geometry, material, hitmap } = useMemo(() => {
    const points: number[] = [];
    const colors: number[] = [];
    const hitmap: { id: string; from: number; to: number }[] = [];

    for (const cons of CONSTELLATIONS) {
      const from = points.length / 3;
      for (const seg of cons.lines) {
        for (let i = 0; i < seg.length - 1; i++) {
          const a = seg[i];
          const b = seg[i + 1];
          points.push(a[0], a[1], a[2], b[0], b[1], b[2]);
          colors.push(0.45, 0.65, 0.95, 0.45, 0.65, 0.95);
        }
      }
      hitmap.push({ id: cons.id, from, to: points.length / 3 });
    }

    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(points, 3));
    geo.setAttribute('color', new Float32BufferAttribute(colors, 3));

    const mat = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });

    return { geometry: geo, material: mat, hitmap };
  }, []);

  // 高亮效果：把目标星座线段染成金色并提高透明度
  useEffect(() => {
    if (!geometry || !hitmap) return;
    const colors = geometry.getAttribute('color') as Float32BufferAttribute;
    const arr = colors.array as Float32Array;

    for (let i = 0; i < arr.length; i += 3) {
      arr[i] = 0.45; arr[i + 1] = 0.65; arr[i + 2] = 0.95;
    }

    if (highlightedId) {
      const hit = hitmap.find((h) => h.id === highlightedId);
      if (hit) {
        for (let i = hit.from * 3; i < hit.to * 3; i += 3) {
          arr[i] = 1.0; arr[i + 1] = 0.85; arr[i + 2] = 0.4;
        }
      }
    }
    colors.needsUpdate = true;

    if (matRef.current) {
      matRef.current.opacity = highlightedId ? 0.85 : 0.35;
    }
  }, [highlightedId, geometry, hitmap]);

  const handleClick = useCallback(
    (event: { point?: { x: number; y: number; z: number } }) => {
      if (!onSelect || !event.point || !geometry) return;
      const p = event.point;
      const pos = geometry.getAttribute('position').array as Float32Array;
      let bestId: string | null = null;
      let bestDist = Infinity;
      for (const hit of hitmap) {
        if (hit.to - hit.from < 2) continue;
        const i = hit.from * 3;
        const mx = (pos[i] + pos[i + 3]) / 2;
        const my = (pos[i + 1] + pos[i + 4]) / 2;
        const mz = (pos[i + 2] + pos[i + 5]) / 2;
        const d = (mx - p.x) ** 2 + (my - p.y) ** 2 + (mz - p.z) ** 2;
        if (d < bestDist) {
          bestDist = d;
          bestId = hit.id;
        }
      }
      if (bestId && bestDist < 90000) onSelect(bestId);
    },
    [geometry, hitmap, onSelect],
  );

  useFrame(() => { /* 静态连线，无需更新 */ });

  if (!visible) return null;

  return (
    <lineSegments
      ref={(m) => {
        groupRef.current = m;
        if (m) matRef.current = m.material as LineBasicMaterial;
      }}
      geometry={geometry}
      material={material}
      onClick={handleClick}
    />
  );
};