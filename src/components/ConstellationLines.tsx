/**
 * 星穹邮局 · 星座连线渲染组件
 *
 * 88 个真实星座的连线全部投影到与恒星相同的天球层（半径 SKY_RADIUS）：
 * - 全量显示：半透明青色细线
 * - 聚焦显示：点击某星座时（由外部传入 highlightedId）高亮为金色，其余连线压暗
 * 数据：src/data/constellations.ts（自动生成，来源 d3-celestial MIT）
 */
import { useMemo, useRef, useCallback, useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import {
  BufferGeometry,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
} from 'three';
import { CONSTELLATIONS } from '../data/constellations';
import { constellationPointToSky, SKY_RADIUS } from '../utils/skyProjection';

interface ConstellationLinesProps {
  /** 高亮的星座缩写（如 'Ori'），null 表示不高亮 */
  highlightedId?: string | null;
  /** 是否可见 */
  visible?: boolean;
  /** 点击星座连线时的回调 */
  onSelect?: (id: string) => void;
}

/** 点击容差（世界单位）；天球半径 300 时约 0.6° */
const CLICK_THRESHOLD = 3;

export const ConstellationLines = ({
  highlightedId = null,
  visible = true,
  onSelect,
}: ConstellationLinesProps) => {
  const groupRef = useRef<LineSegments | null>(null);
  const matRef = useRef<LineBasicMaterial | null>(null);
  const { raycaster } = useThree();

  // 全量连线（一次构建）：顶点直接投到天球，与恒星同一层
  const { geometry, material, hitmap, vertexOwner } = useMemo(() => {
    const points: number[] = [];
    const colors: number[] = [];
    const hitmap: { id: string; from: number; to: number }[] = [];
    const vertexOwner: string[] = [];

    for (const cons of CONSTELLATIONS) {
      const from = points.length / 3;
      for (const seg of cons.lines) {
        for (let i = 0; i < seg.length - 1; i++) {
          const a = constellationPointToSky(seg[i]);
          const b = constellationPointToSky(seg[i + 1]);
          points.push(a[0], a[1], a[2], b[0], b[1], b[2]);
          colors.push(0.42, 0.6, 0.88, 0.42, 0.6, 0.88);
          vertexOwner.push(cons.id, cons.id);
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
      opacity: 0.3,
      depthWrite: false,
    });

    return { geometry: geo, material: mat, hitmap, vertexOwner };
  }, []);

  // 天球上连线很细：放大射线检测容差，否则几乎点不中
  useEffect(() => {
    if (!visible) return;
    const lineParams = raycaster.params.Line;
    const prev = lineParams.threshold;
    lineParams.threshold = CLICK_THRESHOLD;
    return () => {
      lineParams.threshold = prev;
    };
  }, [visible, raycaster]);

  // 高亮效果：目标星座染成金色，其余连线压暗；没有聚焦时恢复统一青色
  useEffect(() => {
    if (!geometry) return;
    const colors = geometry.getAttribute('color') as Float32BufferAttribute;
    const arr = colors.array as Float32Array;

    for (let i = 0; i < arr.length; i += 3) {
      if (highlightedId) {
        arr[i] = 0.24; arr[i + 1] = 0.34; arr[i + 2] = 0.52;
      } else {
        arr[i] = 0.42; arr[i + 1] = 0.6; arr[i + 2] = 0.88;
      }
    }

    const hit = highlightedId ? hitmap.find((h) => h.id === highlightedId) : null;
    if (hit) {
      for (let i = hit.from * 3; i < hit.to * 3; i += 3) {
        arr[i] = 1.0; arr[i + 1] = 0.85; arr[i + 2] = 0.4;
      }
    }
    colors.needsUpdate = true;

    // 只画当前探索到的星座：其余 87 个星座不铺在天空里
    const vertexCount = geometry.getAttribute('position').count;
    if (hit) geometry.setDrawRange(hit.from, hit.to - hit.from);
    else geometry.setDrawRange(0, vertexCount);

    if (matRef.current) {
      matRef.current.opacity = highlightedId ? 0.72 : 0.3;
    }
  }, [highlightedId, geometry, hitmap]);

  const handleClick = useCallback(
    (event: ThreeEvent<MouseEvent>) => {
      if (!onSelect || !geometry || event.delta > 6) return;

      // 优先用 LineSegments 命中的顶点下标，直接映射到星座
      const idx = event.index;
      let bestId: string | null =
        typeof idx === 'number' && idx >= 0 ? vertexOwner[idx] ?? null : null;

      // 兜底：按点击点找最近的线段端点（避免不同 three 版本 index 语义差异）
      if (!bestId && event.point) {
        // 时刻天球会把整层星空旋转；先用物体逆矩阵把点击点变回局部坐标
        const p = event.object.worldToLocal(event.point.clone());
        const pos = geometry.getAttribute('position').array as Float32Array;
        let bestDist = CLICK_THRESHOLD * CLICK_THRESHOLD;
        for (const hit of hitmap) {
          for (let v = hit.from; v < hit.to; v++) {
            const i = v * 3;
            const dx = pos[i] - p.x;
            const dy = pos[i + 1] - p.y;
            const dz = pos[i + 2] - p.z;
            const d = dx * dx + dy * dy + dz * dz;
            if (d < bestDist) {
              bestDist = d;
              bestId = hit.id;
            }
          }
        }
      }

      if (bestId) {
        event.stopPropagation();
        onSelect(bestId);
      }
    },
    [geometry, hitmap, vertexOwner, onSelect],
  );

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
      renderOrder={2}
      // 天球半径只用于观感，不参与近距离遮挡
      frustumCulled={false}
    />
  );
};

/** 天球半径导出，方便其他组件对齐同一层 */
export { SKY_RADIUS };
