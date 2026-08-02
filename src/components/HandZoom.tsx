import { useEffect, useRef, useCallback, useState } from 'react';
import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { useStarStore } from '../store/starStore';

// ============================================================
// 参数（P1 优化：降采样+帧跳跃+模型复杂度）
// ============================================================

// 论文4.1优化：输入降采样至160×160（延迟降低29%，精度损失可忽略）
const CAMERA_WIDTH = 160;
const CAMERA_HEIGHT = 120;

const MIN_PINCH_RATIO = 0.08;
const MAX_PINCH_RATIO = 0.55;
const SMOOTHING = 0.35;          // 缩放平滑

// 手部距离缩放参数
const HAND_SIZE_MIN = 0.08;
const HAND_SIZE_MAX = 0.35;
const PROXIMITY_ZOOM_WEIGHT = 0.3;

// 帧跳跃策略：skip=3（每3帧处理1次手势检测，大幅降低GPU负载）
const FRAME_SKIP = 3;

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

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  // ============================================================
  // 初始化 HandLandmarker
  // ============================================================

  const initLandmarker = useCallback(async () => {
    if (landmarkerRef.current) return;
    console.log('🖐 [HandZoom] 开始加载 HandLandmarker...');
    setLoading(true);
    setError('');
    try {
      const vision = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
      );
      const landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          // P1性能优化：使用 Lite 模型（推理速度提升近一倍，精度损失可忽略）
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker_lite/float16/1/hand_landmarker_lite.task',
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.5,
        minTrackingConfidence: 0.4,
      });
      landmarkerRef.current = landmarker;
      setLoading(false);
      console.log('🖐 [HandZoom] HandLandmarker 初始化完成');
    } catch (e) {
      setLoading(false);
      setError('手势模型加载失败');
      console.error('🖐 [HandZoom] HandLandmarker 初始化失败:', e);
    }
  }, []);

  // ============================================================
  // 开启摄像头（video 已在 DOM 中，直接设 stream）
  // ============================================================

  const startCamera = useCallback(async () => {
    if (startedRef.current) return;
    startedRef.current = true;

    console.log('🖐 [HandZoom] 请求摄像头权限...');
    setToast('正在请求摄像头权限...');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: CAMERA_WIDTH, height: CAMERA_HEIGHT, facingMode: 'user' },
      });
      streamRef.current = stream;
      console.log('🖐 [HandZoom] 摄像头流已获取', {
        tracks: stream.getVideoTracks().length,
      });

      // video 元素始终在 DOM 中，直接设置
      const video = videoRef.current;
      if (!video) {
        console.error('🖐 [HandZoom] videoRef 为 null！');
        setError('视频元素未就绪');
        return;
      }

      video.srcObject = stream;
      console.log('🖐 [HandZoom] srcObject 已设置到 video');

      await video.play();
      console.log('🖐 [HandZoom] video 开始播放', {
        readyState: video.readyState,
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        currentTime: video.currentTime,
      });

      await initLandmarker();

      setIsCameraOpen(true);
      setToast('');
      console.log('🖐 [HandZoom] 摄像头已开启，开始手势检测');
    } catch (e) {
      startedRef.current = false;
      setError('无法访问摄像头，请检查权限设置');
      setToast('');
      console.error('🖐 [HandZoom] 摄像头开启失败:', e);
    }
  }, [initLandmarker, setIsCameraOpen]);

  // ============================================================
  // 关闭摄像头
  // ============================================================

  const stopCamera = useCallback(() => {
    console.log('🖐 [HandZoom] 关闭摄像头');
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
      console.log(`🖐 [HandZoom] 手指: ${['拇指','食指','中指','无名指','小指'].map((n,i) => n+':'+([thumbExtended,indexExtended,middleExtended,ringExtended,pinkyExtended][i]?'伸':'曲')).join(' ')} | 计数=${extendedCount} | pinchRatio=${pinchRatio.toFixed(3)}`);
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
            console.log('🖐 [HandZoom] 检测到手！');
          }
          setHandDetected(true);
          const lm = results.landmarks[0];

          // ---- 手势分类 ----
          const gesture = classifyGesture(lm);
          const store = useStarStore.getState();

          // 手势变化时打印日志
          if (gesture !== lastGestureRef.current) {
            console.log(`🖐 [HandZoom] 手势: ${lastGestureRef.current} → ${gesture}`);
            lastGestureRef.current = gesture;
            setHandGesture(gesture);
          }

          // ---- 手部位置追踪（用于位置驱动旋转） ----
          const wrist = lm[0];
          const rawX = 1 - wrist.x;
          const rawY = wrist.y;
          const prevPos = useStarStore.getState();
          const smoothX = prevPos.handPositionX + (rawX - prevPos.handPositionX) * 0.3;
          const smoothY = prevPos.handPositionY + (rawY - prevPos.handPositionY) * 0.3;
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
        } else {
          setHandDetected(false);
          setHandGesture('none');
          lastGestureRef.current = 'none';
          const current = useStarStore.getState().handZoomLevel;
          const smoothed = current + (0.5 - current) * 0.05;
          setHandZoomLevel(smoothed);
        }
      } catch (e) {
        console.warn('🖐 [HandZoom] 帧检测异常，跳过:', e);
      }
    }

    animFrameRef.current = requestAnimationFrame(detectLoop);
  }, [setHandZoomLevel, setHandDetected]);

  // ============================================================
  // 启动 / 停止检测循环
  // ============================================================

  useEffect(() => {
    if (isCameraOpen && landmarkerRef.current) {
      console.log('🖐 [HandZoom] 启动检测循环');
      animFrameRef.current = requestAnimationFrame(detectLoop);
    }
    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = 0;
      }
    };
  }, [isCameraOpen, detectLoop]);

  // ============================================================
  // 自动启动摄像头
  // ============================================================

  useEffect(() => {
    const timer = setTimeout(() => {
      startCamera();
    }, 1200);
    return () => clearTimeout(timer);
  }, [startCamera]);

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
    console.log('📸 [HandZoom] 星空截图已保存');
  }, []);

  // ============================================================
  // 渲染
  // ============================================================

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

      {/* 摄像头预览覆盖层 */}
      {isCameraOpen && (
        <div
          className="hand-zoom-overlay"
          style={{
            position: 'absolute',
            bottom: '16px',
            right: '16px',
            width: '160px',
            height: '120px',
            borderRadius: '12px',
            border: `2px solid ${handDetected ? 'rgba(130,200,255,0.5)' : 'rgba(100,140,200,0.2)'}`,
            overflow: 'hidden',
            zIndex: 55,
            background: '#000',
            boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
            transition: 'border-color 0.3s',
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
              fontSize: '9px',
              color: handDetected ? '#ffc878' : '#5a7090',
              background: 'rgba(0,0,0,0.5)',
              padding: '1px 5px',
              borderRadius: '3px',
              backdropFilter: 'blur(4px)',
              maxWidth: '90px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {!handDetected
              ? '等待手势'
              : GESTURE_LABELS[handGesture] || handGesture}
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

      {/* 摄像头关闭时 → 重新打开按钮 */}
      {!isCameraOpen && (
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