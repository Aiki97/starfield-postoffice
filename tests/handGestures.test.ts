import { describe, expect, it } from 'vitest';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import {
  classifyHandGesture,
  getPalmCenter,
  getPalmScale,
  getPinchRatio,
  responsiveSmoothingAlpha,
} from '../src/utils/handGestures';

const landmark = (x: number, y: number): NormalizedLandmark => ({
  x,
  y,
  z: 0,
  visibility: 1,
});

const makeHand = ({
  thumbX,
  indexX,
  curled = true,
}: {
  thumbX: number;
  indexX: number;
  curled?: boolean;
}) => {
  const points = Array.from({ length: 21 }, () => landmark(0.5, 0.5));

  points[0] = landmark(0.5, 0.8);
  points[5] = landmark(0.42, 0.55);
  points[9] = landmark(0.5, 0.5);
  points[13] = landmark(0.58, 0.55);
  points[17] = landmark(0.64, 0.62);

  points[4] = landmark(thumbX, 0.46);
  points[8] = landmark(indexX, 0.46);

  const fingers = [
    { tip: 8, pip: 6, mcp: 5, x: indexX },
    { tip: 12, pip: 10, mcp: 9, x: 0.5 },
    { tip: 16, pip: 14, mcp: 13, x: 0.58 },
    { tip: 20, pip: 18, mcp: 17, x: 0.64 },
  ];

  for (const finger of fingers) {
    const mcp = points[finger.mcp];
    points[finger.pip] = landmark(mcp.x, mcp.y - 0.04);
    points[finger.tip] = curled
      ? landmark(mcp.x, mcp.y - 0.025)
      : landmark(finger.x, mcp.y - 0.12);
  }

  return points;
};

describe('hand gesture geometry', () => {
  it('使用掌心中心而不是腕点定位', () => {
    const hand = makeHand({ thumbX: 0.44, indexX: 0.42 });
    const center = getPalmCenter(hand);
    expect(center.x).toBeCloseTo(0.528, 5);
    expect(center.y).toBeCloseTo(0.604, 5);
  });

  it('手掌尺度由掌长和掌宽共同决定', () => {
    const hand = makeHand({ thumbX: 0.44, indexX: 0.42 });
    const scale = getPalmScale(hand);
    expect(scale).toBeGreaterThan(0.25);
    expect(scale).toBeLessThan(0.28);
  });

  it('捏合距离会按手掌尺度归一化', () => {
    const hand = makeHand({ thumbX: 0.48, indexX: 0.42 });
    const ratio = getPinchRatio(hand);
    expect(ratio).toBeGreaterThan(0.25);
    expect(ratio).toBeLessThan(0.4);
  });

  it('其余手指自然收拢时识别为捏合', () => {
    const hand = makeHand({ thumbX: 0.44, indexX: 0.43 });
    expect(classifyHandGesture(hand, 'none')).toBe('pinch');
  });

  it('手指停在退出边界内时保持捏合，避免临界抖动', () => {
    const hand = makeHand({ thumbX: 0.46, indexX: 0.38 });
    const ratio = getPinchRatio(hand);
    expect(ratio).toBeGreaterThan(0.28);
    expect(ratio).toBeLessThan(0.38);
    expect(classifyHandGesture(hand, 'none')).toBe('none');
    expect(classifyHandGesture(hand, 'pinch')).toBe('pinch');
  });

  it('四指张开且拇指食指分开时识别为张开手掌', () => {
    const hand = makeHand({
      thumbX: 0.28,
      indexX: 0.44,
      curled: false,
    });
    expect(classifyHandGesture(hand, 'none')).toBe('openPalm');
  });

  it('快速移动比轻微抖动获得更高响应权重', () => {
    const jitterAlpha = responsiveSmoothingAlpha(0.0005, 33);
    const fastAlpha = responsiveSmoothingAlpha(0.02, 33);
    expect(fastAlpha).toBeGreaterThan(jitterAlpha);
    expect(fastAlpha).toBeGreaterThan(0.6);
  });
});
