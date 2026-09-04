import { useMemo, useCallback, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { useStarStore } from '../store/starStore';
import type { StarData } from '../utils/parseHYG';
import {
  BufferGeometry,
  Float32BufferAttribute,
  ShaderMaterial,
  AdditiveBlending,
  Group,
  CanvasTexture,
  Points as ThreePoints,
  Vector2,
  Frustum,
  Matrix4,
} from 'three';

// ============================================================
// 自定义 Shader：每颗星独立大小 + 亮度 + 呼吸脉动 + 距离衰减
// ============================================================

const starVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;

  varying float vBrightness;
  varying vec3 vColor;

  void main() {
    vColor = color;
    // 呼吸脉动：每颗星独立相位，产生自然闪烁效果
    float pulse = 1.0 + 0.15 * sin(uTime * (0.4 + aPhase * 0.3) + aPhase * 6.2832);
    vBrightness = aBrightness * pulse;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    // 屏幕空间大小：近距离大，远距离小
    gl_PointSize = aSize * uPixelRatio * (300.0 / -mvPosition.z) * pulse;
    gl_PointSize = max(gl_PointSize, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const starFragmentShader = /* glsl */ `
  uniform sampler2D uTexture;
  uniform float uBoost;

  varying float vBrightness;
  varying vec3 vColor;

  void main() {
    vec4 texColor = texture(uTexture, gl_PointCoord);
    if (texColor.a < 0.05) discard;

    // uBoost：投影高亮模式下的整体提亮（同时放大光晕与颜色亮度）
    float alpha = min(1.0, texColor.a * vBrightness * uBoost);
    vec3 finalColor = vColor * vBrightness * 1.2 * uBoost;
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

// ============================================================
// 选中星星的光晕 Shader
// ============================================================

const glowVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;

  varying vec3 vColor;

  void main() {
    vColor = color;
    float pulse = 1.0 + 0.2 * sin(uTime * 1.5);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = 40.0 * uPixelRatio * pulse * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const glowFragmentShader = /* glsl */ `
  uniform sampler2D uTexture;
  uniform float uTime;

  varying vec3 vColor;

  void main() {
    vec4 texColor = texture(uTexture, gl_PointCoord);
    if (texColor.a < 0.02) discard;
    float pulse = 0.6 + 0.2 * sin(uTime * 2.0) * 0.0;
    gl_FragColor = vec4(vColor * 1.5, texColor.a * pulse + 0.3);
  }
`;

// ============================================================
// 圆形纹理（64x64 优化，减少 GPU 采样开销）
// ============================================================

const createCircleTexture = (): CanvasTexture => {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.15, 'rgba(255,255,255,0.95)');
  gradient.addColorStop(0.3, 'rgba(255,255,255,0.7)');
  gradient.addColorStop(0.55, 'rgba(255,255,255,0.2)');
  gradient.addColorStop(0.8, 'rgba(255,255,255,0.05)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
};

// ============================================================
// 星空主组件（性能优化版）
// ============================================================

export const Starfield = ({ boost = 1 }: { boost?: number }) => {
  const stars = useStarStore((state) => state.stars);
  const selectedStar = useStarStore((state) => state.selectedStar);
  const setSelectedStar = useStarStore((state) => state.setSelectedStar);
  const groupRef = useRef<Group | null>(null);
  const materialRef = useRef<ShaderMaterial | null>(null);

  // 构建 geometry + shader material（仅依赖 stars / boost 变化）
  const { group, geometry, material } = useMemo(() => {
    const g = new Group();
    if (stars.length === 0) return { group: g, geometry: null, material: null };

    // 投影高亮：放大粒子尺寸（适度，避免糊成一片）
    const sizeScale = 1 + (boost - 1) * 0.6;

    const count = stars.length;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const brightnessArr = new Float32Array(count);
    const phases = new Float32Array(count);

    stars.forEach((star, i) => {
      pos[i * 3] = star.position[0];
      pos[i * 3 + 1] = star.position[1];
      pos[i * 3 + 2] = star.position[2];
      col[i * 3] = star.color[0];
      col[i * 3 + 1] = star.color[1];
      col[i * 3 + 2] = star.color[2];

      // 大小：视星等越小（越亮）→ 粒子越大
      sizes[i] = Math.max(1.5, (7.0 - star.magnitude) * 1.8) * sizeScale;
      // 亮度：亮星更亮，暗星更暗
      brightnessArr[i] = Math.max(0.15, Math.min(1.0, (5.5 - star.magnitude) / 5.5));
      // 随机相位（控制脉动节奏）
      phases[i] = Math.random();
    });

    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new Float32BufferAttribute(col, 3));
    geo.setAttribute('aSize', new Float32BufferAttribute(sizes, 1));
    geo.setAttribute('aBrightness', new Float32BufferAttribute(brightnessArr, 1));
    geo.setAttribute('aPhase', new Float32BufferAttribute(phases, 1));

    const tex = createCircleTexture();

    const mat = new ShaderMaterial({
      vertexShader: starVertexShader,
      fragmentShader: starFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uTexture: { value: tex },
        uBoost: { value: boost },
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });

    const points = new ThreePoints(geo, mat);
    points.frustumCulled = true; // 显式启用视锥剔除
    points.renderOrder = 0;
    g.add(points);

    materialRef.current = mat;
    groupRef.current = g;
    return { group: g, geometry: geo, material: mat };
  }, [stars, boost]);

  // 释放被替换掉的 GPU 资源（stars/boost 每次变化都会重建整套 geometry/material/texture，
  // 不 dispose 会随批量加载累积泄漏 8.3 万星规模的 GPU 缓冲）
  useEffect(() => {
    return () => {
      geometry?.dispose();
      material?.dispose();
      const tex = material?.uniforms.uTexture.value as CanvasTexture | undefined;
      tex?.dispose();
    };
  }, [geometry, material]);

  // 动画帧：更新时间 uniform（不再自转，相机轨道控制已提供旋转体验）
  useFrame((state) => {
    if (materialRef.current) {
      materialRef.current.uniforms.uTime.value = state.clock.elapsedTime;
    }
  });

  // Raycaster 点击检测
  const { raycaster, camera, gl } = useThree();

  const handleClick = useCallback(
    (event: ThreeEvent<MouseEvent>) => {
      if (!geometry) return;

      const rect = gl.domElement.getBoundingClientRect();
      const mouse = new Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );

      raycaster.setFromCamera(mouse, camera);
      const intersects = raycaster.intersectObject(group.children[0]);

      if (intersects.length > 0) {
        const idx = intersects[0].index;
        if (idx !== undefined && idx < stars.length) {
          setSelectedStar(stars[idx]);
        }
      }
    },
    [geometry, stars, raycaster, camera, setSelectedStar, group],
  );

  return (
    <>
      <group ref={groupRef} onClick={handleClick}>
        <primitive object={group} />
      </group>
      {selectedStar && <SelectedStarGlow star={selectedStar} />}
    </>
  );
};

// ============================================================
// 选中星星的光晕
// ============================================================

const SelectedStarGlow = ({ star }: { star: StarData }) => {
  const matRef = useRef<ShaderMaterial | null>(null);

  const glowPoints = useMemo(() => {
    const tex = createCircleTexture();
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(star.position, 3));
    geo.setAttribute('color', new Float32BufferAttribute(star.color, 3));

    const mat = new ShaderMaterial({
      vertexShader: glowVertexShader,
      fragmentShader: glowFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uTexture: { value: tex },
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });

    matRef.current = mat;
    return new ThreePoints(geo, mat);
  }, [star]);

  // 切换选中星时释放旧光晕的 GPU 资源
  useEffect(() => {
    return () => {
      const mat = glowPoints.material as ShaderMaterial;
      glowPoints.geometry.dispose();
      mat.dispose();
      (mat.uniforms.uTexture.value as CanvasTexture).dispose();
    };
  }, [glowPoints]);

  useFrame((state) => {
    if (matRef.current) {
      matRef.current.uniforms.uTime.value = state.clock.elapsedTime;
    }
  });

  return <primitive object={glowPoints} />;
};