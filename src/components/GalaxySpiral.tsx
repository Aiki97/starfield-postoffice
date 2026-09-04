import { useMemo, useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  BufferGeometry,
  Float32BufferAttribute,
  ShaderMaterial,
  AdditiveBlending,
  Group,
  CanvasTexture,
  Points,
  Sprite,
  SpriteMaterial,
  Color,
  NormalBlending,
} from 'three';

// ============================================================
// 参数配置
// ============================================================

const ARM_COUNT = 4;
const SPIRAL_PARTICLES = 45000;
const NEBULA_PARTICLES = 3000;
const BG_STARS = 8000;
const GALAXY_RADIUS = 2200;
const CORE_RADIUS = 180;
const MIN_RADIUS = 30;

// ============================================================
// 自定义 Shader：旋臂粒子（跟 Starfield 同款，支持呼吸动画）
// ============================================================

const vertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;

  varying float vBrightness;
  varying vec3 vColor;

  void main() {
    vColor = color;
    float pulse = 1.0 + 0.12 * sin(uTime * (0.35 + aPhase * 0.25) + aPhase * 6.2832);
    vBrightness = aBrightness * pulse;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio * (300.0 / -mvPosition.z) * pulse;
    gl_PointSize = max(gl_PointSize, 0.8);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uTexture;
  uniform float uBoost;

  varying float vBrightness;
  varying vec3 vColor;

  void main() {
    vec4 texColor = texture(uTexture, gl_PointCoord);
    if (texColor.a < 0.03) discard;

    // uBoost：投影高亮模式下的整体提亮
    float alpha = min(1.0, texColor.a * vBrightness * uBoost);
    vec3 finalColor = vColor * vBrightness * 1.1 * uBoost;
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

// ============================================================
// 圆形柔光纹理
// ============================================================

const createGlowTexture = (): CanvasTexture => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.1, 'rgba(255,255,255,0.9)');
  gradient.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  gradient.addColorStop(0.5, 'rgba(255,255,255,0.18)');
  gradient.addColorStop(0.75, 'rgba(255,255,255,0.04)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
};

// ============================================================
// 核心光晕纹理（大尺寸，柔和渐变）
// ============================================================

const createCoreTexture = (): CanvasTexture => {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // 多层渐变叠加，模拟核心从白到金到橙的过渡
  const g1 = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g1.addColorStop(0, 'rgba(255,255,240,1)');
  g1.addColorStop(0.05, 'rgba(255,248,220,0.95)');
  g1.addColorStop(0.15, 'rgba(255,220,150,0.8)');
  g1.addColorStop(0.3, 'rgba(255,180,80,0.45)');
  g1.addColorStop(0.5, 'rgba(255,140,40,0.15)');
  g1.addColorStop(0.7, 'rgba(200,80,30,0.04)');
  g1.addColorStop(0.85, 'rgba(100,30,20,0.01)');
  g1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
};

// ============================================================
// 距离 → 颜色映射（匹配 hero.jpg 的调色板）
// ============================================================

function getColorForDistance(t: number): [number, number, number] {
  // t: 0=核心, 1=最外缘
  if (t < 0.08) {
    // 极核心：亮黄白
    return [1.0, 0.96, 0.75];
  } else if (t < 0.2) {
    // 内核区：暖金 → 橙
    const s = (t - 0.08) / 0.12;
    return [1.0, 0.88 - s * 0.35, 0.6 - s * 0.35];
  } else if (t < 0.38) {
    // 内旋臂：橙 → 粉 → 品红
    const s = (t - 0.2) / 0.18;
    return [0.65 + s * 0.15, 0.35 - s * 0.15, 0.2 + s * 0.55];
  } else if (t < 0.55) {
    // 中旋臂：品红 → 紫
    const s = (t - 0.38) / 0.17;
    return [0.8 - s * 0.35, 0.2 - s * 0.05, 0.75 + s * 0.15];
  } else if (t < 0.75) {
    // 外旋臂：紫 → 蓝
    const s = (t - 0.55) / 0.2;
    return [0.45 - s * 0.2, 0.15 + s * 0.25, 0.9 - s * 0.15];
  } else {
    // 最外缘：蓝 → 青 → 靛
    const s = (t - 0.75) / 0.25;
    return [0.25 - s * 0.1, 0.4 + s * 0.2, 0.75 - s * 0.25];
  }
}

// ============================================================
// 生成旋臂粒子
// ============================================================

function generateSpiralParticles() {
  const count = SPIRAL_PARTICLES;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const brightness = new Float32Array(count);
  const phases = new Float32Array(count);

  const b = 0.18; // 螺旋紧密度
  const maxTheta = Math.log(GALAXY_RADIUS / MIN_RADIUS) / b;

  for (let i = 0; i < count; i++) {
    // 随机选择旋臂
    const arm = Math.floor(Math.random() * ARM_COUNT);
    const armOffset = (arm / ARM_COUNT) * Math.PI * 2;

    // 距离因子（偏向核心）
    const t = Math.pow(Math.random(), 0.55);
    const theta = t * maxTheta;
    const r = MIN_RADIUS * Math.exp(b * theta);

    // 垂直于旋臂的散布（随距离增大）
    const spreadAngle = (Math.random() - 0.5) * 2 * (0.08 + t * 0.22);
    const angle = theta + armOffset + spreadAngle;

    // 略微随机化半径
    const rJitter = r * (1 + (Math.random() - 0.5) * 0.06);

    const x = Math.cos(angle) * rJitter;
    const z = Math.sin(angle) * rJitter;
    // 薄盘 + 随距离略微增厚
    const y = (Math.random() - 0.5) * rJitter * 0.025 * (1 + t);

    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;

    const normalizedR = r / GALAXY_RADIUS;
    const [cr, cg, cb] = getColorForDistance(normalizedR);
    col[i * 3] = cr;
    col[i * 3 + 1] = cg;
    col[i * 3 + 2] = cb;

    // 大小：核心大，外缘小
    sizes[i] = (1 - normalizedR * 0.6) * 3.5 + 1.2;
    brightness[i] = Math.max(0.15, 1 - normalizedR * 0.7);
    phases[i] = Math.random();
  }

  // 额外添加棒状核心结构
  const barCount = 3000;
  const barStart = count - barCount;
  for (let i = barStart; i < count; i++) {
    const barAngle = Math.random() * Math.PI * 2;
    const barDist = Math.pow(Math.random(), 0.7) * CORE_RADIUS * 1.5;
    const barElongation = 1.5 + Math.random() * 0.8;
    const bx = Math.cos(barAngle) * barDist * barElongation;
    const bz = Math.sin(barAngle) * barDist * (1 / barElongation);
    const by = (Math.random() - 0.5) * barDist * 0.015;

    pos[i * 3] = bx;
    pos[i * 3 + 1] = by;
    pos[i * 3 + 2] = bz;

    const normR = barDist / (CORE_RADIUS * 1.5);
    const [cr, cg, cb] = getColorForDistance(normR * 0.15);
    col[i * 3] = cr;
    col[i * 3 + 1] = cg;
    col[i * 3 + 2] = cb;

    sizes[i] = 2.5 + Math.random() * 2;
    brightness[i] = 0.7 + Math.random() * 0.3;
    phases[i] = Math.random();
  }

  return { pos, col, sizes, brightness, phases };
}

// ============================================================
// 生成星云粒子（大尺寸、低透明度弥散粒子）
// ============================================================

function generateNebulaParticles() {
  const count = NEBULA_PARTICLES;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sizes = new Float32Array(count);

  const b = 0.18;
  const maxTheta = Math.log(GALAXY_RADIUS / MIN_RADIUS) / b;

  for (let i = 0; i < count; i++) {
    const arm = Math.floor(Math.random() * ARM_COUNT);
    const armOffset = (arm / ARM_COUNT) * Math.PI * 2;

    const t = Math.pow(Math.random(), 0.5);
    const theta = t * maxTheta;
    const r = MIN_RADIUS * Math.exp(b * theta);

    const spreadAngle = (Math.random() - 0.5) * 2 * 0.25;
    const angle = theta + armOffset + spreadAngle;

    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const y = (Math.random() - 0.5) * r * 0.04;

    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;

    const normalizedR = r / GALAXY_RADIUS;
    const [cr, cg, cb] = getColorForDistance(normalizedR);
    // 星云颜色更偏蓝紫
    col[i * 3] = cr * 0.7;
    col[i * 3 + 1] = cg * 0.8;
    col[i * 3 + 2] = Math.min(1, cb * 1.3);

    // 大尺寸弥散粒子
    sizes[i] = 40 + Math.random() * 120;
  }

  return { pos, col, sizes };
}

// ============================================================
// 生成背景散星
// ============================================================

function generateBackgroundStars() {
  const count = BG_STARS;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);

  const sphereRadius = GALAXY_RADIUS * 1.8;

  for (let i = 0; i < count; i++) {
    // 球壳分布
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = sphereRadius * (0.3 + Math.random() * 0.7);

    pos[i * 3] = Math.cos(theta) * Math.sin(phi) * r;
    pos[i * 3 + 1] = Math.sin(phi) * r * 0.6; // 压扁
    pos[i * 3 + 2] = Math.cos(phi) * r;

    // 白/蓝白/暖黄 随机色调
    const colorType = Math.random();
    if (colorType < 0.5) {
      col[i * 3] = 0.85 + Math.random() * 0.15;
      col[i * 3 + 1] = 0.85 + Math.random() * 0.15;
      col[i * 3 + 2] = 0.85 + Math.random() * 0.15;
    } else if (colorType < 0.8) {
      col[i * 3] = 0.5 + Math.random() * 0.2;
      col[i * 3 + 1] = 0.6 + Math.random() * 0.2;
      col[i * 3 + 2] = 0.8 + Math.random() * 0.2;
    } else {
      col[i * 3] = 0.9 + Math.random() * 0.1;
      col[i * 3 + 1] = 0.7 + Math.random() * 0.2;
      col[i * 3 + 2] = 0.5 + Math.random() * 0.3;
    }
  }

  return { pos, col };
}

// ============================================================
// 主组件
// ============================================================

export const GalaxySpiral = ({ boost = 1 }: { boost?: number }) => {
  const groupRef = useRef<Group>(null);
  const spiralMatRef = useRef<ShaderMaterial | null>(null);
  const nebulaMatRef = useRef<ShaderMaterial | null>(null);

  // 旋臂粒子
  const spiralPoints = useMemo(() => {
    const { pos, col, sizes, brightness, phases } = generateSpiralParticles();
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new Float32BufferAttribute(col, 3));
    geo.setAttribute('aSize', new Float32BufferAttribute(sizes, 1));
    geo.setAttribute('aBrightness', new Float32BufferAttribute(brightness, 1));
    geo.setAttribute('aPhase', new Float32BufferAttribute(phases, 1));

    const mat = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uTexture: { value: createGlowTexture() },
        uBoost: { value: boost },
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });

    return new Points(geo, mat);
  }, [boost]);

  // 星云粒子
  const nebulaPoints = useMemo(() => {
    const { pos, col, sizes } = generateNebulaParticles();
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new Float32BufferAttribute(col, 3));
    geo.setAttribute('aSize', new Float32BufferAttribute(sizes, 1));
    // 星云用固定亮度（无脉动）
    const brightness = new Float32Array(NEBULA_PARTICLES).fill(0.25);
    const phases = new Float32Array(NEBULA_PARTICLES).fill(0);
    geo.setAttribute('aBrightness', new Float32BufferAttribute(brightness, 1));
    geo.setAttribute('aPhase', new Float32BufferAttribute(phases, 1));

    const mat = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uTexture: { value: createGlowTexture() },
        uBoost: { value: Math.max(1, boost * 0.7) },
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });

    return new Points(geo, mat);
  }, [boost]);

  // 背景星
  const bgStars = useMemo(() => {
    const { pos, col } = generateBackgroundStars();
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new Float32BufferAttribute(col, 3));
    const sizes = new Float32Array(BG_STARS).fill(1.5);
    const brightness = new Float32Array(BG_STARS).fill(0.5);
    const phases = new Float32Array(BG_STARS).map(() => Math.random());
    geo.setAttribute('aSize', new Float32BufferAttribute(sizes, 1));
    geo.setAttribute('aBrightness', new Float32BufferAttribute(brightness, 1));
    geo.setAttribute('aPhase', new Float32BufferAttribute(phases, 1));

    const mat = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uTexture: { value: createGlowTexture() },
        uBoost: { value: boost },
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });

    return new Points(geo, mat);
  }, [boost]);

  // 核心光晕 Sprite
  const coreSprite = useMemo(() => {
    const tex = createCoreTexture();
    const mat = new SpriteMaterial({
      map: tex,
      blending: AdditiveBlending,
      transparent: true,
      opacity: Math.min(1, 0.9 * boost),
      depthWrite: false,
      color: new Color(1, 0.95, 0.7),
    });
    const sprite = new Sprite(mat);
    sprite.scale.set(500, 500, 1);
    sprite.position.set(0, 0, 0);
    return sprite;
  }, [boost]);

  // 卸载时释放全部 GPU 资源（5.9 万粒子 × geometry/material/texture，不释放会随页面切换累积泄漏）
  useEffect(() => {
    return () => {
      const disposePoints = (p: Points) => {
        p.geometry.dispose();
        const m = p.material as ShaderMaterial;
        m.dispose();
        (m.uniforms.uTexture.value as CanvasTexture).dispose();
      };
      disposePoints(spiralPoints);
      disposePoints(nebulaPoints);
      disposePoints(bgStars);
      coreSprite.material.map?.dispose();
      coreSprite.material.dispose();
    };
  }, [spiralPoints, nebulaPoints, bgStars, coreSprite]);

  // 动画：缓慢自转 + 更新 shader 时间
  useFrame((state, delta) => {
    const elapsed = state.clock.elapsedTime;

    if (spiralMatRef.current) {
      spiralMatRef.current.uniforms.uTime.value = elapsed;
    }
    if (nebulaMatRef.current) {
      nebulaMatRef.current.uniforms.uTime.value = elapsed;
    }
    if (groupRef.current) {
      // 极慢自转，模拟星系旋转
      groupRef.current.rotation.y += delta * 0.015;
    }
  });

  // 把 material ref 绑定到 Points 的 material 上
  // 使用 ref callback 模式
  const setSpiralMatRef = (points: Points | null) => {
    if (points) {
      spiralMatRef.current = points.material as ShaderMaterial;
    }
  };

  const setNebulaMatRef = (points: Points | null) => {
    if (points) {
      nebulaMatRef.current = points.material as ShaderMaterial;
    }
  };

  return (
    <group ref={groupRef}>
      <primitive object={coreSprite} />
      <primitive object={spiralPoints} ref={setSpiralMatRef} />
      <primitive object={nebulaPoints} ref={setNebulaMatRef} />
      <primitive object={bgStars} />
    </group>
  );
};