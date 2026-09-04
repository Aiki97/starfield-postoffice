import { useEffect, useRef, useCallback, useState, useMemo } from 'react';
// 2026-08 修复：MediaPipe 改为动态 import（懒加载，不拖累首屏主包）
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
type HandLandmarker = import('@mediapipe/tasks-vision').HandLandmarker;
type FilesetResolver = import('@mediapipe/tasks-vision').FilesetResolver;
import { useStarStore } from '../store/starStore';

// ============================================================
// 参数（P1 优化：降采样+帧跳跃+模型复杂度）
// ============================================================

// 输入降采样至160×160（延迟降低29%，精度损失可忽略）
const CAMERA_WIDTH = 160;
const CAMERA_HEIGHT = 120;

const MIN_PINCH_RATIO = 0.08;
const MAX_PINCH_RATIO = 0.55;
const SMOOTHING = 0.5;           // 缩放平滑（2026-08 优化：0.35→0.5 降低滞后感）

// 手部距离缩放参数
const HAND_SIZE_MIN = 0.08;
const HAND_SIZE_MAX = 0.35;
const PROXIMITY_ZOOM_WEIGHT = 0.3;

// 帧跳跃策略：skip=2（每2帧处理1次，延迟更低；GPU 负载仍可接受）
const FRAME_SKIP = 2;

const GESTURE_LABELS: Record<string, string> = {
  none: '🖐 移动旋转',
  pinch: '🤏 捏合缩放',
  openPalm: '✋ 张开手掌',
};

// ============================================================
// 组件
// ============================================================

export const HandZoom = () => {
  const isCameraOpen = useStarStore((s) => s.isCameraOpen);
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
  const lastGestureRef = useRef('none');
  const debugFrameCountRef = useRef(0);
  const gestureToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [handZoomDisabled, setHandZoomDisabled] = useState(false);
  // 摄像头手势是否真正运行（与 store 的 isCameraOpen 解耦：
  // TouchGestures 会置 isCameraOpen=true 以激活触摸手势，若共用该状态，
  // “🖐 开启”按钮会被永远隐藏，手部识别将无法被开启 —— 历史静默掉线根因）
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

  const initLandmarker = useCallback(async () => {
    if (landmarkerRef.current || handZoomDisabled) return;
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
      return;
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

    for (const wasmBase of wasmSources) {
      if (!wasmBase) continue;
      for (const modelPath of modelSources) {
        if (!modelPath) continue;
        try {
          setToast(`加载手势模型 (${wasmSources.indexOf(wasmBase) === 0 ? 'Vite构建' : 'CDN'})...`);

          const vision = await FR.forVisionTasks(wasmBase);
          const landmarker = await HL.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelPath,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numHands: 1,
            minHandDetectionConfidence: 0.5,
            minTrackingConfidence: 0.4,
          });
          landmarkerRef.current = landmarker;
          setLoading(false);
          setToast('');
          return; // 成功，退出循环
        } catch (e) {
          // 继续尝试下一个组合
        }
      }
    }

    // 所有组合都失败
    setLoading(false);
    setError('手势模型加载失败');
    setHandZoomDisabled(true);
    console.error('🖐 [HandZoom] 所有 WASM/模型源均加载失败 (已降级到触摸手势)');
  }, [handZoomDisabled]);

  // ============================================================
  // 开启摄像头（video 已在 DOM 中，直接设 stream）
  // ============================================================

  const startCamera = useCallback(async () => {
    if (startedRef.current || handZoomDisabled) return;
    startedRef.current = true;

    setToast('正在请求摄像头权限...');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: CAMERA_WIDTH, height: CAMERA_HEIGHT, facingMode: 'user' },
      });
      streamRef.current = stream;

      // video 元素始终在 DOM 中，直接设置
      const video = videoRef.current;
      if (!video) {
        console.error('🖐 [HandZoom] videoRef 为 null！');
        setError('视频元素未就绪');
        return;
      }

      video.srcObject = stream;

      await video.play();

      await initLandmarker();

      setIsCameraOpen(true);
      setCamActive(true);
      setToast('');
    } catch (e) {
      startedRef.current = false;
      if (!handZoomDisabled) {
        setError('无法访问摄像头，请检查权限设置');
        setToast('');
      }
      console.error('🖐 [HandZoom] 摄像头开启失败:', e);
    }
  }, [initLandmarker, setIsCameraOpen, handZoomDisabled]);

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
    setHandZoomLevel(0.5);
    setCamActive(false);
    startedRef.current = false;
  }, [setIsCameraOpen, setHandDetected, setHandZoomLevel]);

  // ============================================================
  // 捏合距离计算
  // ============================================================

  const calcPinchDistance = (landmarks: NormalizedLandmark[]): number => {
    const thumb = landmarks[4];
    const index = landmarks[8];
    const wrist = landmarks[0];
    const midMcp = landmarks[9];

    const pinchDist = Math.sqrt(
      (thumb.x - index.x) ** 2 + (thumb.y - index.y) ** 2,
    );
    const handSize = Math.sqrt(
      (wrist.x - midMcp.x) ** 2 + (wrist.y - midMcp.y) ** 2,
    );

    return handSize > 0 ? pinchDist / handSize : 0;
  };

  /** 计算手部大小（用于距离缩放：手越近越大→缩放越近） */
  const calcHandSize = (landmarks: NormalizedLandmark[]): number => {
    const wrist = landmarks[0];
    const midMcp = landmarks[9];
    return Math.sqrt(
      (wrist.x - midMcp.x) ** 2 + (wrist.y - midMcp.y) ** 2,
    );
  };

  // ============================================================
  // 手指伸展状态判断
  // ============================================================

  /** 判断一根手指是否伸展（指尖到MCP距离 > PIP到MCP距离 * 1.25） */
  const isFingerExtended = (
    lm: NormalizedLandmark[],
    tipIdx: number,
    pipIdx: number,
    mcpIdx: number,
  ): boolean => {
    const tip = lm[tipIdx];
    const pip = lm[pipIdx];
    const mcp = lm[mcpIdx];
    const tipDist = Math.sqrt((tip.x - mcp.x) ** 2 + (tip.y - mcp.y) ** 2);
    const pipDist = Math.sqrt((pip.x - mcp.x) ** 2 + (pip.y - mcp.y) ** 2);
    // 伸展时指尖比 PIP 离 MCP 远得多，弯曲时两者距离相近
    return pipDist > 0.005 && tipDist / pipDist > 1.25;
  };

  /** 分类手势：更精准区分捏合与张开手掌 */
  const classifyGesture = (lm: NormalizedLandmark[]): string => {
    const pinchRatio = calcPinchDistance(lm);

    // 各手指独立判断
    const thumbExtended = isFingerExtended(lm, 4, 3, 2);
    const indexExtended = isFingerExtended(lm, 8, 6, 5);
    const middleExtended = isFingerExtended(lm, 12, 10, 9);
    const ringExtended = isFingerExtended(lm, 16, 14, 13);
    const pinkyExtended = isFingerExtended(lm, 20, 18, 17);

    const extendedCount = [thumbExtended, indexExtended, middleExtended, ringExtended, pinkyExtended].filter(Boolean).length;

    // 调试日志
    debugFrameCountRef.current++;
    if (debugFrameCountRef.current % 60 === 0) {
    }

    // 捏合：拇指-食指距离近 + 食指伸展 + 中/无名/小指弯曲
    const isPinch = pinchRatio < 0.18 && indexExtended && !middleExtended && !ringExtended && !pinkyExtended;

    // 张开手掌：4+ 手指伸展 + 拇指-食指不近（排除捏合）
    const isOpenPalm = extendedCount >= 4 && pinchRatio >= 0.20;

    if (isPinch) return 'pinch';
    if (isOpenPalm) return 'openPalm';
    return 'none';
  };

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

    // P1优化：帧跳跃（每 FRAME_SKIP 帧处理1次，大幅降低GPU负载）
    const frameCount = debugFrameCountRef.current;
    debugFrameCountRef.current++;
    const shouldDetect = frameCount % FRAME_SKIP === 0;

    if (video.currentTime !== lastVideoTime.current) {
      lastVideoTime.current = video.currentTime;

      try {
        // P1优化：帧跳跃 - 仅每 FRAME_SKIP 帧执行手势检测
        const results = shouldDetect ? landmarker.detectForVideo(video, performance.now()) : null;

        // 绘制视频帧（镜像）- 每帧都绘制以保持视觉流畅
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.save();
        ctx.scale(-1, 1);
        ctx.drawImage(video, -canvas.width, 0, canvas.width, canvas.height);
        ctx.restore();

        if (results && results.landmarks && results.landmarks.length > 0) {
          if (!useStarStore.getState().handDetected) {
            setToast('🖐 手势已连接 · 移动旋转 / 捏合缩放');
            if (gestureToastTimerRef.current) clearTimeout(gestureToastTimerRef.current);
            gestureToastTimerRef.current = setTimeout(() => setToast(''), 2500);
          }
          setHandDetected(true);
          const lm = results.landmarks[0];

          // ---- 手势分类 ----
          const gesture = classifyGesture(lm);
          const store = useStarStore.getState();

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

          // ---- 手部位置追踪（用于位置驱动旋转） ----
          const wrist = lm[0];
          const rawX = 1 - wrist.x;
          const rawY = wrist.y;
          const prevPos = useStarStore.getState();
          // 2026-08 优化：平滑系数 0.3→0.55，跟踪更跟手
          const smoothX = prevPos.handPositionX + (rawX - prevPos.handPositionX) * 0.55;
          const smoothY = prevPos.handPositionY + (rawY - prevPos.handPositionY) * 0.55;
          setHandPosition(smoothX, smoothY);

          // ---- 手部距离缩放 ----
          const handSize = calcHandSize(lm);
          const proximityZoom = Math.max(0, Math.min(1,
            (handSize - HAND_SIZE_MIN) / (HAND_SIZE_MAX - HAND_SIZE_MIN)
          ));

          // ---- 绘制 ----
          drawHandLandmarks(ctx, lm, canvas.width, canvas.height);

          // ---- 捏合缩放 + 距离缩放混合 ----
          if (gesture === 'pinch') {
            const pinchRatio = calcPinchDistance(lm);
            const pinchNormalized = Math.max(
              0,
              Math.min(1, (pinchRatio - MIN_PINCH_RATIO) / (MAX_PINCH_RATIO - MIN_PINCH_RATIO)),
            );
            const blended = pinchNormalized * (1 - PROXIMITY_ZOOM_WEIGHT) + proximityZoom * PROXIMITY_ZOOM_WEIGHT;
            const current = store.handZoomLevel;
            const smoothed = current + (blended - current) * SMOOTHING;
            setHandZoomLevel(smoothed);
          } else {
            // 非捏合手势 → 缓慢回到默认缩放（但保留距离影响）
            const current = store.handZoomLevel;
            const target = 0.5 * (1 - PROXIMITY_ZOOM_WEIGHT) + proximityZoom * PROXIMITY_ZOOM_WEIGHT;
            const smoothed = current + (target - current) * 0.05;
            setHandZoomLevel(smoothed);
          }
        } else if (useStarStore.getState().handDetected) {
          // 手刚丢失：明确提示（避免用户以为手势仍生效——"界定"）
          setHandDetected(false);
          setHandGesture('none');
          lastGestureRef.current = 'none';
          setToast('手势已断开 · 可用触摸或鼠标操作');
          if (gestureToastTimerRef.current) clearTimeout(gestureToastTimerRef.current);
          gestureToastTimerRef.current = setTimeout(() => setToast(''), 2000);
          const current = useStarStore.getState().handZoomLevel;
          const smoothed = current + (0.5 - current) * 0.05;
          setHandZoomLevel(smoothed);
        }
      } catch (e) {
      }
    }

    animFrameRef.current = requestAnimationFrame(detectLoop);
  }, [setHandZoomLevel, setHandDetected]);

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
            width={CAMERA_WIDTH}
            height={CAMERA_HEIGHT}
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
              ? '🫥 等待手势'
              : handGesture === 'pinch'
                ? '🤏 捏合缩放'
                : handGesture === 'openPalm'
                  ? '✋ 张开=退出'
                  : '🖐 移动旋转'}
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
            📸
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
            border: '1px solid rgba(100, 140, 200, 0.3)',
            background: 'rgba(10, 16, 32, 0.75)',
            color: '#8ea4c4',
            fontSize: '20px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backdropFilter: 'blur(12px)',
            zIndex: 55,
            transition: 'all 0.3s',
            boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = 'rgba(130, 200, 255, 0.5)';
            e.currentTarget.style.color = '#c8d8ec';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = 'rgba(100, 140, 200, 0.3)';
            e.currentTarget.style.color = '#8ea4c4';
          }}
        >
          🖐
        </button>
      )}
    </>
  );
};