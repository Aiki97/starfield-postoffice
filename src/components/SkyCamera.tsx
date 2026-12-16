/**
 * 天球视角相机
 *
 * 相机固定在天球球心（太阳位置），只做三件事：
 * - 拖拽：改变 yaw / pitch（像抬头看天，而不是绕着一个目标转）
 * - 滚轮 / 双指捏合：改变视场角，放大后暗星逐颗浮现
 * - 收到 cameraTarget：平滑转向目标方向并轻微收窄视场
 *
 * 与银河视角的 OrbitControls 互斥，同一时间只挂载一个。
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useStarStore } from '../store/starStore';
import {
  SUN_POSITION,
  SKY_DEFAULT_ANGLES,
  SKY_DEFAULT_FOV,
  SKY_MIN_FOV,
  SKY_MAX_FOV,
  SKY_PITCH_LIMIT,
  shortestAngleDelta,
  skyLookAngles,
} from '../utils/skyProjection';
import { orientSkyPoint, skyOrientationBasis } from '../utils/skyOrientation';

/** 拖拽灵敏度：rad / px（约 0.18°/px） */
const ROT_SPEED = 0.0032;
/** 目标恒星/星座时的视场角 */
const FOCUS_FOV = 36;
/** 时刻天球入口的视场角：留住星座参照，而不是只盯一颗星 */
const EPOCH_FOCUS_FOV = 55;
/** 滚轮缩放速度 */
const WHEEL_SPEED = 0.0015;
/** 手部相对位移增益：手掌横移约半屏，镜头转约 70° */
const HAND_YAW_GAIN = 2.5;
const HAND_PITCH_GAIN = 3.1;
/** 掌心静止时的死区，过滤追踪器的亚像素抖动 */
const HAND_DEAD_ZONE = 0.0012;
const DIRECT_INTERACTION_BOOST_MS = 140;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** 记住离开天球时的视角，切回银河再回来不会重置到默认方向 */
const skyViewMemory = {
  yaw: SKY_DEFAULT_ANGLES.yaw,
  pitch: SKY_DEFAULT_ANGLES.pitch,
  fov: SKY_DEFAULT_FOV,
};

export const SkyCamera = () => {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const cameraTarget = useStarStore((s) => s.cameraTarget);
  const skyEpoch = useStarStore((s) => s.skyEpoch);
  const flightTarget = useStarStore((s) => s.flightTarget);
  const setFlightTarget = useStarStore((s) => s.setFlightTarget);
  /** 飞行落地后的机位，避免清除目标后弹回球心 */
  const settlePos = useRef<[number, number, number] | null>(null);
  const isCameraOpen = useStarStore((s) => s.isCameraOpen);
  const handDetected = useStarStore((s) => s.handDetected);
  const handGesture = useStarStore((s) => s.handGesture);
  const handPositionX = useStarStore((s) => s.handPositionX);
  const handPositionY = useStarStore((s) => s.handPositionY);
  const handZoomLevel = useStarStore((s) => s.handZoomLevel);

  const yaw = useRef(skyViewMemory.yaw);
  const pitch = useRef(skyViewMemory.pitch);
  const targetYaw = useRef(skyViewMemory.yaw);
  const targetPitch = useRef(skyViewMemory.pitch);
  const fov = useRef(skyViewMemory.fov);
  const targetFov = useRef(skyViewMemory.fov);
  const moving = useRef(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const lastPointer = useRef({ x: 0, y: 0 });
  const lastPinch = useRef(0);
  const dragDistance = useRef(0);
  const lastAppliedFov = useRef(skyViewMemory.fov);
  const pointerActive = useRef(false);
  const interactionBoostUntil = useRef(0);
  const previousHandPosition = useRef<{ x: number; y: number } | null>(null);
  const previousPinchZoom = useRef<number | null>(null);

  // 进入天球：相机落到球心，恢复到上次离开时的朝向
  useLayoutEffect(() => {
    camera.position.set(SUN_POSITION[0], SUN_POSITION[1], SUN_POSITION[2]);
    camera.fov = fov.current;
    camera.near = 1;
    camera.far = 2000;
    camera.updateProjectionMatrix();
    camera.rotation.set(pitch.current, yaw.current, 0, 'YXZ');
    camera.updateMatrixWorld();
  }, [camera]);

  // 指针交互：单指/鼠标拖拽转向，双指捏合缩放
  useEffect(() => {
    const el = gl.domElement;
    const previousTouchAction = el.style.touchAction;
    el.style.touchAction = 'none';

    const distanceOf = (): number => {
      const list = [...pointers.current.values()];
      if (list.length < 2) return 0;
      return Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y);
    };

    const cancelFlight = () => {
      if (useStarStore.getState().cameraTarget) {
        useStarStore.getState().setCameraTarget(null);
      }
      moving.current = false;
      interactionBoostUntil.current = performance.now() + DIRECT_INTERACTION_BOOST_MS;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      el.setPointerCapture?.(e.pointerId);
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.current.size === 1) {
        lastPointer.current = { x: e.clientX, y: e.clientY };
        dragDistance.current = 0;
        pointerActive.current = true;
        cancelFlight();
      } else if (pointers.current.size === 2) {
        lastPinch.current = distanceOf();
        interactionBoostUntil.current = performance.now() + DIRECT_INTERACTION_BOOST_MS;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.current.size >= 2) {
        const dist = distanceOf();
        if (lastPinch.current > 0 && dist > 0) {
          targetFov.current = clamp(
            targetFov.current * (lastPinch.current / dist),
            SKY_MIN_FOV,
            SKY_MAX_FOV,
          );
        }
        lastPinch.current = dist;
        interactionBoostUntil.current = performance.now() + DIRECT_INTERACTION_BOOST_MS;
        return;
      }

      const dx = e.clientX - lastPointer.current.x;
      const dy = e.clientY - lastPointer.current.y;
      lastPointer.current = { x: e.clientX, y: e.clientY };
      dragDistance.current += Math.hypot(dx, dy);
      if (dragDistance.current < 2) return;
      interactionBoostUntil.current = performance.now() + DIRECT_INTERACTION_BOOST_MS;

      // 抓取天空：向右拖，星空跟着往右走（相机向左转）
      targetYaw.current += dx * ROT_SPEED;
      targetPitch.current = clamp(
        targetPitch.current + dy * ROT_SPEED,
        -SKY_PITCH_LIMIT,
        SKY_PITCH_LIMIT,
      );
    };

    const endPointer = (e: PointerEvent) => {
      pointers.current.delete(e.pointerId);
      if (pointers.current.size < 2) lastPinch.current = 0;
      if (pointers.current.size === 0) {
        dragDistance.current = 0;
        pointerActive.current = false;
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelFlight();
      targetFov.current = clamp(
        targetFov.current * Math.exp(e.deltaY * WHEEL_SPEED),
        SKY_MIN_FOV,
        SKY_MAX_FOV,
      );
    };

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', endPointer);
    el.addEventListener('pointercancel', endPointer);
    el.addEventListener('lostpointercapture', endPointer);
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', endPointer);
      el.removeEventListener('pointercancel', endPointer);
      el.removeEventListener('lostpointercapture', endPointer);
      el.removeEventListener('wheel', onWheel);
      el.style.touchAction = previousTouchAction;
      pointers.current.clear();
    };
  }, [gl]);

  // 进入/退出「时刻天球」：退出时回到默认猎户座视角；
  // 进入时先看向南方天空，若同时有 cameraTarget，下面的 effect 会覆盖它
  useEffect(() => {
    if (!skyEpoch) {
      targetYaw.current = yaw.current + shortestAngleDelta(yaw.current, SKY_DEFAULT_ANGLES.yaw);
      targetPitch.current = SKY_DEFAULT_ANGLES.pitch;
      targetFov.current = SKY_DEFAULT_FOV;
    } else {
      targetYaw.current = yaw.current + shortestAngleDelta(yaw.current, 0);
      targetPitch.current = 30 * (Math.PI / 180);
      targetFov.current = 55;
    }
    moving.current = true;
  }, [skyEpoch]);

  // cameraTarget：转向目标方向（恒星、星座、信件里的星）
  useEffect(() => {
    if (!cameraTarget) return;
    // 时刻天球下目标要先旋转到地平坐标，否则镜头会偏到另一个方向
    const point = skyEpoch
      ? orientSkyPoint(cameraTarget, skyOrientationBasis(skyEpoch))
      : cameraTarget;
    const angles = skyLookAngles(point);
    targetYaw.current = yaw.current + shortestAngleDelta(yaw.current, angles.yaw);
    targetPitch.current = clamp(angles.pitch, -SKY_PITCH_LIMIT, SKY_PITCH_LIMIT);
    targetFov.current = skyEpoch ? EPOCH_FOCUS_FOV : FOCUS_FOV;
    moving.current = true;
  }, [cameraTarget, skyEpoch]);

  useFrame((_, delta) => {
    const now = performance.now();
    const cameraHandActive = isCameraOpen && handDetected;

    // 摄像头手势使用“掌心相对位移”，手停住时不会继续漂移。
    if (cameraHandActive) {
      if (handGesture === 'none') {
        if (!previousHandPosition.current) {
          previousHandPosition.current = { x: handPositionX, y: handPositionY };
        } else {
          const dx = clamp(
            handPositionX - previousHandPosition.current.x,
            -0.08,
            0.08,
          );
          const dy = clamp(
            handPositionY - previousHandPosition.current.y,
            -0.08,
            0.08,
          );
          const filteredDx = Math.abs(dx) > HAND_DEAD_ZONE ? dx : 0;
          const filteredDy = Math.abs(dy) > HAND_DEAD_ZONE ? dy : 0;

          if (filteredDx !== 0 || filteredDy !== 0) {
            if (useStarStore.getState().cameraTarget) {
              useStarStore.getState().setCameraTarget(null);
            }
            targetYaw.current += filteredDx * HAND_YAW_GAIN;
            targetPitch.current = clamp(
              targetPitch.current + filteredDy * HAND_PITCH_GAIN,
              -SKY_PITCH_LIMIT,
              SKY_PITCH_LIMIT,
            );
            moving.current = false;
            interactionBoostUntil.current = now + DIRECT_INTERACTION_BOOST_MS;
            // 只有真正应用了位移才推进锚点，低于死区的精细移动可以累积。
            previousHandPosition.current = { x: handPositionX, y: handPositionY };
          }
        }
      } else {
        previousHandPosition.current = null;
      }

      if (handGesture === 'pinch') {
        if (previousPinchZoom.current === null) {
          previousPinchZoom.current = handZoomLevel;
        } else {
          const zoomDelta = handZoomLevel - previousPinchZoom.current;
          if (Math.abs(zoomDelta) > 0.0005) {
            targetFov.current = clamp(
              targetFov.current -
                zoomDelta * (SKY_MAX_FOV - SKY_MIN_FOV),
              SKY_MIN_FOV,
              SKY_MAX_FOV,
            );
          }
          previousPinchZoom.current = handZoomLevel;
        }
        interactionBoostUntil.current = now + DIRECT_INTERACTION_BOOST_MS;
      } else {
        previousPinchZoom.current = null;
      }
    } else {
      previousHandPosition.current = null;
      previousPinchZoom.current = null;
    }

    const directInteraction =
      pointerActive.current ||
      (cameraHandActive && handGesture !== 'openPalm') ||
      now < interactionBoostUntil.current;
    // 拖拽/掌心控制用更高收敛速度；镜头飞行仍保留柔和的缓动。
    const rotK = 1 - Math.exp(-delta * (directInteraction ? 28 : 7));
    const fovK = 1 - Math.exp(-delta * (directInteraction ? 20 : 6));

    yaw.current += shortestAngleDelta(yaw.current, targetYaw.current) * rotK;
    pitch.current += (targetPitch.current - pitch.current) * rotK;
    fov.current += (targetFov.current - fov.current) * fovK;

    if (flightTarget) {
      const k = 1 - Math.exp(-delta * 2.2);
      camera.position.set(
        camera.position.x + (flightTarget[0] - camera.position.x) * k,
        camera.position.y + (flightTarget[1] - camera.position.y) * k,
        camera.position.z + (flightTarget[2] - camera.position.z) * k,
      );
      if (
        Math.hypot(
          camera.position.x - flightTarget[0],
          camera.position.y - flightTarget[1],
          camera.position.z - flightTarget[2],
        ) < 2
      ) {
        settlePos.current = [camera.position.x, camera.position.y, camera.position.z];
        setFlightTarget(null);
      }
    } else {
      const p = settlePos.current;
      camera.position.set(p ? p[0] : SUN_POSITION[0], p ? p[1] : SUN_POSITION[1], p ? p[2] : SUN_POSITION[2]);
    }
    camera.rotation.set(pitch.current, yaw.current, 0, 'YXZ');

    if (Math.abs(fov.current - lastAppliedFov.current) > 0.001) {
      camera.fov = fov.current;
      camera.updateProjectionMatrix();
      lastAppliedFov.current = fov.current;
    }

    if (moving.current) {
      const dYaw = Math.abs(shortestAngleDelta(yaw.current, targetYaw.current));
      const dPitch = Math.abs(targetPitch.current - pitch.current);
      const dFov = Math.abs(targetFov.current - fov.current);
      if (dYaw < 0.002 && dPitch < 0.002 && dFov < 0.05) {
        moving.current = false;
        useStarStore.getState().setCameraTarget(null);
      }
    }

    skyViewMemory.yaw = yaw.current;
    skyViewMemory.pitch = pitch.current;
    skyViewMemory.fov = fov.current;
  });

  return null;
};
