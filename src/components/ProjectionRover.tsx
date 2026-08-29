/**
 * 星穹邮局 · 投影模式 · 自动巡航 + 手机遥控相机
 *
 * 双模式：
 * 1. 自动巡航：无人操作时绕银河缓慢环游（方位角递增 + 俯仰摆动 + 距离呼吸）
 * 2. 手机遥控：收到 WebSocket 指令（rotate/zoom/focus）后暂停巡航，
 *    由用户手势驱动相机；收到 resume 后恢复巡航。
 *
 * 所有运动用 lerp 平滑，杜绝跳变。
 */

import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useStarStore } from '../store/starStore';
import { drainCommands } from '../projectionControl';
import * as THREE from 'three';

interface Props {
  /** true 时暂停巡航（投影页点击暂停触发） */
  paused: boolean;
  /** 巡航速度倍率，默认 1 */
  speed?: number;
  /** 沉浸模式：贴近银河、俯角更低，营造"触手可及"的环绕感（用于天花板投影） */
  immersion?: boolean;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
// 聚焦时相机与星星的距离
const FOCUS_DIST = 180;

export const ProjectionRover = ({ paused, speed = 1, immersion = false }: Props) => {
  const { camera } = useThree();
  const raycaster = useRef(new THREE.Raycaster()).current;

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  // 相机状态（球坐标）
  const azimuth = useRef(0);
  const elevation = useRef(immersion ? 0.18 : 0.35);
  const distance = useRef(immersion ? 650 : 2200);
  const cruiseTime = useRef(-1);
  const manualActive = useRef(false);
  const focusTarget = useRef<THREE.Vector3 | null>(null);

  const speedRef = useRef(speed);
  speedRef.current = speed;

  // 射线拾取：根据屏幕归一化坐标 (0~1) 找最近的星星
  const pickStar = (nx: number, ny: number): THREE.Vector3 | null => {
    const stars = useStarStore.getState().stars;
    if (stars.length === 0) return null;
    const ndc = new THREE.Vector2(nx * 2 - 1, -(ny * 2 - 1));
    raycaster.setFromCamera(ndc, camera);
    let best: THREE.Vector3 | null = null;
    let bestDist = Infinity;
    const tmp = new THREE.Vector3();
    for (const s of stars) {
      tmp.set(s.position[0], s.position[1], s.position[2]);
      const d = raycaster.ray.distanceToPoint(tmp);
      if (d < 9 && d < bestDist) {
        bestDist = d;
        best = tmp.clone();
      }
    }
    return best;
  };

  useFrame((state, delta) => {
    // ─── 消费手机指令 ───
    const cmds = drainCommands();
    for (const cmd of cmds) {
      switch (cmd.type) {
        case 'rotate':
          azimuth.current += cmd.dx * delta * 0.6;
          elevation.current = clamp(elevation.current + cmd.dy * delta * 0.4, 0.05, 0.9);
          manualActive.current = true;
          focusTarget.current = null;
          break;
        case 'zoom':
          distance.current = clamp(
            distance.current * Math.exp(-cmd.delta * 0.5),
            immersion ? 150 : 300,
            4200,
          );
          manualActive.current = true;
          break;
        case 'focus': {
          manualActive.current = true;
          const hit = pickStar(cmd.x, cmd.y);
          if (hit) focusTarget.current = hit;
          break;
        }
        case 'pause':
          pausedRef.current = true;
          break;
        case 'resume':
          pausedRef.current = false;
          manualActive.current = false;
          focusTarget.current = null;
          cruiseTime.current = state.clock.elapsedTime;
          break;
      }
    }

    const cruising = !pausedRef.current && !manualActive.current;

    // ─── 自动巡航 ───
    if (cruising) {
      if (cruiseTime.current < 0) cruiseTime.current = state.clock.elapsedTime;
      cruiseTime.current += delta * speedRef.current;
      const t = cruiseTime.current;
      // 沉浸模式：贴进银河、俯角更低 → 星星在四周环绕、大到"触手可及"
      const baseR = immersion
        ? 650 + Math.sin(t * 0.05) * 160
        : 2200 + Math.sin(t * 0.05) * 400;
      const baseA = t * 0.07;
      const baseE = immersion
        ? 0.18 + Math.sin(t * 0.04) * 0.12
        : 0.35 + Math.sin(t * 0.04) * 0.25;
      distance.current += (baseR - distance.current) * (1 - Math.exp(-delta * 1.2));
      azimuth.current = baseA;
      elevation.current = baseE;
    } else {
      // 暂停/手动：distance 保持，仅聚焦时由 pickup 控制
    }

    // ─── 计算相机位置 ───
    const targetPos = new THREE.Vector3(
      distance.current * Math.cos(elevation.current) * Math.sin(azimuth.current),
      distance.current * Math.sin(elevation.current),
      distance.current * Math.cos(elevation.current) * Math.cos(azimuth.current),
    );

    // 聚焦模式：锁定朝向星星
    if (focusTarget.current) {
      const tp = focusTarget.current;
      const dir = camera.position.clone().sub(tp).normalize();
      const desired = tp.clone().add(dir.multiplyScalar(FOCUS_DIST));
      camera.position.lerp(desired, 1 - Math.exp(-delta * 1.5));
      camera.lookAt(tp);
      return;
    }

    const smooth = 1 - Math.exp(-delta * 1.2);
    camera.position.lerp(targetPos, smooth);
    camera.lookAt(0, 0, 0);
  });

  return null;
};