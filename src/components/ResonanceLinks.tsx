/**
 * 星穹邮局 · 共鸣星链渲染
 *
 * 服务端只下发「匿名星锚 + 最小生成树边 + 聚合颜色」，这里把它们画成
 * 极淡的连线：同频的人在同一片星空下，但看不到彼此是谁。
 * - 60 秒轮询一次；失败静默保留上一帧，不打断观星
 * - 旧簇淡出由服务端 opacity 控制，客户端只负责呼吸感
 */
import { useEffect, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  LineBasicMaterial,
} from 'three';
import { getResonanceLinks } from '../utils/api';
import { useStarStore } from '../store/starStore';
import { projectWorldPointToSky } from '../utils/skyProjection';
import {
  buildResonanceEdgeGeometry,
  type ResonanceLink,
} from '../utils/resonanceLinks';

const POLL_MS = 60 * 1000;

export const ResonanceLinks = ({ visible = true }: { visible?: boolean }) => {
  const [links, setLinks] = useState<ResonanceLink[]>([]);
  const viewMode = useStarStore((s) => s.viewMode);

  useEffect(() => {
    let alive = true;
    const load = () => {
      getResonanceLinks()
        .then((r) => {
          if (alive) setLinks(r.links);
        })
        .catch(() => { /* 星空不因一次聚合失败而中断 */ });
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const displayLinks = useMemo(() => {
    if (viewMode !== 'sky') return links;
    return links.map((link) => ({
      ...link,
      members: link.members.map((m) => ({
        ...m,
        position: projectWorldPointToSky(m.position),
      })),
    }));
  }, [links, viewMode]);

  const mesh = useMemo(() => {
    const { positions, colors } = buildResonanceEdgeGeometry(displayLinks);
    if (positions.length === 0) return null;

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    const material = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    return { geometry, material };
  }, [displayLinks]);

  useEffect(
    () => () => {
      mesh?.geometry.dispose();
      mesh?.material.dispose();
    },
    [mesh],
  );

  useFrame(({ clock }) => {
    if (mesh) mesh.material.opacity = 0.22 + Math.sin(clock.elapsedTime * 0.7) * 0.06;
  });

  if (!visible || !mesh) return null;
  return <lineSegments geometry={mesh.geometry} material={mesh.material} />;
};
