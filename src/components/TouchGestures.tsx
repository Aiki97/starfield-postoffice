import { useEffect, useRef } from 'react';
import { useStarStore } from '../store/starStore';

/**
 * TouchGestures — 纯原生触摸手势识别组件
 * 
 * 替代 MediaPipe HandLandmarker，不再需要摄像头/WASM/CDN/模型文件。
 * 在灵光平台上不会触发 [block-fetch] 错误。
 * 
 * 手势映射：
 *   - 单指滑动 → 旋转视角（更新 handPositionX/Y）
 *   - 双指捏合 → 缩放远近（更新 handZoomLevel）
 *   - 聚焦模式下长按 0.8s → 退出聚焦模式（相当于 openPalm）
 *   - 聚焦模式下快速点击 → 抓取星星内容（相当于 pinch）
 */

const LONG_PRESS_MS = 800;
const QUICK_TAP_MS = 300;
const TAP_MOVE_TOLERANCE_PX = 6;

export const TouchGestures = () => {
  const setHandZoomLevel = useStarStore((s) => s.setHandZoomLevel);
  const setHandDetected = useStarStore((s) => s.setHandDetected);
  const setHandGesture = useStarStore((s) => s.setHandGesture);
  const setHandPosition = useStarStore((s) => s.setHandPosition);

  // refs for gesture state (avoid stale closure)
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const initialPinchDistRef = useRef(0);
  const initialZoomRef = useRef(0.5);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchMovedRef = useRef(false);
  const gestureSetRef = useRef(false); // prevent multiple gesture sets in one interaction
  const activeRef = useRef(false);

  /** 双指距离 */
  const getPinchDistance = (touches: TouchList): number => {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  /** 清除长按计时器 */
  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchStart = (e: TouchEvent) => {
    // 摄像头手势开启时，触摸交给相机自己的 Pointer Events 处理，避免双通道重复输入。
    if (useStarStore.getState().isCameraOpen) return;
    if (
      !(e.target instanceof HTMLCanvasElement) ||
      e.target.classList.contains('hand-zoom-canvas')
    ) {
      return;
    }

    const touches = e.touches;
    activeRef.current = true;
    touchMovedRef.current = false;
    gestureSetRef.current = false;

    if (touches.length === 1) {
      // 单指：记录起始位置，启动长按计时器
      touchStartRef.current = {
        x: touches[0].clientX,
        y: touches[0].clientY,
        time: Date.now(),
      };
      initialPinchDistRef.current = 0;
      setHandDetected(true);
      setHandGesture('none');

      const starFocusMode = useStarStore.getState().starFocusMode;

      // 聚焦模式下启动长按计时器
      if (starFocusMode) {
        longPressTimerRef.current = setTimeout(() => {
          if (!touchMovedRef.current) {
            gestureSetRef.current = true;
            setHandGesture('openPalm');
          }
        }, LONG_PRESS_MS);
      }
    } else if (touches.length === 2) {
      // 双指：记录初始距离
      initialPinchDistRef.current = getPinchDistance(touches);
      initialZoomRef.current = useStarStore.getState().handZoomLevel;
      setHandDetected(true);
      setHandGesture('pinch');
      gestureSetRef.current = true;
      clearLongPress();
    }
  };

  const handleTouchMove = (e: TouchEvent) => {
    if (!activeRef.current) return;
    const touches = e.touches;

    if (touches.length === 1 && initialPinchDistRef.current === 0) {
      // 单指移动 → 旋转视角
      if (!touchStartRef.current) return;
      const dx = touches[0].clientX - touchStartRef.current.x;
      const dy = touches[0].clientY - touchStartRef.current.y;
      if (
        Math.hypot(dx, dy) > TAP_MOVE_TOLERANCE_PX &&
        !touchMovedRef.current
      ) {
        touchMovedRef.current = true;
        clearLongPress();
      }
      if (
        touchMovedRef.current &&
        e.target instanceof HTMLCanvasElement &&
        e.cancelable
      ) {
        e.preventDefault();
      }
      setHandPosition(0.5 + dx / window.innerWidth, 0.5 + dy / window.innerHeight);
    } else if (touches.length === 2) {
      touchMovedRef.current = true;
      clearLongPress();
      if (e.target instanceof HTMLCanvasElement && e.cancelable) {
        e.preventDefault();
      }
      // 双指捏合 → 缩放
      if (initialPinchDistRef.current > 0) {
        const currentDist = getPinchDistance(touches);
        const ratio = currentDist / initialPinchDistRef.current;
        const newZoom = Math.max(0, Math.min(1, initialZoomRef.current * ratio));
        setHandZoomLevel(newZoom);
      }
    }
  };

  const handleTouchEnd = (e: TouchEvent) => {
    if (!activeRef.current) return;
    const remainingTouches = e.touches.length;

    if (remainingTouches === 0) {
      activeRef.current = false;
      const starFocusMode = useStarStore.getState().starFocusMode;
      // 松手立即把转向速度归零，避免抬手后仍旋转半拍。
      setHandPosition(0.5, 0.5);

      // 聚焦模式下：快速点击 → 模拟 pinch 抓取星星
      if (
        starFocusMode &&
        touchStartRef.current &&
        !touchMovedRef.current &&
        !gestureSetRef.current
      ) {
        const duration = Date.now() - touchStartRef.current.time;
        if (duration < QUICK_TAP_MS) {
          setHandGesture('pinch');
          // 短暂保持 pinch 状态供 CameraFlyToStar 检测
          setTimeout(() => {
            const currentGesture = useStarStore.getState().handGesture;
            if (currentGesture === 'pinch') {
              setHandGesture('none');
            }
          }, 150);
        }
      }

      // 重置状态
      setTimeout(() => {
        setHandDetected(false);
        if (!starFocusMode) {
          setHandGesture('none');
        }
      }, 50);
      touchStartRef.current = null;
      initialPinchDistRef.current = 0;
      clearLongPress();
    } else if (remainingTouches === 1) {
      // 从双指变回单指
      initialPinchDistRef.current = 0;
      setHandGesture('none');
      gestureSetRef.current = false;
      touchStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        time: Date.now(),
      };
      clearLongPress();
    }
  };

  useEffect(() => {
    // 说明：不再抢占 isCameraOpen 全局开关——CameraFlyToStar 已常驻监听手势状态，
    // 这里与 HandZoom.stopCamera 各自独立，避免互相争抢导致触摸旋转失效

    // 挂载事件（使用 capture phase 确保优先捕获）
    document.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true });
    document.addEventListener('touchmove', handleTouchMove, { passive: false, capture: true });
    document.addEventListener('touchend', handleTouchEnd, { capture: true });
    document.addEventListener('touchcancel', handleTouchEnd, { capture: true });

    return () => {
      document.removeEventListener('touchstart', handleTouchStart, { capture: true });
      document.removeEventListener('touchmove', handleTouchMove, { capture: true });
      document.removeEventListener('touchend', handleTouchEnd, { capture: true });
      document.removeEventListener('touchcancel', handleTouchEnd, { capture: true });
      clearLongPress();
    };
  }, []);

  return null;
};
