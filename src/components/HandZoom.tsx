import { useEffect, useRef, useCallback, useState, useMemo } from 'react';
// 2026-08 修复：MediaPipe 改为动态 import（懒加载，不拖累首屏主包）
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
type HandLandmarker = import('@mediapipe/tasks-vision').HandLandmarker;
type FilesetResolver = import('@mediapipe/tasks-vision').FilesetResolver;
import { useStarStore } from '../store/starStore';
import {
  classifyHandGesture,
  getPalmCenter,
  getPinchRatio,
  responsiveSmoothingAlpha,
  type HandGestureName,
} from '../utils/handGestures';

// ============================================================
// 参数（P1 优化：降采样+帧跳跃+模型复杂度）
// ============================================================

// 模型读取 480×360，预览仍只画 320×240：兼顾指尖精度与推理延迟。
const CAMERA_WIDTH = 480;
const CAMERA_HEIGHT = 360;
const PREVIEW_WIDTH = 320;
const PREVIEW_HEIGHT = 240;

// 捏合使用相对位移缩放，避免手势刚识别时倍率突然跳到底。
const PINCH_ZOOM_GAIN = 4.8;
const HAND_LOST_GRACE_MS = 280;
const GESTURE_PINCH_CONFIRM_MS = 24;
const GESTURE_OPEN_CONFIRM_MS = 100;
const GESTURE_RELEASE_CONFIRM_MS = 70;

const GESTURE_LABELS: Record<string, string> = {
  none: '◐ 移动旋转',
  pinch: '◍ 捏合缩放',
  openPalm: '◉ 张开手掌',
};

// ============================================================
// 组件
// ============================================================

export const HandZoom = () => {
  const setIsCameraOpen = useStarStore((s) => s.setIsCameraOpen);
  const setHandZoomLevel = useStarStore((s) => s.setHandZoomLevel);
  const handZoomLevel = useStarStore((s) => s.handZoomLevel);
  const handDetected = useStarStore((s) => s.handDetected);
  const setHandDetected = useStarStore((s) => s.setHandDetected);
  const handGesture = useStarStore((s) => s.handGesture);
  const setHandGesture = useStarStore((s) => s.setHandGesture);
  const setHandPosition = useStarStore((s) => s.setHandPosition);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const animFrameRef = useRef<number>(0);
  const lastVideoTime = useRef(-1);
  const streamRef = useRef<MediaStream | null>(null);
  const startedRef = useRef(false);
  const lastGestureRef = useRef<HandGestureName>('none');
  const pendingGestureRef = useRef<HandGestureName>('none');
  const pendingGestureSinceRef = useRef(0);
  const lastSeenAtRef = useRef(0);
  const handConnectedRef = useRef(false);
  const lastPoseAtRef = useRef(0);
  const lastRawHandRef = useRef<{ x: number; y: number } | null>(null);
  const smoothHandRef = useRef<{ x: number; y: number } | null>(null);
  const lastRawPinchRef = useRef<number | null>(null);
  const smoothPinchRef = useRef<number | null>(null);
  const wasPinchingRef = useRef(false);
  const pinchAnchorRatioRef = useRef(0);
  const pinchAnchorZoomRef = useRef(0.5);
  const gestureToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [handZoomDisabled, setHandZoomDisabled] = useState(false);
  // 摄像头检测循环是否真正运行；停止后入口按钮仍需保持可见。
  const [camActive, setCamActive] = useState(false);

  // ============================================================
  // 使用 Vite 的 new URL 机制获取 WASM/模型文件的实际 URL
  // Vite 会在构建时将文件复制到 dist/assets/ 并通过 CDN 提供服务
  // ============================================================

  /** 获取 WASM 文件的基 URL（vision_wasm_internal.js 所在目录） */
  const getWasmBaseUrl = (): string | null => {
    try {
      // Vite 会识别此模式并在构建时解析为正确的 CDN URL
      const wasmJsUrl = new URL('../assets/wasm/vision_wasm_internal.js', import.meta.url).href;
      const lastSlash = wasmJsUrl.lastIndexOf('/');
      return wasmJsUrl.substring(0, lastSlash);
    } catch (e) {
      return null;
    }
  };

  /** 获取模型文件的 URL */
  const getModelUrl = (): string | null => {
    try {
      return new URL('../assets/models/hand_landmarker.task', import.meta.url).href;
    } catch (e) {
      return null;
    }
  };

  // 注意：不再在此引用 .wasm 文件（旧 hack 会生成冗余的 hashed 副本）。
  // WASM 原始文件名副本由 vite.config.ts 的 copyWasmFiles 插件复制到 dist/assets/。

  // ============================================================
  // 初始化 HandLandmarker
  // ============================================================

  const initLandmarker = useCallback(async (): Promise<boolean> => {
    if (landmarkerRef.current) return true;
    if (handZoomDisabled) return false;
    setLoading(true);
    setError('');

    // 懒加载 MediaPipe（首次开启手势时才下载，不拖累首屏）
    let tasksVision: typeof import('@mediapipe/tasks-vision');
    try {
      tasksVision = await import('@mediapipe/tasks-vision');
    } catch (e) {
      console.error('🖐 [HandZoom] MediaPipe 动态加载失败:', e);
      setLoading(false);
      setError('手势引擎加载失败');
      setHandZoomDisabled(true);
      return false;
    }
    const { FilesetResolver: FR, HandLandmarker: HL } = tasksVision;

    // 通过 Vite asset pipeline 获取 WASM 和模型文件 URL
    const builtWasmBase = getWasmBaseUrl();
    const builtModelUrl = getModelUrl();

    // 尝试多个 WASM/模型源组合: Vite 构建输出 → CDN 降级
    const wasmSources: (string | null)[] = [
      builtWasmBase,                                          // Vite 构建输出（CDN 部署）
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm', // CDN 降级
    ];

    const modelSources: (string | null)[] = [
      builtModelUrl,                                          // Vite 构建输出（CDN 部署）
      'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', // 官方 CDN
    ];

    const delegates: Array<'GPU' | 'CPU'> = ['GPU', 'CPU'];
    for (const wasmBase of wasmSources) {
      if (!wasmBase) continue;
      for (const modelPath of modelSources) {
        if (!modelPath) continue;
        for (const delegate of delegates) {
          try {
            setToast(`加载手势模型 (${wasmSources.indexOf(wasmBase) === 0 ? '本地' : 'CDN'} · ${delegate})...`);

            const vision = await FR.forVisionTasks(wasmBase);
            const landmarker = await HL.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: modelPath,
                delegate,
              },
              runningMode: 'VIDEO',
              numHands: 1,
              minHandDetectionConfidence: 0.45,
              minHandPresenceConfidence: 0.45,
              minTrackingConfidence: 0.5,
            });
            landmarkerRef.current = landmarker;
            setLoading(false);
            setToast('');
            return true;
          } catch (e) {
            // GPU 在当前设备不可用时继续降级到 CPU。
          }
        }
      }
    }

    // 所有组合都失败
    setLoading(false);
    setError('手势模型加载失败');
    setHandZoomDisabled(true);
    console.error('🖐 [HandZoom] 所有 WASM/模型源均加载失败 (已降级到触摸手势)');
    return false;
  }, [handZoomDisabled]);

  // ============================================================
  // 开启摄像头（video 已在 DOM 中，直接设 stream）
  // ============================================================

  const startCamera = useCallback(async () => {
    if (startedRef.current || handZoomDisabled) return;
    startedRef.current = true;

    setToast('正在请求摄像头权限...');
    let stream: MediaStream | null = null;

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: CAMERA_WIDTH },
          height: { ideal: CAMERA_HEIGHT },
          frameRate: { ideal: 30, max: 30 },
        },
      });
      streamRef.current = stream;

      // video 元素始终在 DOM 中，直接设置
      const video = videoRef.current;
      if (!video) {
        console.error('🖐 [HandZoom] videoRef 为 null！');
        setError('视频元素未就绪');
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        startedRef.current = false;
        return;
      }

      video.srcObject = stream;

      await video.play();

      const ready = await initLandmarker();
      if (!ready) {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        video.srcObject = null;
        startedRef.current = false;
        return;
      }

      setHandDetected(false);
      setHandGesture('none');
      setIsCameraOpen(true);
      setCamActive(true);
      setToast('');
    } catch (e) {
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (videoRef.current?.srcObject === stream) {
          videoRef.current.srcObject = null;
        }
      }
      startedRef.current = false;
      if (!handZoomDisabled) {
        setError('无法访问摄像头，请检查权限设置');
        setToast('');
      }
      console.error('🖐 [HandZoom] 摄像头开启失败:', e);
    }
  }, [
    initLandmarker,
    setHandDetected,
    setHandGesture,
    setIsCameraOpen,
    handZoomDisabled,
  ]);

  // ============================================================
  // 关闭摄像头
  // ============================================================

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = 0;
    }
    setIsCameraOpen(false);
    setHandDetected(false);
    setHandGesture('none');
    setHandZoomLevel(0.5);
    setCamActive(false);
    startedRef.current = false;
    handConnectedRef.current = false;
    lastSeenAtRef.current = 0;
    lastPoseAtRef.current = 0;
    lastRawHandRef.current = null;
    smoothHandRef.current = null;
    lastRawPinchRef.current = null;
    smoothPinchRef.current = null;
    pendingGestureSinceRef.current = 0;
    lastGestureRef.current = 'none';
    wasPinchingRef.current = false;
    lastVideoTime.current = -1;
    if (gestureToastTimerRef.current) {
      clearTimeout(gestureToastTimerRef.current);
      gestureToastTimerRef.current = null;
    }
    setToast('');
  }, [setIsCameraOpen, setHandDetected, setHandGesture, setHandZoomLevel]);

  /** 绘制手部骨架到 canvas */
  const drawHandLandmarks = (
    ctx: CanvasRenderingContext2D,
    lm: NormalizedLandmark[],
    w: number,
    h: number,
  ) => {
    // 全部关键点
    ctx.fillStyle = 'rgba(100, 200, 255, 0.7)';
    for (const point of lm) {
      const x = (1 - point.x) * w;
      const y = point.y * h;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // 掌心中心是旋转控制的基准点，用准星让用户能直观看到“手停在哪里”。
    const palm = getPalmCenter(lm);
    const palmX = (1 - palm.x) * w;
    const palmY = palm.y * h;
    ctx.strokeStyle = 'rgba(130, 220, 255, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(palmX, palmY, 7, 0, Math.PI * 2);
    ctx.moveTo(palmX - 11, palmY);
    ctx.lineTo(palmX + 11, palmY);
    ctx.moveTo(palmX, palmY - 11);
    ctx.lineTo(palmX, palmY + 11);
    ctx.stroke();

    // 拇指尖 + 食指尖 高亮+连线
    const thumbX = (1 - lm[4].x) * w;
    const thumbY = lm[4].y * h;
    const indexX = (1 - lm[8].x) * w;
    const indexY = lm[8].y * h;

    ctx.strokeStyle = 'rgba(255, 200, 100, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(thumbX, thumbY);
    ctx.lineTo(indexX, indexY);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 200, 100, 1)';
    ctx.beginPath();
    ctx.arc(thumbX, thumbY, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(indexX, indexY, 5, 0, Math.PI * 2);
    ctx.fill();
  };

  // ============================================================
  // 检测循环
  // ============================================================

  const detectLoop = useCallback(() => {
    const video = videoRef.current;
    const landmarker = landmarkerRef.current;
    const canvas = canvasRef.current;

    if (!video || !landmarker || !canvas) {
      animFrameRef.current = requestAnimationFrame(detectLoop);
      return;
    }

    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      animFrameRef.current = requestAnimationFrame(detectLoop);
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      animFrameRef.current = requestAnimationFrame(detectLoop);
      return;
    }

    if (video.currentTime !== lastVideoTime.current) {
      lastVideoTime.current = video.currentTime;

      try {
        const results = landmarker.detectForVideo(video, performance.now());

        // 绘制视频帧（镜像）- 每帧都绘制以保持视觉流畅
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.save();
        ctx.scale(-1, 1);
        ctx.drawImage(video, -canvas.width, 0, canvas.width, canvas.height);
        ctx.restore();

        const now = performance.now();
        if (results && results.landmarks && results.landmarks.length > 0) {
          lastSeenAtRef.current = now;

          if (!handConnectedRef.current) {
            handConnectedRef.current = true;
            setToast('🖐 手势已连接 · 移动旋转 / 捏合缩放');
            if (gestureToastTimerRef.current) clearTimeout(gestureToastTimerRef.current);
            gestureToastTimerRef.current = setTimeout(() => setToast(''), 2500);
          }
          setHandDetected(true);
          const lm = results.landmarks[0];

          // ---- 手势分类（按时间确认，不依赖设备帧率） ----
          const rawGesture = classifyHandGesture(lm, lastGestureRef.current);
          let gesture = lastGestureRef.current;

          if (rawGesture === lastGestureRef.current) {
            pendingGestureRef.current = 'none';
            pendingGestureSinceRef.current = 0;
            gesture = rawGesture;
          } else {
            if (rawGesture !== pendingGestureRef.current) {
              pendingGestureRef.current = rawGesture;
              pendingGestureSinceRef.current = now;
            }

            const confirmMs =
              rawGesture === 'pinch'
                ? GESTURE_PINCH_CONFIRM_MS
                : rawGesture === 'openPalm'
                  ? GESTURE_OPEN_CONFIRM_MS
                  : GESTURE_RELEASE_CONFIRM_MS;

            if (now - pendingGestureSinceRef.current >= confirmMs) {
              gesture = rawGesture;
              pendingGestureRef.current = 'none';
              pendingGestureSinceRef.current = 0;
            }
          }

          // 手势变化：主屏明确反馈当前手势（界定交互状态）
          if (gesture !== lastGestureRef.current) {
            lastGestureRef.current = gesture;
            setHandGesture(gesture);
            if (gesture !== 'none') {
              setToast(`手势识别：${GESTURE_LABELS[gesture] || gesture}`);
              // 2s 后若无新手势自动清除提示
              if (gestureToastTimerRef.current) clearTimeout(gestureToastTimerRef.current);
              gestureToastTimerRef.current = setTimeout(() => setToast(''), 2000);
            }
          }

          // ---- 掌心位置追踪：快速移动高响应，静止时抑制抖动 ----
          const palm = getPalmCenter(lm);
          const rawHand = { x: 1 - palm.x, y: palm.y };
          const elapsedMs =
            lastPoseAtRef.current === 0 ? 0 : now - lastPoseAtRef.current;

          if (!smoothHandRef.current || !lastRawHandRef.current || elapsedMs > 220) {
            smoothHandRef.current = rawHand;
          } else {
            const movement = Math.hypot(
              rawHand.x - lastRawHandRef.current.x,
              rawHand.y - lastRawHandRef.current.y,
            );
            const alpha = responsiveSmoothingAlpha(movement, elapsedMs);
            smoothHandRef.current = {
              x: smoothHandRef.current.x + (rawHand.x - smoothHandRef.current.x) * alpha,
              y: smoothHandRef.current.y + (rawHand.y - smoothHandRef.current.y) * alpha,
            };
          }

          setHandPosition(smoothHandRef.current.x, smoothHandRef.current.y);
          lastRawHandRef.current = rawHand;

          // ---- 捏合比例也做自适应滤波：慢动作精细，快动作不拖尾 ----
          const rawPinch = getPinchRatio(lm);
          if (
            smoothPinchRef.current === null ||
            lastRawPinchRef.current === null ||
            elapsedMs > 220
          ) {
            smoothPinchRef.current = rawPinch;
          } else {
            const pinchMovement = Math.abs(rawPinch - lastRawPinchRef.current);
            const alpha = responsiveSmoothingAlpha(pinchMovement, elapsedMs, 0.4, 0.94);
            smoothPinchRef.current += (rawPinch - smoothPinchRef.current) * alpha;
          }
          lastRawPinchRef.current = rawPinch;
          lastPoseAtRef.current = now;

          // ---- 绘制 ----
          drawHandLandmarks(
            ctx,
            lm,
            PREVIEW_WIDTH,
            PREVIEW_HEIGHT,
          );

          // ---- 相对捏合缩放：保留进入手势时的基准，不会突然缩放到底 ----
          if (gesture === 'pinch') {
            const store = useStarStore.getState();
            if (!wasPinchingRef.current) {
              pinchAnchorRatioRef.current = smoothPinchRef.current;
              pinchAnchorZoomRef.current = store.handZoomLevel;
              wasPinchingRef.current = true;
            }

            const pinchDelta =
              (smoothPinchRef.current - pinchAnchorRatioRef.current) *
              PINCH_ZOOM_GAIN;
            const nextZoom = Math.max(
              0,
              Math.min(1, pinchAnchorZoomRef.current + pinchDelta),
            );
            setHandZoomLevel(nextZoom);
          } else {
            wasPinchingRef.current = false;
          }
        } else if (
          lastSeenAtRef.current > 0 &&
          now - lastSeenAtRef.current >= HAND_LOST_GRACE_MS
        ) {
          // 允许短暂漏检，避免一帧没认出就中断旋转或闪出“手势断开”。
          lastSeenAtRef.current = 0;
          handConnectedRef.current = false;
          lastPoseAtRef.current = 0;
          lastRawHandRef.current = null;
          smoothHandRef.current = null;
          lastRawPinchRef.current = null;
          smoothPinchRef.current = null;
          pendingGestureRef.current = 'none';
          pendingGestureSinceRef.current = 0;
          wasPinchingRef.current = false;
          setHandDetected(false);
          setHandGesture('none');
          lastGestureRef.current = 'none';
          setToast('手势已断开 · 可用触摸或鼠标操作');
          if (gestureToastTimerRef.current) clearTimeout(gestureToastTimerRef.current);
          gestureToastTimerRef.current = setTimeout(() => setToast(''), 2000);
        }
      } catch (e) {
        // 单帧推理失败不应终止持续检测，下一帧会继续尝试。
      }
    }

    animFrameRef.current = requestAnimationFrame(detectLoop);
  }, [
    setHandDetected,
    setHandGesture,
    setHandPosition,
    setHandZoomLevel,
  ]);

  // ============================================================
  // 启动 / 停止检测循环
  // ============================================================

  useEffect(() => {
    if (camActive && landmarkerRef.current) {
      animFrameRef.current = requestAnimationFrame(detectLoop);
    }
    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = 0;
      }
    };
  }, [camActive, detectLoop]);

  // ============================================================
  // 摄像头启动（隐私修复：不再自动开启，需用户点击右下角 🖐 按钮显式授权）
  // ============================================================
  // 原实现会在页面加载 1.2s 后自动 getUserMedia，现移除；用户点击按钮后才请求权限。

  // ============================================================
  // 组件卸载清理
  // ============================================================

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
      }
      if (gestureToastTimerRef.current) {
        clearTimeout(gestureToastTimerRef.current);
      }
      // 释放 MediaPipe 的 WASM/GPU 资源（close 后不可复用，卸载即终点）
      landmarkerRef.current?.close();
      landmarkerRef.current = null;
    };
  }, []);

  // ============================================================
  // 截图
  // ============================================================

  const handleCapture = useCallback(() => {
    const glCanvas = document.querySelector('canvas:not(.hand-zoom-canvas)') as HTMLCanvasElement;
    if (!glCanvas) return;
    const dataURL = glCanvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = `星穹邮局_${new Date().toISOString().slice(0, 10)}.png`;
    link.href = dataURL;
    link.click();
  }, []);

  // ============================================================
  // 渲染
  // ============================================================

  // 如果已被禁用（MediaPipe加载失败），不渲染任何内容
  if (handZoomDisabled) {
    return null;
  }

  return (
    <>
      {/* Toast 提示 */}
      {toast && (
        <div
          style={{
            position: 'absolute',
            top: '80px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(10, 16, 32, 0.9)',
            border: '1px solid rgba(100, 140, 200, 0.3)',
            borderRadius: '12px',
            padding: '12px 24px',
            color: '#c8d8ec',
            fontSize: '14px',
            zIndex: 70,
            backdropFilter: 'blur(12px)',
            animation: 'slideUp 0.3s ease-out',
          }}
        >
          {toast}
        </div>
      )}

      {/* video 始终在 DOM 中，确保 ref 有效 */}
      <video
        ref={videoRef}
        width={CAMERA_WIDTH}
        height={CAMERA_HEIGHT}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '1px',
          height: '1px',
          opacity: 0,
          pointerEvents: 'none',
        }}
        playsInline
        muted
      />

      {/* 摄像头预览覆盖层（仅摄像头手势实际开启后显示） */}
      {camActive && (
        <div
          className="hand-zoom-overlay"
          style={{
            position: 'absolute',
            bottom: '16px',
            right: '16px',
            width: '160px',
            height: '120px',
            borderRadius: '12px',
            border: `2px solid ${handDetected ? (handGesture === 'pinch' ? 'rgba(255,200,100,0.9)' : handGesture === 'openPalm' ? 'rgba(120,255,180,0.9)' : 'rgba(130,200,255,0.8)') : 'rgba(100,140,200,0.2)'}`,
            overflow: 'hidden',
            zIndex: 55,
            background: '#000',
            boxShadow: handDetected
              ? '0 8px 32px rgba(0,0,0,0.5), 0 0 18px rgba(130,200,255,0.35)'
              : '0 8px 32px rgba(0,0,0,0.5)',
            transition: 'border-color 0.15s, box-shadow 0.15s',
            animation: handDetected ? 'handBorderPulse 1.6s ease-in-out infinite' : undefined,
          }}
        >
          <canvas
            ref={canvasRef}
            className="hand-zoom-canvas"
            width={PREVIEW_WIDTH}
            height={PREVIEW_HEIGHT}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />

          {/* 加载 / 错误 */}
          {(loading || error) && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(0,0,0,0.7)',
                color: error ? '#ff6b6b' : '#8ea4c4',
                fontSize: '11px',
                textAlign: 'center',
                padding: '6px',
              }}
            >
              {loading ? '加载手势模型...' : error}
            </div>
          )}

          {/* 缩放指示条 */}
          <div
            style={{
              position: 'absolute',
              bottom: '4px',
              left: '6px',
              right: '6px',
              height: '2px',
              borderRadius: '1px',
              background: 'rgba(255,255,255,0.1)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${handZoomLevel * 100}%`,
                borderRadius: '1px',
                background: handDetected
                  ? 'linear-gradient(90deg, #4a90d9, #82c8ff)'
                  : 'rgba(255,255,255,0.2)',
                transition: 'width 0.15s ease-out',
              }}
            />
          </div>

          {/* 手势名称 */}
          <div
            style={{
              position: 'absolute',
              top: '4px',
              left: '6px',
              fontSize: '11px',
              fontWeight: 600,
              color: handDetected ? (handGesture === 'pinch' ? '#ffc878' : handGesture === 'openPalm' ? '#8affc0' : '#9ad0ff') : '#5a7090',
              background: 'rgba(0,0,0,0.6)',
              padding: '2px 8px',
              borderRadius: '5px',
              backdropFilter: 'blur(4px)',
              maxWidth: '110px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              letterSpacing: '0.5px',
            }}
          >
            {!handDetected
              ? '◌ 等待手势'
              : handGesture === 'pinch'
                ? '◍ 捏合缩放'
                : handGesture === 'openPalm'
                  ? '◉ 张开=退出'
                  : '◐ 移动旋转'}
          </div>

          {/* 手势提示 */}
          {!handDetected && (
            <div
              style={{
                position: 'absolute',
                bottom: '22px',
                left: '4px',
                right: '4px',
                fontSize: '7px',
                color: 'rgba(255,255,255,0.25)',
                textAlign: 'center',
                lineHeight: 1.5,
              }}
            >
              伸手抓星 · 捏合缩放 · 移动旋转
            </div>
          )}

          {/* 关闭按钮 */}
          <button
            onClick={stopCamera}
            title="关闭手势"
            style={{
              position: 'absolute',
              top: '4px',
              right: '28px',
              width: '22px',
              height: '22px',
              borderRadius: '6px',
              border: '1px solid rgba(255,255,255,0.15)',
              background: 'rgba(0,0,0,0.5)',
              color: '#c8d8ec',
              fontSize: '11px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backdropFilter: 'blur(4px)',
            }}
          >
            ✕
          </button>

          {/* 截图按钮 */}
          <button
            onClick={handleCapture}
            title="截取星空"
            style={{
              position: 'absolute',
              top: '4px',
              right: '4px',
              width: '22px',
              height: '22px',
              borderRadius: '6px',
              border: '1px solid rgba(255,255,255,0.15)',
              background: 'rgba(0,0,0,0.5)',
              color: '#c8d8ec',
              fontSize: '11px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backdropFilter: 'blur(4px)',
            }}
          >
            ◫
          </button>
        </div>
      )}

      {/* 摄像头关闭时 → 重新打开按钮（保持可见：摄像头手势的入口） */}
      {!camActive && !handZoomDisabled && (
        <button
          onClick={startCamera}
          title="重新打开手势交互"
          style={{
            position: 'absolute',
            bottom: '16px',
            right: '16px',
            width: '44px',
            height: '44px',
            borderRadius: '14px',
            border: '1px solid rgba(188, 202, 244, 0.26)',
            background: 'rgba(8, 10, 19, 0.72)',
            color: '#a6adc6',
            fontSize: '17px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backdropFilter: 'blur(26px) saturate(135%)',
            zIndex: 55,
            transition: 'all 0.3s',
            boxShadow: '0 12px 40px rgba(0,0,0,0.45)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = 'rgba(188, 202, 244, 0.5)';
            e.currentTarget.style.color = '#eef0f8';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = 'rgba(188, 202, 244, 0.26)';
            e.currentTarget.style.color = '#a6adc6';
          }}
        >
          ◎
        </button>
      )}
    </>
  );
};
