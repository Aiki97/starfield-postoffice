import { useMemo, useCallback, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { useStarStore } from '../store/starStore';
import type { StarData } from '../utils/parseHYG';
import {
  starBrightness,
  starPointSize,
  limitingMagnitudeForDistance,
  limitingMagnitudeForFov,
  isRenderableStar,
  isBrightStar,
  dedupeStarsByPosition,
} from '../utils/starVisual';
import { projectToSky, starSkyPosition } from '../utils/skyProjection';
import { BREATH } from '../utils/skyTheme';
import type { ViewMode } from '../store/starStore';
import {
  BufferGeometry,
  Float32BufferAttribute,
  ShaderMaterial,
  AdditiveBlending,
  Group,
  CanvasTexture,
  Points as ThreePoints,
  Vector2,
} from 'three';

// ============================================================
// 自定义 Shader：真实星等驱动的亮度 / 尺寸 + 轻微闪烁 + 距离限制星等
// ============================================================

const starVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;
  attribute float aMagnitude;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uLimitMag;
  uniform float uBreathAmp;
  uniform float uBreathSpeed;
  uniform float uBreathDelay;
  uniform float uFovScale;

  varying float vBrightness;
  varying vec3 vColor;

  void main() {
    // 颜色向白色收一点：真实恒星的色差比 B-V 原始 RGB 更克制
    vColor = mix(color, vec3(1.0), 0.16);

    // 越远的视角只保留越亮的星；放大后暗星再逐颗浮现
    float fade = 1.0 - smoothstep(uLimitMag - 0.2, uLimitMag + 0.8, aMagnitude);

    // 暗星闪烁更明显，亮星更稳定；双频叠加避免机械感
    float twinkleAmp = 0.10 * (1.0 - clamp(aBrightness, 0.0, 1.0) * 0.55);
    float pulse = 1.0 + twinkleAmp * (
      sin(uTime * (1.6 + aPhase * 1.8) + aPhase * 31.4) +
      0.5 * sin(uTime * (3.4 + aPhase * 2.2) + aPhase * 11.7)
    );

    // 潮汐呼吸：整片天空同频慢呼吸。天球上所有星到原点距离相同，
    // 相位自然一致——这是"天空在呼吸"，不是"星星在乱闪"。
    // 越亮的星幅度越小，避免亮星忽明忽暗像故障。
    float breathAmp = uBreathAmp * (1.0 - clamp(aBrightness, 0.0, 1.0) * 0.62);
    float breath = 1.0 + breathAmp * sin(uTime * uBreathSpeed - length(position) * uBreathDelay);

    vBrightness = aBrightness * pulse * fade * breath;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    // 恒星是"点"而不是有体积的球：距离只做轻微透视，不随靠近无限放大
    float perspective = clamp(300.0 / -mvPosition.z, 0.4, 1.5);
    float baseSize = clamp(aSize * uPixelRatio * perspective * (0.85 + 0.3 * pulse), 1.0, 34.0);
    // 放大（收窄视场）时星点同步收细：点光源不该随倍率长成过曝光团
    gl_PointSize = fade < 0.01 ? 0.0 : max(1.0, baseSize * uFovScale);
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

    float alpha = min(1.0, texColor.a * vBrightness * uBoost);
    // 预乘 alpha（材质 premultipliedAlpha=true）：避免加色混合把亮度再乘一次，
    // 否则 0.1 亮度的暗星实际只剩 0.01，放大后整片星海会"消失"
    vec3 finalColor = vColor * vBrightness * 1.18 * uBoost * texColor.a;
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

// ============================================================
// 亮星星芒：真实照片里只有最亮的恒星会拉出十字衍射
// ============================================================

const spikeVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute float aStrength;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFovScale;

  varying vec3 vColor;
  varying float vStrength;

  void main() {
    vColor = color;
    vStrength = aStrength;
    float pulse = 1.0 + 0.05 * sin(uTime * (0.8 + aPhase * 0.6) + aPhase * 6.2832);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (300.0 / -mvPosition.z) * pulse, 2.0, 54.0) * uFovScale;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const spikeFragmentShader = /* glsl */ `
  uniform sampler2D uTexture;
  uniform float uBoost;

  varying vec3 vColor;
  varying float vStrength;

  void main() {
    vec4 texColor = texture(uTexture, gl_PointCoord);
    if (texColor.a < 0.02) discard;
    float alpha = texColor.a * vStrength * uBoost;
    // 预乘 alpha：颜色先乘透明度，加色混合才不会把亮度平方
    gl_FragColor = vec4(vColor * 1.8 * uBoost * alpha, alpha);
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
    gl_PointSize = clamp(40.0 * uPixelRatio * pulse * (300.0 / -mvPosition.z), 24.0, 72.0);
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
    // 柔和光晕：透明度必须跟随纹理 alpha 衰减到 0，
    // 之前额外加常数会让纹理边缘突然截断成一圈白色硬边圆盘
    float pulse = 0.45 + 0.10 * sin(uTime * 2.0);
    float alpha = texColor.a * pulse;
    // 预乘 alpha：与主星 / 星芒层保持一致
    gl_FragColor = vec4(vColor * 1.2 * alpha, alpha);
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
// 星芒纹理：中心光晕 + 十字 / 对角衍射
// ============================================================

const createSpikeTexture = (): CanvasTexture => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // 核心要小：这个径向渐变是整个亮星尺寸的视觉主体，
  // 光晕拖到 0.35 半径就会变成一颗散景球，而不是"带星芒的恒星"
  const halo = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  halo.addColorStop(0, 'rgba(255,255,255,1)');
  halo.addColorStop(0.035, 'rgba(255,255,255,0.92)');
  halo.addColorStop(0.085, 'rgba(255,255,255,0.34)');
  halo.addColorStop(0.17, 'rgba(255,255,255,0.07)');
  halo.addColorStop(0.36, 'rgba(255,255,255,0.012)');
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 128, 128);

  ctx.globalCompositeOperation = 'lighter';
  const spikes: Array<[number, number, number]> = [
    [1, 0, 1],
    [0, 1, 0.9],
    [0.707, 0.707, 0.42],
    [-0.707, 0.707, 0.42],
  ];

  for (const [dx, dy, strength] of spikes) {
    const x0 = 64 - dx * 62;
    const y0 = 64 - dy * 62;
    const x1 = 64 + dx * 62;
    const y1 = 64 + dy * 62;
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.38, 'rgba(255,255,255,0.02)');
    grad.addColorStop(0.47, `rgba(255,255,255,${0.5 * strength})`);
    grad.addColorStop(0.5, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.53, `rgba(255,255,255,${0.5 * strength})`);
    grad.addColorStop(0.62, 'rgba(255,255,255,0.02)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }

  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
};

// ============================================================
// 星空主组件（性能优化版）
// ============================================================

export const Starfield = ({ boost = 1, mode = 'galaxy' }: { boost?: number; mode?: ViewMode }) => {
  const stars = useStarStore((state) => state.stars);
  const selectedStar = useStarStore((state) => state.selectedStar);
  const setSelectedStar = useStarStore((state) => state.setSelectedStar);
  const setCameraTarget = useStarStore((state) => state.setCameraTarget);
  const setCameraTargetEmotion = useStarStore((state) => state.setCameraTargetEmotion);
  const groupRef = useRef<Group | null>(null);
  const materialRef = useRef<ShaderMaterial | null>(null);
  const spikeMaterialRef = useRef<ShaderMaterial | null>(null);
  const limitRef = useRef(5);
  const inSky = mode === 'sky';

  // 太阳在 HYG 里 id=1、视星等 -26.7，放在星场中心会变成巨大光斑，先剔除；
  // 同一坐标的重复记录（如天狼星 3 条）也只画最亮的一条，避免星芒叠加过曝
  const renderStars = useMemo(() => dedupeStarsByPosition(stars.filter(isRenderableStar)), [stars]);

  // 构建 geometry + shader material（仅依赖 renderStars / boost 变化）
  const {
    group,
    geometry,
    material,
    starTexture,
    spikeGeometry,
    spikeMaterial,
    spikeTexture,
  } = useMemo(() => {
    const g = new Group();
    if (renderStars.length === 0) {
      return {
        group: g,
        geometry: null,
        material: null,
        starTexture: null,
        spikeGeometry: null,
        spikeMaterial: null,
        spikeTexture: null,
      };
    }

    // 投影高亮：放大粒子尺寸（适度，避免糊成一片）
    const sizeScale = 1 + (boost - 1) * 0.6;

    const count = renderStars.length;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const brightnessArr = new Float32Array(count);
    const phases = new Float32Array(count);
    const magnitudes = new Float32Array(count);

    renderStars.forEach((star, i) => {
      const p = inSky ? projectToSky(star.ra * 15, star.dec) : star.position;
      pos[i * 3] = p[0];
      pos[i * 3 + 1] = p[1];
      pos[i * 3 + 2] = p[2];
      col[i * 3] = star.color[0];
      col[i * 3 + 1] = star.color[1];
      col[i * 3 + 2] = star.color[2];

      sizes[i] = starPointSize(star.magnitude) * sizeScale;
      brightnessArr[i] = starBrightness(star.magnitude);
      phases[i] = Math.random();
      magnitudes[i] = star.magnitude;
    });

    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new Float32BufferAttribute(col, 3));
    geo.setAttribute('aSize', new Float32BufferAttribute(sizes, 1));
    geo.setAttribute('aBrightness', new Float32BufferAttribute(brightnessArr, 1));
    geo.setAttribute('aPhase', new Float32BufferAttribute(phases, 1));
    geo.setAttribute('aMagnitude', new Float32BufferAttribute(magnitudes, 1));

    const tex = createCircleTexture();

    const mat = new ShaderMaterial({
      vertexShader: starVertexShader,
      fragmentShader: starFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uTexture: { value: tex },
        uBoost: { value: boost },
        uLimitMag: { value: inSky ? limitingMagnitudeForFov(62) : limitingMagnitudeForDistance(1600) },
        uBreathAmp: { value: BREATH.amplitude },
        uBreathSpeed: { value: BREATH.speed },
        uBreathDelay: { value: BREATH.radialDelay },
        uFovScale: { value: 1 },
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      premultipliedAlpha: true,
    });

    const points = new ThreePoints(geo, mat);
    points.frustumCulled = true; // 显式启用视锥剔除
    points.renderOrder = 0;
    g.add(points);

    // 亮星星芒层：数量少，单独一层纹理，不拖慢 8 万颗暗星
    let sGeo: BufferGeometry | null = null;
    let sMat: ShaderMaterial | null = null;
    let sTex: CanvasTexture | null = null;

    const brightStars = renderStars.filter((s) => isBrightStar(s.magnitude));
    if (brightStars.length > 0) {
      const bPos = new Float32Array(brightStars.length * 3);
      const bCol = new Float32Array(brightStars.length * 3);
      const bSizes = new Float32Array(brightStars.length);
      const bPhases = new Float32Array(brightStars.length);
      const bStrengths = new Float32Array(brightStars.length);

      brightStars.forEach((star, i) => {
        const p = inSky ? projectToSky(star.ra * 15, star.dec) : star.position;
        bPos[i * 3] = p[0];
        bPos[i * 3 + 1] = p[1];
        bPos[i * 3 + 2] = p[2];
        bCol[i * 3] = star.color[0];
        bCol[i * 3 + 1] = star.color[1];
        bCol[i * 3 + 2] = star.color[2];
        bSizes[i] = (14 + Math.max(0, 2.4 - star.magnitude) * 9) * sizeScale;
        bPhases[i] = Math.random();
        bStrengths[i] = Math.max(0.3, Math.min(1, (3.4 - star.magnitude) / 4.0));
      });

      sGeo = new BufferGeometry();
      sGeo.setAttribute('position', new Float32BufferAttribute(bPos, 3));
      sGeo.setAttribute('color', new Float32BufferAttribute(bCol, 3));
      sGeo.setAttribute('aSize', new Float32BufferAttribute(bSizes, 1));
      sGeo.setAttribute('aPhase', new Float32BufferAttribute(bPhases, 1));
      sGeo.setAttribute('aStrength', new Float32BufferAttribute(bStrengths, 1));

      sTex = createSpikeTexture();
      sMat = new ShaderMaterial({
        vertexShader: spikeVertexShader,
        fragmentShader: spikeFragmentShader,
        uniforms: {
          uTime: { value: 0 },
          uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
          uTexture: { value: sTex },
          uBoost: { value: Math.min(1.6, boost) },
          uFovScale: { value: 1 },
        },
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        premultipliedAlpha: true,
      });

      const spikePoints = new ThreePoints(sGeo, sMat);
      spikePoints.frustumCulled = true;
      spikePoints.renderOrder = 1;
      g.add(spikePoints);
    }

    materialRef.current = mat;
    spikeMaterialRef.current = sMat;
    groupRef.current = g;
    return {
      group: g,
      geometry: geo,
      material: mat,
      starTexture: tex,
      spikeGeometry: sGeo,
      spikeMaterial: sMat,
      spikeTexture: sTex,
    };
  }, [renderStars, boost, inSky]);

  // 释放被替换掉的 GPU 资源（stars/boost 每次变化都会重建整套 geometry/material/texture，
  // 不 dispose 会随批量加载累积泄漏 8.3 万星规模的 GPU 缓冲）
  useEffect(() => {
    return () => {
      geometry?.dispose();
      material?.dispose();
      starTexture?.dispose();
      spikeGeometry?.dispose();
      spikeMaterial?.dispose();
      spikeTexture?.dispose();
    };
  }, [geometry, material, starTexture, spikeGeometry, spikeMaterial, spikeTexture]);

  // 动画帧：更新闪烁时间 + 根据视场角/相机距离调整可见星等
  useFrame((state) => {
    const fov = (state.camera as { fov?: number }).fov ?? 62;
    const limit = inSky
      ? limitingMagnitudeForFov(fov)
      : limitingMagnitudeForDistance(state.camera.position.length());
    limitRef.current = limit;

    // 滚轮放大：40° 以下星点按视场收细，避免亮星挤成一团过曝白光
    const fovScale = inSky && fov < 40 ? Math.max(0.3, Math.pow(fov / 40, 0.8)) : 1;

    if (materialRef.current) {
      materialRef.current.uniforms.uTime.value = state.clock.elapsedTime;
      materialRef.current.uniforms.uLimitMag.value = limit;
      materialRef.current.uniforms.uFovScale.value = fovScale;
    }
    if (spikeMaterialRef.current) {
      spikeMaterialRef.current.uniforms.uTime.value = state.clock.elapsedTime;
      spikeMaterialRef.current.uniforms.uFovScale.value = fovScale;
    }
  });

  // Raycaster 点击检测
  const { raycaster, camera, gl } = useThree();

  const handleClick = useCallback(
    (event: ThreeEvent<MouseEvent>) => {
      if (!geometry || event.delta > 6) return;

      const rect = gl.domElement.getBoundingClientRect();
      const mouse = new Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );

      raycaster.setFromCamera(mouse, camera);
      const intersects = raycaster.intersectObject(group.children[0]);

      if (intersects.length > 0) {
        const idx = intersects[0].index;
        if (idx !== undefined && idx < renderStars.length) {
          const star = renderStars[idx];
          // 已经被距离/视场限制隐掉的暗星不响应点击
          if (star.magnitude <= limitRef.current + 0.8) {
            setSelectedStar(star);
            // 天球模式下点击恒星：镜头平滑转向它，并收一点视场
            if (inSky) {
              setCameraTarget(starSkyPosition(star));
              setCameraTargetEmotion(null);
            }
          }
        }
      }
    },
    [geometry, renderStars, raycaster, camera, setSelectedStar, group, inSky, setCameraTarget, setCameraTargetEmotion],
  );

  return (
    <>
      <group ref={groupRef} onClick={handleClick}>
        <primitive object={group} />
      </group>
      {selectedStar && <SelectedStarGlow star={selectedStar} mode={mode} />}
    </>
  );
};

// ============================================================
// 选中星星的光晕
// ============================================================

const SelectedStarGlow = ({ star, mode }: { star: StarData; mode: ViewMode }) => {
  const matRef = useRef<ShaderMaterial | null>(null);

  const glowPoints = useMemo(() => {
    const tex = createCircleTexture();
    const geo = new BufferGeometry();
    const position = mode === 'sky' ? projectToSky(star.ra * 15, star.dec) : star.position;
    geo.setAttribute('position', new Float32BufferAttribute(position, 3));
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
      premultipliedAlpha: true,
    });

    matRef.current = mat;
    return new ThreePoints(geo, mat);
  }, [star, mode]);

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
