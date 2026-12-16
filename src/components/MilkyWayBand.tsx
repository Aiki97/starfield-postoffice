/**
 * 真实银河带
 *
 * 不是贴图，也不是随机星尘：用银道坐标把天球方向换算成银纬 b / 银经 l，
 * 沿 b≈0 画一条有宽度、有明暗、有尘埃裂缝的微光带。
 * 银心方向更亮更暖，银盘边缘更冷更淡；整体亮度压得很低，只负责托底。
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import {
  SKY_RADIUS,
  SUN_POSITION,
  equatorialToSkyDirection,
} from '../utils/skyProjection';
import { BAND } from '../utils/skyTheme';

const GAL_CENTER = equatorialToSkyDirection(266.4051, -28.936175);
const GAL_POLE = equatorialToSkyDirection(192.85948, 27.12825);
const GAL_Y = (() => {
  const [px, py, pz] = GAL_POLE;
  const [cx, cy, cz] = GAL_CENTER;
  const x = py * cz - pz * cy;
  const y = pz * cx - px * cz;
  const z = px * cy - py * cx;
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len] as [number, number, number];
})();

const vertexShader = /* glsl */ `
  varying vec3 vDir;

  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uGalCenter;
  uniform vec3 uGalPole;
  uniform vec3 uGalY;
  uniform vec3 uWarm;
  uniform vec3 uCool;
  uniform float uOpacity;

  varying vec3 vDir;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(hash(i + vec3(0, 0, 0)), hash(i + vec3(1, 0, 0)), f.x),
        mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x),
        f.y
      ),
      mix(
        mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
        mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x),
        f.y
      ),
      f.z
    );
  }

  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);

    float sinB = clamp(dot(d, uGalPole), -1.0, 1.0);
    float b = asin(sinB);
    float cosB = max(cos(b), 0.001);
    float l = atan(dot(d, uGalY) / cosB, dot(d, uGalCenter) / cosB);

    // 银盘半宽：银心附近更宽，边缘更窄；外层再罩一圈很淡的银晕
    float width = 0.105 + 0.055 * (0.5 + 0.5 * cos(l));
    float band = exp(-pow(abs(b) / width, 2.1));
    float halo = exp(-pow(abs(b) / (width * 3.1), 2.0));

    // 银心亮核 + 大尺度星云起伏
    float bulge = exp(-pow(length(vec2(l, b / 0.9)) / 0.58, 2.0));
    float clouds = 0.50 + 0.62 * fbm(d * 6.0);
    float dust = smoothstep(0.48, 0.78, fbm(d * 13.0 + 5.0));
    float rift = 1.0 - 0.62 * dust * exp(-pow(b / 0.05, 2.0));

    // 亮带之外留一层低亮度底光，避免星空背景死黑
    float intensity = (halo * 0.22 + band * (0.58 + 0.90 * bulge)) * clouds * rift;

    vec3 color = mix(uCool, uWarm, clamp(bulge * 1.1, 0.0, 1.0));

    float alpha = clamp(intensity * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(color * alpha, alpha);
  }
`;

export const MilkyWayBand = () => {
  const { geometry, material } = useMemo(() => {
    const geo = new THREE.SphereGeometry(SKY_RADIUS * 0.985, 72, 48);
    const mat = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uGalCenter: { value: new THREE.Vector3(...GAL_CENTER) },
        uGalPole: { value: new THREE.Vector3(...GAL_POLE) },
        uGalY: { value: new THREE.Vector3(...GAL_Y) },
        uWarm: { value: new THREE.Vector3(...BAND.warm) },
        uCool: { value: new THREE.Vector3(...BAND.cool) },
        uOpacity: { value: BAND.opacity },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
    });
    return { geometry: geo, material: mat };
  }, []);

  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  return (
    <mesh
      geometry={geometry}
      material={material}
      position={SUN_POSITION}
      renderOrder={-1}
      frustumCulled={false}
    />
  );
};
