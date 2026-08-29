/**
 * 星穹邮局 · 实时通道前端封装（/ws/live）
 *
 * 能力：
 * - 在线人数（presence）：同一时刻有多少人在这片星空下
 * - 新信件流星（shootingstar）：有人写好信、认领了星星 → 星海里划过一颗流星
 *
 * 设计：单例连接 + 自动重连；消息白名单（presence / shootingstar）；
 * 无 API key、无鉴权（服务端已做消息大小与频率限制）。
 */

/** 来自 /ws/live 的消息类型 */
export type LiveMessage =
  | { type: 'presence'; online: number }
  | { type: 'shootingstar'; starId: number; emotion: string; ts: number };

/** 对外发送的流星事件 */
export interface ShootingStarPayload {
  starId: number;
  emotion: string;
}

type Handler = (msg: LiveMessage) => void;

const WS_URL =
  (import.meta.env.VITE_LIVE_WS as string | undefined) ||
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/live`;

let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let handlers = new Set<Handler>();
let intentionalClose = false;

const connect = () => {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  intentionalClose = false;
  try {
    socket = new WebSocket(WS_URL);
  } catch {
    scheduleReconnect();
    return;
  }
  socket.onopen = () => {
    /* 连接成功即自动收到 presence */
  };
  socket.onmessage = (ev) => {
    try {
      const msg = JSON.parse(String(ev.data)) as LiveMessage;
      handlers.forEach((h) => h(msg));
    } catch {
      /* 忽略非法消息 */
    }
  };
  socket.onclose = () => {
    socket = null;
    if (!intentionalClose) scheduleReconnect();
  };
  socket.onerror = () => {
    socket?.close();
  };
};

const scheduleReconnect = () => {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, 3000);
};

/** 订阅实时消息；返回取消订阅函数 */
export const liveSubscribe = (handler: Handler): (() => void) => {
  handlers.add(handler);
  connect();
  return () => {
    handlers.delete(handler);
  };
};

/** 告知服务端：又有一封信交付给了星空（服务端会转发给其它在线用户） */
export const sendShootingStar = (payload: ShootingStarPayload) => {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    connect();
    return;
  }
  try {
    socket.send(JSON.stringify({ type: 'shootingstar', ...payload }));
  } catch {
    /* 忽略发送失败 */
  }
};