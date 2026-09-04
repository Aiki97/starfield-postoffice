/**
 * 星穹邮局 · 手机遥控端（投影仪配套）
 *
 * 手机与投影端同一 WiFi，打开本页即可隔空操控投影出的星空：
 * - 单指拖动 → 旋转视角
 * - 双指捏合 → 缩放远近
 * - 单击 → 聚焦该位置的星星
 * - 底部按钮 → 恢复自动巡航 / 暂停
 *
 * 通过 WebSocket 与 server.ts 的 /ws 中继通信，指令协议见 projectionControl.ts。
 */

import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import s from './Phone.module.css';

type ConnState = 'connecting' | 'open' | 'closed';

function Phone() {
  const [conn, setConn] = useState<ConnState>('connecting');
  const [lastMsg, setLastMsg] = useState('');
  const socketRef = useRef<WebSocket | null>(null);
  const touchRef = useRef({
    startX: 0,
    startY: 0,
    moved: false,
    pinchBase: 0,
    lastSend: 0,
  });

  // 建立 WebSocket 连接（自动重连；卸载后必须彻底停止，否则 onclose 会
  // 在组件销毁后继续 3 秒新建连接，形成脱离 React 的重连循环）
  useEffect(() => {
    const wsToken = import.meta.env.VITE_WS_TOKEN || 'starfield-relay';
    const wsUrl =
      import.meta.env.VITE_WS_URL ||
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${encodeURIComponent(wsToken)}`;

    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setConn('connecting');
      let socket: WebSocket;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        return;
      }
      socketRef.current = socket;
      socket.onopen = () => setConn('open');
      socket.onclose = () => {
        setConn('closed');
        if (!disposed && !retryTimer) {
          retryTimer = setTimeout(() => { retryTimer = null; connect(); }, 3000);
        }
      };
      socket.onerror = () => socket.close();
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      socketRef.current?.close();
    };
  }, []);

  // 发送指令（节流，避免高频 touchmove 洪泛）
  const send = (msg: unknown) => {
    const now = performance.now();
    if (now - touchRef.current.lastSend < 40) return;
    touchRef.current.lastSend = now;
    const s = socketRef.current;
    if (s && s.readyState === WebSocket.OPEN) {
      s.send(JSON.stringify(msg));
    }
  };

  const sendConn = (msg: unknown) => {
    const s = socketRef.current;
    if (s && s.readyState === WebSocket.OPEN) {
      s.send(JSON.stringify(msg));
    }
  };

  const dist = (a: React.Touch, b: React.Touch) => {
    const dx = a.clientX - b.clientX;
    const dy = a.clientY - b.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    const t = touchRef.current;
    if (e.touches.length === 1) {
      t.startX = e.touches[0].clientX;
      t.startY = e.touches[0].clientY;
      t.moved = false;
    } else if (e.touches.length === 2) {
      t.pinchBase = dist(e.touches[0], e.touches[1]);
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    e.preventDefault();
    const t = touchRef.current;
    const w = window.innerWidth;
    const h = window.innerHeight;

    if (e.touches.length === 2) {
      // 双指捏合 → 缩放
      const d = dist(e.touches[0], e.touches[1]);
      if (t.pinchBase > 0) {
        const delta = (d - t.pinchBase) / 120;
        send({ type: 'zoom', delta });
        setLastMsg('缩放');
      }
      t.pinchBase = d;
      t.moved = true;
      return;
    }

    if (e.touches.length === 1) {
      // 单指拖动 → 旋转（归一化速率）
      const dx = (e.touches[0].clientX - t.startX) / w;
      const dy = (e.touches[0].clientY - t.startY) / h;
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
        t.moved = true;
        send({ type: 'rotate', dx, dy });
        setLastMsg('旋转视角');
        t.startX = e.touches[0].clientX;
        t.startY = e.touches[0].clientY;
      }
    }
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    const t = touchRef.current;
    // 单击（未拖动）→ 聚焦该位置星星
    if (!t.moved && e.changedTouches.length > 0) {
      const tc = e.changedTouches[0];
      sendConn({ type: 'focus', x: tc.clientX / window.innerWidth, y: tc.clientY / window.innerHeight });
      setLastMsg('聚焦星星');
    }
    t.pinchBase = 0;
    t.moved = false;
  };

  const resume = () => {
    sendConn({ type: 'resume' });
    setLastMsg('恢复自动巡航');
  };
  const pause = () => {
    sendConn({ type: 'pause' });
    setLastMsg('暂停巡航');
  };

  return (
    <div
      className={s.root}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <div className={s.controlArea}>
        <div className={s.controlHint}>
          <div className={s.controlTitle}>星穹邮局 · 遥控</div>
          <div className={s.controlTip}>单指拖动旋转 · 双指捏合缩放 · 单击聚焦星星</div>
        </div>
      </div>

      {/* 连接状态 */}
      <div className={`${s.connBar} ${s[conn]}`}>
        <span className={s.connDot} />
        {conn === 'open' ? '已连接投影' : conn === 'connecting' ? '连接中...' : '未连接，重连中...'}
      </div>

      {/* 操作反馈 */}
      {lastMsg && <div className={s.lastMsg}>{lastMsg}</div>}

      {/* 底部控制 */}
      <div className={s.bottomBar}>
        <button className={s.btn} onClick={pause}>⏸ 暂停</button>
        <button className={`${s.btn} ${s.btnPrimary}`} onClick={resume}>▶ 自动巡航</button>
      </div>
    </div>
  );
}

// 独立入口挂载到 #root
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Phone />
  </React.StrictMode>,
);