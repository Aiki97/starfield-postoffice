import type { NormalizedLandmark } from '@mediapipe/tasks-vision';

export type HandGestureName = 'none' | 'pinch' | 'openPalm';

/**
 * 捏合阈值按掌宽归一化，因此手离镜头远近不会改变手势判定。
 * 进入与退出使用不同阈值，避免指尖停在边界时反复切换。
 */
export const PINCH_ENTER_RATIO = 0.28;
export const PINCH_EXIT_RATIO = 0.38;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const distance2D = (
  a: Pick<NormalizedLandmark, 'x' | 'y'>,
  b: Pick<NormalizedLandmark, 'x' | 'y'>,
): number => Math.hypot(a.x - b.x, a.y - b.y);

/** 掌心中心比腕点稳定，手部旋转时也不会产生明显的位置跳变。 */
export const getPalmCenter = (
  landmarks: NormalizedLandmark[],
): { x: number; y: number } => {
  const palmIndices = [0, 5, 9, 13, 17];
  let x = 0;
  let y = 0;

  for (const index of palmIndices) {
    x += landmarks[index].x;
    y += landmarks[index].y;
  }

  return {
    x: x / palmIndices.length,
    y: y / palmIndices.length,
  };
};

/** 手掌尺度同时参考掌长和掌宽，降低翻掌、远近变化带来的误差。 */
export const getPalmScale = (landmarks: NormalizedLandmark[]): number => {
  const palmLength = distance2D(landmarks[0], landmarks[9]);
  const palmWidth = distance2D(landmarks[5], landmarks[17]);
  return Math.max(0.02, (palmLength + palmWidth) * 0.5);
};

export const getPinchRatio = (landmarks: NormalizedLandmark[]): number =>
  distance2D(landmarks[4], landmarks[8]) / getPalmScale(landmarks);

const isFingerExtended = (
  landmarks: NormalizedLandmark[],
  tip: number,
  pip: number,
  mcp: number,
): boolean => {
  const tipDistance = distance2D(landmarks[tip], landmarks[mcp]);
  const pipDistance = distance2D(landmarks[pip], landmarks[mcp]);
  return pipDistance > 0.005 && tipDistance / pipDistance > 1.18;
};

/**
 * 只依赖捏合距离和其余手指的收拢程度。
 * 不再要求食指“完全伸直”，因为这正是大量真实捏合识别失败的原因。
 */
export const classifyHandGesture = (
  landmarks: NormalizedLandmark[],
  previousGesture: HandGestureName,
): HandGestureName => {
  const pinchRatio = getPinchRatio(landmarks);
  const pinchLimit =
    previousGesture === 'pinch' ? PINCH_EXIT_RATIO : PINCH_ENTER_RATIO;

  const majorFingersExtended = [
    isFingerExtended(landmarks, 8, 6, 5),
    isFingerExtended(landmarks, 12, 10, 9),
    isFingerExtended(landmarks, 16, 14, 13),
    isFingerExtended(landmarks, 20, 18, 17),
  ];
  const extendedCount = majorFingersExtended.filter(Boolean).length;
  const curledCount = majorFingersExtended.length - extendedCount;

  if (pinchRatio < pinchLimit && curledCount >= 2) return 'pinch';
  if (extendedCount === 4 && pinchRatio >= PINCH_EXIT_RATIO) return 'openPalm';
  return 'none';
};

/**
 * 自适应低通：慢速/静止时抑制关键点抖动，快速移动时迅速抬高响应权重。
 * 返回值为 0..1 的插值比例。
 */
export const responsiveSmoothingAlpha = (
  movement: number,
  elapsedMs: number,
  minAlpha = 0.32,
  maxAlpha = 0.9,
): number => {
  const elapsedSeconds = Math.max(8, Math.min(120, elapsedMs)) / 1000;
  const speed = Math.max(0, movement) / elapsedSeconds;
  return clamp(minAlpha + speed * 0.55, minAlpha, maxAlpha);
};
