/**
 * 星穹邮局 · 投影模式 · 控制指令队列
 *
 * 手机遥控端通过 WebSocket 发送手势指令，投影端接收后写入本队列；
 * ProjectionRover 每帧消费队列并应用到相机，避免 React 重渲染。
 *
 * 指令协议（与 server.ts 的 /ws 中继一致）：
 * - { type: 'rotate', dx, dy }   单指拖动旋转（dx/dy 为 -1~1 归一化速率）
 * - { type: 'zoom', delta }      双指捏合缩放（delta > 0 拉近，< 0 拉远）
 * - { type: 'focus', x, y }      点击屏幕聚焦该位置的星星（x/y 为 0~1）
 * - { type: 'pause' }            暂停自动巡航
 * - { type: 'resume' }           恢复自动巡航
 */

export type ProjectionCommand =
  | { type: 'rotate'; dx: number; dy: number }
  | { type: 'zoom'; delta: number }
  | { type: 'focus'; x: number; y: number }
  | { type: 'pause' }
  | { type: 'resume' };

const queue: ProjectionCommand[] = [];

/** 入队一条指令（投影端 WebSocket 收到后调用） */
export const pushCommand = (cmd: ProjectionCommand) => {
  queue.push(cmd);
  // 帧间可能堆积，限制队列长度防止异常输入
  if (queue.length > 200) queue.splice(0, queue.length - 200);
};

/** 消费并清空队列（每帧调用一次） */
export const drainCommands = (): ProjectionCommand[] => {
  if (queue.length === 0) return [];
  const batch = queue.slice();
  queue.length = 0;
  return batch;
};

/** 解析 WebSocket 收到的原始文本为合法指令，非法则忽略 */
export const parseCommand = (raw: string): ProjectionCommand | null => {
  try {
    const msg = JSON.parse(raw);
    if (!msg || typeof msg !== 'object') return null;
    switch (msg.type) {
      case 'rotate':
        if (typeof msg.dx === 'number' && typeof msg.dy === 'number') {
          return { type: 'rotate', dx: msg.dx, dy: msg.dy };
        }
        return null;
      case 'zoom':
        if (typeof msg.delta === 'number') {
          return { type: 'zoom', delta: msg.delta };
        }
        return null;
      case 'focus':
        if (typeof msg.x === 'number' && typeof msg.y === 'number') {
          return { type: 'focus', x: msg.x, y: msg.y };
        }
        return null;
      case 'pause':
        return { type: 'pause' };
      case 'resume':
        return { type: 'resume' };
      default:
        return null;
    }
  } catch {
    return null;
  }
};