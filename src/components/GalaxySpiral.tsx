/**
 * 程序银河（俯视全景）
 *
 * 视觉依据《星空设计稿》方向 04「银河」：
 *   真实旋涡星系不是糖果色的。核球是年老的黄红恒星，旋臂是年轻的高温蓝白恒星，
 *   中间夹一圈被尘埃染白的过渡区，暗尘带沿着旋臂内侧把光"切"出缝来。
 *
 * 与旧版的三点关键差异：
 *   1. 色阶从「白→橙→品红→紫→青」收敛为「白核→暖金→象牙→蓝白→冷蓝」；
 *   2. 星云不再是 40~160px 的紫色大团（那是俯视时"紫色玉米片"的来源），
 *      改为数万颗低透明雾霭粒子，把旋臂串成连续的光；
 *   3. 暗尘带用亮度消光（Extinction）实现，而不是画黑，读起来是"缺星"。
 *
 * 自转放进顶点着色器，按半径做差速：内盘快、外盘慢，用正弦来回摆动，
 * 避免旋臂在长时间运行后被无限缠绕成一圈一圈的同心环。
 */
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
  Mesh,
  CircleGeometry,
} from 'three';
import { GALAXY, GALAXY_PARTICLE, GALAXY_RAMP, galaxyColorAt } from '../utils/skyTheme';

// ============================================================
// 顶点着色器：差速自转 + 呼吸
// ============================================================

const galaxyVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uBoost;
  uniform float uFade;
  uniform float uSpin;
  uniform float uShear;
  uniform float uRadius;
  uniform float uBreath;

  varying float vBrightness;
  varying vec3 vColor;

  vec3 rotateY(vec3 p, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
  }

  void main() {
    vColor = color;

    // 半径越小，差速剪切越明显；正弦驱动 → 不会单向累积缠绕
    float r = length(position.xz);
    float k = 1.0 - clamp(r / max(uRadius, 1.0), 0.0, 1.0);
    vec3 p = rotateY(position, uSpin + uShear * k);

    // 呼吸：整片星系极缓地一起明灭，越亮的粒子越稳
    float stab = 1.0 - clamp(aBrightness, 0.0, 1.0) * 0.55;
    float pulse = 1.0 + uBreath * stab * sin(uTime * (0.30 + aPhase * 0.22) + aPhase * 6.2832);

    vBrightness = aBrightness * pulse * uFade;

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = max(aSize * uPixelRatio * (300.0 / -mvPosition.z) * pulse * uBoost, 0.7);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const galaxyFragmentShader = /* glsl */ `
  uniform sampler2D uTexture;
  uniform float uBoost;

  varying float vBrightness;
  varying vec3 vColor;

  void main() {
    vec4 texColor = texture2D(uTexture, gl_PointCoord);
    if (texColor.a < 0.012) discard;

    // 加色混合（SrcAlpha, One）：rgb 不能再预乘一次，否则亮度会被平方
    float alpha = min(1.0, texColor.a * vBrightness * uBoost);
    vec3 finalColor = vColor * vBrightness * 1.05 * uBoost;
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

// 背景散星不需要自转与剪切，单独一套更省
const bgVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFade;

  varying float vBrightness;
  varying vec3 vColor;

  void main() {
    vColor = color;
    float tw = 1.0 + 0.18 * sin(uTime * (0.5 + aPhase * 1.4) + aPhase * 31.4);
    vBrightness = aBrightness * tw * uFade;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = max(aSize * uPixelRatio * (300.0 / -mvPosition.z), 0.8);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

// ============================================================
// 纹理
// ============================================================

/** 粒子柔光：核心亮、衰减快，避免每颗星都拖一圈大光晕 */
const createGlowTexture = (): CanvasTexture => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.08, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.22, 'rgba(255,255,255,0.42)');
  g.addColorStop(0.46, 'rgba(255,255,255,0.10)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.02)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
};

/**
 * 核心光晕：小亮核 + 一圈暖色柔光。
 * 旧版是 500px 的橙色大团，俯视时会把整个中心糊成一块橙色饼。
 */
const createCoreTexture = (tight: boolean): CanvasTexture => {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  if (tight) {
    // 紧致核球：几乎纯白，快速衰减
    g.addColorStop(0, 'rgba(255,253,246,1)');
    g.addColorStop(0.08, 'rgba(255,248,226,0.92)');
    g.addColorStop(0.2, 'rgba(255,232,190,0.44)');
    g.addColorStop(0.42, 'rgba(255,214,164,0.12)');
    g.addColorStop(0.72, 'rgba(240,190,150,0.02)');
    g.addColorStop(1, 'rgba(220,170,140,0)');
  } else {
    // 外圈弥散：给核球一个暖色的大气层
    g.addColorStop(0, 'rgba(255,244,214,0.55)');
    g.addColorStop(0.18, 'rgba(255,226,180,0.30)');
    g.addColorStop(0.42, 'rgba(250,206,170,0.11)');
    g.addColorStop(0.68, 'rgba(200,190,235,0.03)');
    g.addColorStop(1, 'rgba(170,170,230,0)');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
};

// ============================================================
// 粒子生成
// ============================================================

/** 近似正态分布，用来做法向散布（大部分贴着旋臂，少数飞出去） */
const gauss = (): number => (Math.random() + Math.random() + Math.random() + Math.random() - 2) / 2;

const MAX_THETA = Math.log(GALAXY.radius / GALAXY.minRadius) / GALAXY.tightness;

/**
 * 暗尘消光：旋臂内侧偏移约 0.17 rad 处有一条尘埃带。
 * 这里不画黑，而是把该处的粒子亮度压下去——加色混合下"没有光"就是暗的。
 */
const dustExtinction = (off: number): number => {
  const d = Math.abs(off - 0.17) / 0.062;
  return 1 - GALAXY.dustLaneDepth * Math.exp(-d * d);
};

/** 旋臂主粒子 */
function generateArmParticles() {
  const count = GALAXY.armParticles;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const bright = new Float32Array(count);
  const phases = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const arm = i % GALAXY.armCount;
    const armOffset = (arm / GALAXY.armCount) * Math.PI * 2;

    // 半径分布偏向核心，但不要过分集中
    const t = Math.pow(Math.random(), 0.62);
    const theta = t * MAX_THETA;
    const r = GALAXY.minRadius * Math.exp(GALAXY.tightness * theta);

    // 法向散布：16% 的粒子给大离散量，让旋臂边缘是"毛的"而不是铅笔线
    const spread = (Math.random() < 0.16 ? gauss() * 0.72 : gauss() * 0.34) * (1.0 - t * 0.26);
    const angle = theta + armOffset + spread;

    // 沿旋臂的星云团块：没有它，旋臂就是一条粗细均匀的丝带
    const clump =
      0.52 +
      0.48 * Math.sin(theta * 6.7 + arm * 2.1) * Math.sin(theta * 2.3 + arm * 0.7);

    // 盘厚：内厚外薄
    const thickness = r * 0.022 * (1.0 + t * 0.6);
    const y = (Math.random() - 0.5) * thickness;

    pos[i * 3] = Math.cos(angle) * r;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = Math.sin(angle) * r;

    const c = galaxyColorAt(r / GALAXY.radius);
    col[i * 3] = c[0];
    col[i * 3 + 1] = c[1];
    col[i * 3 + 2] = c[2];

    const falloff = Math.exp(-t * 1.2);
    sizes[i] = GALAXY_PARTICLE.sizeFar + (GALAXY_PARTICLE.sizeNear - GALAXY_PARTICLE.sizeFar) * falloff;
    bright[i] =
      (GALAXY_PARTICLE.brightnessFar +
        (GALAXY_PARTICLE.brightnessNear - GALAXY_PARTICLE.brightnessFar) * falloff) *
      dustExtinction(spread) *
      clump *
      (0.5 + 0.5 * Math.random());
    phases[i] = Math.random();
  }

  return { pos, col, sizes, bright, phases };
}

/**
 * 连续雾霭：大而极淡，把离散粒子串成一条连续的光带。
 * 这是"不像米粒"的关键——没有它，粒子再密也会看出颗粒感。
 */
function generateHazeParticles() {
  const count = GALAXY.hazeParticles;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const bright = new Float32Array(count);
  const phases = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const arm = i % GALAXY.armCount;
    const armOffset = (arm / GALAXY.armCount) * Math.PI * 2;

    const t = Math.pow(Math.random(), 0.78);
    const theta = t * MAX_THETA;
    const r = GALAXY.minRadius * Math.exp(GALAXY.tightness * theta);
    const spread = gauss() * 0.30;
    const angle = theta + armOffset + spread;
    const y = (Math.random() - 0.5) * r * 0.035;

    pos[i * 3] = Math.cos(angle) * r;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = Math.sin(angle) * r;

    const c = galaxyColorAt(r / GALAXY.radius);
    col[i * 3] = c[0];
    col[i * 3 + 1] = c[1];
    col[i * 3 + 2] = c[2];

    sizes[i] = GALAXY_PARTICLE.hazeSize * (0.35 + Math.random() * 0.9);
    bright[i] =
      GALAXY_PARTICLE.hazeBrightness *
      Math.exp(-t * 1.1) *
      dustExtinction(spread) *
      (0.5 + 0.5 * Math.random());
    phases[i] = Math.random();
  }

  return { pos, col, sizes, bright, phases };
}

/** 背景散星：真实夜空的白 / 蓝白 / 暖黄三类 */
function generateBackgroundStars() {
  const count = GALAXY.bgStars;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const bright = new Float32Array(count);
  const phases = new Float32Array(count);

  const sphereRadius = GALAXY.radius * 1.8;

  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = sphereRadius * (0.35 + Math.random() * 0.65);

    pos[i * 3] = Math.cos(theta) * Math.sin(phi) * r;
    pos[i * 3 + 1] = Math.sin(phi) * r * 0.6;
    pos[i * 3 + 2] = Math.cos(phi) * r;

    // 星等分布：绝大多数暗淡，极少数耀眼
    const b = Math.pow(Math.random(), 3.0);
    const k = Math.random();
    if (k < 0.5) {
      col[i * 3] = 1.0;
      col[i * 3 + 1] = 1.0;
      col[i * 3 + 2] = 1.0;
    } else if (k < 0.82) {
      col[i * 3] = 0.78;
      col[i * 3 + 1] = 0.86;
      col[i * 3 + 2] = 1.0;
    } else {
      col[i * 3] = 1.0;
      col[i * 3 + 1] = 0.9;
      col[i * 3 + 2] = 0.74;
    }

    sizes[i] = 0.9 + b * 3.4;
    bright[i] = 0.10 + b * 0.9;
    phases[i] = Math.random();
  }

  return { pos, col, sizes, bright, phases };
}

/** 把一份粒子数据装配成 Points + 材质 */
function buildPoints(
  data: { pos: Float32Array; col: Float32Array; sizes: Float32Array; bright: Float32Array; phases: Float32Array },
  opts: { vertexShader: string; texture: CanvasTexture; boost: number },
) {
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(data.pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(data.col, 3));
  geo.setAttribute('aSize', new Float32BufferAttribute(data.sizes, 1));
  geo.setAttribute('aBrightness', new Float32BufferAttribute(data.bright, 1));
  geo.setAttribute('aPhase', new Float32BufferAttribute(data.phases, 1));

  const mat = new ShaderMaterial({
    vertexShader: opts.vertexShader,
    fragmentShader: galaxyFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uTexture: { value: opts.texture },
      uBoost: { value: opts.boost },
      uFade: { value: 1 },
      uSpin: { value: 0 },
      uShear: { value: 0 },
      uRadius: { value: GALAXY.radius },
      uBreath: { value: 0.05 },
    },
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });

  const points = new Points(geo, mat);
  points.frustumCulled = false;
  return { points, mat, geo, texture: opts.texture };
}

// ============================================================
// 盘光：整块银盘的一层连续底光
//
// 只靠粒子是撑不起来的——几万颗亚像素粒子叠在 4400 单位直径的盘上，
// 遮挡率不到 3%，远看就是一片漆黑。设计稿里同样有一层盘光托底，
// 粒子只负责在底光上"长出"旋臂结构。用圆盘网格而不是 Sprite，
// 才能在俯视角度正确投成椭圆。
// ============================================================

const diskVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const diskFragmentShader = /* glsl */ `
  uniform vec3 uCore;
  uniform vec3 uEdge;
  uniform float uOpacity;
  uniform float uFade;

  varying vec2 vUv;

  void main() {
    float r = length(vUv - 0.5) * 2.0;
    if (r > 1.0) discard;

    // 指数衰减的盘光 + 外缘收口，避免圆盘边缘出现硬边。
    // 衰减不能太快，否则只有内核可见，整块银盘在远处会"消失"。
    float a = exp(-r * 2.0) * (1.0 - smoothstep(0.52, 0.92, r));
    vec3 c = mix(uCore, uEdge, smoothstep(0.04, 0.82, r));

    float alpha = a * uOpacity * uFade;
    gl_FragColor = vec4(c, alpha);
  }
`;


// ============================================================
// 主组件
// ============================================================

export const GalaxySpiral = ({ boost = 1 }: { boost?: number }) => {
  const groupRef = useRef<Group>(null);
  const spinRef = useRef(0);

  const layers = useMemo(() => {
    const glow = createGlowTexture();

    const arms = buildPoints(generateArmParticles(), {
      vertexShader: galaxyVertexShader,
      texture: glow,
      boost,
    });
    const haze = buildPoints(generateHazeParticles(), {
      vertexShader: galaxyVertexShader,
      texture: glow,
      boost: Math.min(1.5, boost * 1.1),
    });
    const bg = buildPoints(generateBackgroundStars(), {
      vertexShader: bgVertexShader,
      texture: glow,
      boost,
    });

    // 盘光：一层连续底光，粒子只负责在上面长出旋臂结构
    const diskGeo = new CircleGeometry(GALAXY.radius, 96);
    const diskMat = new ShaderMaterial({
      vertexShader: diskVertexShader,
      fragmentShader: diskFragmentShader,
      uniforms: {
        uCore: { value: new Color(...GALAXY_RAMP[0].rgb) },
        uEdge: { value: new Color(...GALAXY_RAMP[GALAXY_RAMP.length - 1].rgb) },
        uOpacity: { value: 0.18 * boost },
        uFade: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const disk = new Mesh(diskGeo, diskMat);
    disk.rotation.x = -Math.PI / 2;

    return { glow, arms, haze, bg, disk, diskGeo, diskMat };
  }, [boost]);

  // 核球：紧致白核 + 外层暖光
  const core = useMemo(() => {
    const texTight = createCoreTexture(true);
    const texHalo = createCoreTexture(false);
    const tight = new Sprite(
      new SpriteMaterial({
        map: texTight,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        opacity: Math.min(1, 0.95 * boost),
        color: new Color(1, 0.98, 0.93),
      }),
    );
    tight.scale.set(210, 210, 1);

    const halo = new Sprite(
      new SpriteMaterial({
        map: texHalo,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        opacity: Math.min(1, 0.55 * boost),
        color: new Color(1, 0.92, 0.8),
      }),
    );
    halo.scale.set(520, 520, 1);

    return { tight, halo, texTight, texHalo };
  }, [boost]);

  // 卸载时释放全部 GPU 资源
  useEffect(() => {
    const { glow, arms, haze, bg, diskGeo, diskMat } = layers;
    const dispose = (l: { geo: BufferGeometry; mat: ShaderMaterial }) => {
      l.geo.dispose();
      l.mat.dispose();
    };
    dispose(arms);
    dispose(haze);
    dispose(bg);
    diskGeo.dispose();
    diskMat.dispose();
    glow.dispose();
    core.texTight.dispose();
    core.texHalo.dispose();
    core.tight.material.dispose();
    core.halo.material.dispose();
  }, [layers, core]);

  useFrame((state, delta) => {
    const elapsed = state.clock.elapsedTime;
    const camDist = state.camera.position.length();

    // 500 以外保持完整银河；进入 320 以内让位给真实恒星
    const fade = Math.max(0, Math.min(1, (camDist - 320) / 180));

    // 自转累积 + 差速剪切（正弦，不累积）
    spinRef.current += delta * GALAXY.spin;
    const shear =
      Math.sin((elapsed / GALAXY.differentialPeriod) * Math.PI * 2) * GALAXY.differential * 6;

    const drive = (l: typeof layers.arms) => {
      l.mat.uniforms.uTime.value = elapsed;
      l.mat.uniforms.uFade.value = fade;
      l.mat.uniforms.uSpin.value = spinRef.current;
      l.mat.uniforms.uShear.value = l === layers.bg ? 0 : shear;
      l.mat.uniforms.uBreath.value = l === layers.bg ? 0.10 : 0.05;
    };
    drive(layers.arms);
    drive(layers.haze);
    drive(layers.bg);

    layers.diskMat.uniforms.uFade.value = fade;

    core.tight.material.opacity = Math.min(1, 0.95 * boost) * fade;
    core.halo.material.opacity = Math.min(1, 0.55 * boost) * fade;
  });

  return (
    <group ref={groupRef}>
      <primitive object={layers.disk} />
      <primitive object={core.halo} />
      <primitive object={core.tight} />
      <primitive object={layers.haze.points} />
      <primitive object={layers.arms.points} />
      <primitive object={layers.bg.points} />
    </group>
  );
};
