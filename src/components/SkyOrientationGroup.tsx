/**
 * 时刻天球容器
 *
 * 把恒星、星座、辉光、星链整体绕太阳球心旋转到指定时刻的地平坐标。
 * 用两层 group 实现「绕太阳而不是绕世界原点」旋转：
 *   外层：平移到太阳 + 旋转；内层：抵消平移。
 * epoch 为 null 时两层正好抵消，保持默认赤道天球不变。
 */
import { useMemo, type ReactNode } from 'react';
import * as THREE from 'three';
import { useStarStore } from '../store/starStore';
import { SUN_POSITION } from '../utils/skyProjection';
import { basisToQuaternion, skyOrientationBasis } from '../utils/skyOrientation';

const NEG_SUN: [number, number, number] = [
  -SUN_POSITION[0],
  -SUN_POSITION[1],
  -SUN_POSITION[2],
];

export const SkyOrientationGroup = ({ children }: { children: ReactNode }) => {
  const epoch = useStarStore((s) => s.skyEpoch);
  const quaternion = useMemo(
    () => (epoch ? basisToQuaternion(skyOrientationBasis(epoch)) : new THREE.Quaternion()),
    [epoch],
  );

  return (
    <group position={SUN_POSITION} quaternion={quaternion}>
      <group position={NEG_SUN}>{children}</group>
    </group>
  );
};
