/**
 * 星穹邮局 · 投影模式入口
 *
 * 独立于主网站的投影仪内容源：
 * - 全屏沉浸式星空（程序化银河 + 真实 HYG 星表）
 * - 自动巡航环游银河（无人操作）
 * - 极简控制：单击画面暂停/恢复 · 双击全屏 · 开关角标
 */

import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { Canvas } from '@react-three/fiber';
import { PerspectiveCamera } from '@react-three/drei';
import { Starfield } from './components/Starfield';
import { GalaxySpiral } from './components/GalaxySpiral';
import { ProjectionRover } from './components/ProjectionRover';
import { useStarStore } from './store/starStore';
import { pushCommand, parseCommand } from './projectionControl';
import { loadStarsBinary, loadStarsCSV } from './utils/starLoader';
import { generateStarCatalog } from './utils/starCatalogGenerator';
import type { StarData } from './utils/parseHYG';
import s from './Projection.module.css';

function Projection() {
  const setStars = useStarStore((state) => state.setStars);
  const stars = useStarStore((state) => state.stars);
  const [loading, setLoading] = useState(true);
  const [paused, setPaused] = useState(false);
  const [showHud, setShowHud] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const hudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 加载真实星表（投影模式下亮星优先，暗星后台继续）
  useEffect(() => {
    // 与主屏相同的节流策略：83k 星分 17 批逐批全量拷贝会重复触发 Starfield 重建，
    // 400ms 节流后合并为 ~3-4 次 store 更新
    let pendingStars: StarData[] = [];
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;

    const flushStars = () => {
      if (pendingStars.length === 0) return;
      const current = useStarStore.getState().stars;
      const existing = new Set(current.map((st) => st.id));
      const uniqueNew = pendingStars.filter((st) => !existing.has(st.id));
      if (uniqueNew.length > 0) {
        setStars([...current, ...uniqueNew]);
      }
      pendingStars = [];
      throttleTimer = null;
    };

    loadStarsBinary(undefined, (batch: StarData[]) => {
      pendingStars.push(...batch);
      if (!throttleTimer) {
        throttleTimer = setTimeout(flushStars, 400);
      }
    })
      .then((data) => setStars(data))
      .catch((err) => {
        loadStarsCSV()
          .then((data) => setStars(data))
          .catch(() => setStars(generateStarCatalog(50000)));
      })
      .finally(() => {
        flushStars();
        setLoading(false);
        // 首次加载完成后自动淡出角标
        hudTimer.current = setTimeout(() => setShowHud(false), 4000);
      });
    return () => {
      if (throttleTimer) clearTimeout(throttleTimer);
      if (hudTimer.current) clearTimeout(hudTimer.current);
    };
  }, [setStars]);

  // 全屏状态监听（退出全屏时同步角标）
  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // 连接投影控制 WebSocket：接收手机遥控指令 → 写入队列
  useEffect(() => {
    const wsToken = import.meta.env.VITE_WS_TOKEN || 'starfield-relay';
    const wsUrl =
      import.meta.env.VITE_WS_URL ||
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${encodeURIComponent(wsToken)}`;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        return;
      }
      socket.onopen = () => {}; // 投影控制已就绪（无日志）
      socket.onmessage = (ev) => {
        const cmd = parseCommand(ev.data as string);
        if (!cmd) return;
        pushCommand(cmd);
        // pause/resume 同步 HUD 显示
        if (cmd.type === 'pause') setPaused(true);
        else if (cmd.type === 'resume') setPaused(false);
        else setPaused(true); // 手动操控时暂停巡航
      };
      socket.onclose = () => {
        // 自动重连（后端/网络抖动自愈）
        retryTimer = setTimeout(connect, 3000);
      };
      socket.onerror = () => socket?.close();
    };

    connect();
    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      socket?.close();
    };
  }, []);

  // 单击画面：暂停/恢复巡航（同时通知手机遥控端）
  const handleClick = () => {
    const next = !paused;
    setPaused(next);
    pushCommand({ type: next ? 'pause' : 'resume' });
    setShowHud(true);
    if (hudTimer.current) clearTimeout(hudTimer.current);
    hudTimer.current = setTimeout(() => setShowHud(false), 2500);
  };

  // 双击：切换全屏
  const handleDoubleClick = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  };

  return (
    <div
      className={s.root}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      <Canvas style={{ background: '#000000' }}>
        {/* 沉浸模式：贴近银河 + 宽 FOV，营造天花板"触手可及"的环绕星空 */}
        <PerspectiveCamera makeDefault position={[0, 500, 1500]} fov={72} near={1} far={10000} />
        {/* 投影高亮：boost 大幅提升星星/星系亮度与尺寸，弥补投影仪物理亮度不足 */}
        <GalaxySpiral boost={1.6} />
        {stars.length > 0 && <Starfield boost={2.2} />}
        <ProjectionRover paused={paused} speed={1} immersion />
      </Canvas>

      {/* 加载态 */}
      {loading && (
        <div className={s.loading}>
          <div className={s.loadingIcon}>✦</div>
          <div>正在准备星穹...</div>
        </div>
      )}

      {/* 投影角标（自动淡出） */}
      {showHud && (
        <div className={s.hud}>
          <span className={s.liveDot} />
          <span className={s.hudText}>
            {paused ? '已暂停 · 点击画面继续巡航' : '星穹邮局 · 投射中'}
          </span>
          <span className={s.hudHint}>单击暂停 · 双击全屏</span>
        </div>
      )}

      {/* 暂停指示（常驻，不参与淡出） */}
      {paused && !showHud && (
        <div className={s.pausedBadge}>⏸ 暂停</div>
      )}
    </div>
  );
}

// 独立入口挂载（投影页不经过 main.tsx，自行渲染到 #root）
const rootEl = document.getElementById('root')!;
ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <Projection />
  </React.StrictMode>,
);