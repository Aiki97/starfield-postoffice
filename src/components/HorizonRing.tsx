/**
 * 地平线光环
 *
 * 只在「时刻天球」里出现：一圈很淡的蓝线，把真实的当地地平线标出来。
 * 它固定在世界坐标的水平面（y = 太阳高度），不参与天球旋转。
 */
import * as THREE from 'three';
import { useStarStore } from '../store/starStore';
import { SKY_RADIUS, SUN_POSITION } from '../utils/skyProjection';

export const HorizonRing = () => {
  const epoch = useStarStore((s) => s.skyEpoch);
  if (!epoch) return null;

  return (
    <group position={SUN_POSITION}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[SKY_RADIUS * 0.972, SKY_RADIUS * 0.998, 160]} />
        <meshBasicMaterial
          color="#6889b8"
          transparent
          opacity={0.16}
          side={THREE.DoubleSide}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[SKY_RADIUS * 0.90, SKY_RADIUS * 0.972, 160]} />
        <meshBasicMaterial
          color="#2c4468"
          transparent
          opacity={0.05}
          side={THREE.DoubleSide}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
    </group>
  );
};
