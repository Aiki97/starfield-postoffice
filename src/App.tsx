import { useEffect, useRef, useCallback } from 'react';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import { Starfield } from './components/Starfield';
import { GalaxySpiral } from './components/GalaxySpiral';
import { HandZoom } from './components/HandZoom';
import { LetterModal } from './components/LetterModal';
import { useStarStore, ECHO_LABELS, type EmotionVector } from './store/starStore';
import type { EchoType } from './store/starStore';
import { parseHYG, type StarData } from './utils/parseHYG';
import { generateStarCatalog } from './utils/starCatalogGenerator';
import { loadStarsBinary, loadStarsCSV } from './utils/starLoader';
import { getPublicStars, sendEcho } from './utils/api';
import * as THREE from 'three';
import s from './App.module.css';

const EMOTION_LABELS: Record<string, string> = {
  longing: '思念', regret: '遗憾', relief: '释然',
  anxiety: '焦虑', loneliness: '孤独', hope: '希望',
};
const TEMP_LABELS: Record<string, string> = {
  warm: '温暖', neutral: '平和', cold: '清冷',
};

function App() {
  const setStars = useStarStore((state) => state.setStars);
  const loading = useStarStore((state) => state.loading);
  const setLoading = useStarStore((state) => state.setLoading);
  const stars = useStarStore((state) => state.stars);
  const setIsLetterOpen = useStarStore((state) => state.setIsLetterOpen);
  const isSidebarOpen = useStarStore((state) => state.isSidebarOpen);
  const setIsSidebarOpen = useStarStore((state) => state.setIsSidebarOpen);
  const selectedStar = useStarStore((state) => state.selectedStar);
  const setSelectedStar = useStarStore((state) => state.setSelectedStar);
  const letters = useStarStore((state) => state.letters);
  const addEcho = useStarStore((state) => state.addEcho);
  const setCameraTarget = useStarStore((state) => state.setCameraTarget);
  const starFocusMode = useStarStore((state) => state.starFocusMode);
  const focusStarId = useStarStore((state) => state.focusStarId);
  const setStarFocusMode = useStarStore((state) => state.setStarFocusMode);
  const setFocusStarId = useStarStore((state) => state.setFocusStarId);
  const setCameraTargetEmotion = useStarStore((state) => state.setCameraTargetEmotion);

  // 加载星表（P0: 渐进式加载 - 二进制优先，亮星先行，增量写入 store）
  useEffect(() => {
    setLoading(true);
    
    // P0 性能修复：节流批量写入 store，避免每批都触发 Starfield 完整几何体重建
    // 83k 星分 17 批 → 节流后合并为 ~3-4 次 store 更新
    let pendingStars: StarData[] = [];
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;
    
    const flushStars = () => {
      if (pendingStars.length === 0) return;
      const currentStars = useStarStore.getState().stars;
      const existingIds = new Set(currentStars.map(s => s.id));
      const uniqueNew = pendingStars.filter(s => !existingIds.has(s.id));
      if (uniqueNew.length > 0) {
        const merged = [...currentStars, ...uniqueNew];
        useStarStore.getState().setStars(merged);
      }
      pendingStars = [];
      throttleTimer = null;
    };
    
    const onStarsReady = (newStars: StarData[]) => {
      pendingStars.push(...newStars);
      if (!throttleTimer) {
        throttleTimer = setTimeout(flushStars, 400); // 400ms 节流
      }
    };
    
    // 进度回调
    const onProgress = (p: { phase: string; loaded: number; total: number; percent: number }) => {
      if (p.phase === 'bright') {
        console.log(`🌟 亮星已加载：${p.loaded.toLocaleString()} 颗，可交互`);
        // 亮星立即 flush（不等待节流）
        flushStars();
        setLoading(false); // 亮星加载完就解除 loading，暗星后台继续
      }
    };
    
    // 优先尝试二进制加载
    loadStarsBinary(onProgress, onStarsReady)
      .then((data) => {
        // 最终 flush 所有剩余 + 确保完整数据
        flushStars();
        setStars(data);
        console.log(`✨ 二进制星表加载完成：${data.length.toLocaleString()} 颗恒星`);
      })
      .catch((err) => {
        console.warn('二进制星表加载失败，回退到 CSV:', err.message);
        loadStarsCSV()
          .then((data) => {
            setStars(data);
            setLoading(false);
          })
          .catch((csvErr) => {
            console.warn('CSV 星表加载失败:', csvErr.message);
            const data = generateStarCatalog(50000);
            setStars(data);
            setLoading(false);
          });
      });
    
    return () => {
      if (throttleTimer) clearTimeout(throttleTimer);
    };
  }, [setStars, setLoading]);

  // 从后端拉取公开星穹数据
  useEffect(() => {
    getPublicStars()
      .then((data) => {
        if (data.length > 0) {
          useStarStore.getState().setPublicStars(
            data.map((item) => ({
              starId: item.star_id,
              emotion: {
                type: item.emotion_type as EmotionVector['type'],
                temperature: item.temperature as EmotionVector['temperature'],
                weight: item.weight,
                timeFeel: item.time_feel as EmotionVector['timeFeel'],
                intensity: item.intensity,
                valence: item.valence ?? 5,
                arousal: item.arousal ?? 5,
                dominance: item.dominance ?? 5,
              },
              createdAt: new Date(item.created_at).getTime(),
              echoes: {
                same: item.echo_same,
                understand: item.echo_understand,
                better: item.echo_better,
                cheer: item.echo_cheer,
              },
            })),
          );
          console.log(`🌐 从后端加载 ${data.length} 条公开星穹`);
        }
      })
      .catch(() => {
        console.log('📡 后端未连接，使用预置公开星穹');
      });
  }, []);

  // 回声处理：同时更新本地 store + 调用后端 API
  const handleEcho = useCallback(
    (starId: number, echoType: EchoType) => {
      addEcho(starId, echoType);
      sendEcho(starId, echoType).catch(() => {
        // 后端不可用时静默，本地已更新
      });
    },
    [addEcho],
  );

  // 查找选中星星对应的信件
  const selectedLetter = selectedStar
    ? letters.find((l) => l.starId === selectedStar.id)
    : null;

  // 点击侧栏信件 → 飞向对应星星
  const flyToLetterStar = (starId: number) => {
    const star = stars.find((s) => s.id === starId);
    if (star) {
      setSelectedStar(star);
      setCameraTarget(star.position);
    }
  };

  return (
    <div className={s.app}>
      {/* 加载 */}
      {loading && (
        <div className={s.loading}>
          <div className={s.loadingIcon}>🌌</div>
          正在加载星穹数据...
          <br />
          <span className={s.loadingSub}>正在准备星穹...请稍候</span>
        </div>
      )}

      {/* 3D 画布 */}
      <Canvas style={{ background: '#000000' }}>
        <PerspectiveCamera makeDefault position={[0, 500, 1500]} fov={60} near={1} far={10000} />
        <CameraFlyToStar />
        <GalaxySpiral />
        <Starfield />
        <EffectComposer>
          <Bloom intensity={0.4} luminanceThreshold={0.8} mipmapBlur />
          <Vignette darkness={0.7} offset={0.5} />
        </EffectComposer>
      </Canvas>

      {/* 顶部导航 */}
      <div className={s.topbar}>
        <div className={s.logo}>
          <span className={s.logoDot} />
          星穹邮局
        </div>
        <div className={s.topActions}>
          {letters.length > 0 && (
            <button
              className={s.findMyStarBtn}
              onClick={() => {
                const lastLetter = letters[letters.length - 1];
                const star = stars.find((s) => s.id === lastLetter.starId);
                if (star) {
                  setCameraTarget(star.position);
                  setFocusStarId(star.id);
                  setCameraTargetEmotion(lastLetter.emotion.type);
                }
              }}
              title="飞向我最近写的星星"
            >
              ⭐ 找我的星星
            </button>
          )}
          <button className={s.iconBtn} onClick={() => setIsSidebarOpen(true)} title="我的星图">
            ☁
          </button>
        </div>
      </div>

      {/* 写信按钮 */}
      {!loading && (
        <button className={s.writeBtn} onClick={() => setIsLetterOpen(true)}>
          ✨ 写一封信，寄给宇宙
        </button>
      )}

      {/* 左下角信息 */}
      {!loading && stars.length > 0 && (
        <div className={s.starInfo}>
          {stars.length.toLocaleString()} 颗真实恒星 · 移动手旋转 · 捏合缩放
        </div>
      )}
      {starFocusMode && focusStarId !== null && (
        <div className={s.focusBanner}>
          ⭐ 正在注视 HYG-{focusStarId} · 🤏 捏合抓取星星内容 · ✋ 张开手掌 0.8s 退出
        </div>
      )}

      {/* 手势操作指引 */}
      {!loading && stars.length > 0 && (
        <div className={s.gestureGuide}>
          <span>🖐 移动手 → 旋转视角</span>
          <span>🤏 捏合 → 缩放远近</span>
          <span>✋ 张开手掌 → 退出星星聚焦</span>
        </div>
      )}

      {/* 选中星星信息面板 */}
      {selectedStar && !isSidebarOpen && (
        <div className={s.starPanel}>
          <button
            className={s.starPanelClose}
            onClick={() => setSelectedStar(null)}
          >
            ✕
          </button>
          <div className={s.starPanelId}>HYG-{selectedStar.id}</div>
          {selectedLetter && (
            <div className={s.starPanelName}>
              {EMOTION_LABELS[selectedLetter.emotion.type] || '未命名'}之星
            </div>
          )}
          <div className={s.starPanelMeta}>
            <div className={s.starPanelMetaItem}>
              <span className={s.starPanelMetaLabel}>距离</span>
              <span className={s.starPanelMetaValue}>
                {(selectedStar.distance * 3.262).toFixed(1)} 光年
              </span>
            </div>
            <div className={s.starPanelMetaItem}>
              <span className={s.starPanelMetaLabel}>视星等</span>
              <span className={s.starPanelMetaValue}>
                {selectedStar.magnitude.toFixed(2)}
              </span>
            </div>
            <div className={s.starPanelMetaItem}>
              <span className={s.starPanelMetaLabel}>光谱型</span>
              <span className={s.starPanelMetaValue}>
                {selectedStar.spectrum || '—'}
              </span>
            </div>
            <div className={s.starPanelMetaItem}>
              <span className={s.starPanelMetaLabel}>赤经/赤纬</span>
              <span className={s.starPanelMetaValue}>
                {selectedStar.ra.toFixed(1)}° / {selectedStar.dec.toFixed(1)}°
              </span>
            </div>
          </div>

          {/* 回声按钮（公开星或自己的星） */}
          {selectedLetter && (
            <div className={s.echoSection}>
              <div className={s.echoTitle}>来自远方的回声</div>
              <div className={s.echoButtons}>
                {(Object.keys(ECHO_LABELS) as EchoType[]).map((key) => (
                  <button
                    key={key}
                    className={s.echoBtn}
                    onClick={() => handleEcho(selectedStar.id, key)}
                  >
                    {ECHO_LABELS[key]}
                    <span className={s.echoCount}>
                      {selectedLetter.echoes[key]}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 侧栏：我的星图 */}
      {isSidebarOpen && (
        <div className={s.sidebar}>
          <div className={s.sidebarHeader}>
            <span className={s.sidebarTitle}>我的星图</span>
            <button
              className={s.sidebarClose}
              onClick={() => setIsSidebarOpen(false)}
            >
              ✕
            </button>
          </div>
          <div className={s.sidebarList}>
            {letters.length === 0 ? (
              <div className={s.sidebarEmpty}>
                还没有星星属于你<br />写一封信，让宇宙为你选一颗
              </div>
            ) : (
              letters.map((letter) => (
                <div
                  key={letter.starId}
                  className={s.letterCard}
                  onClick={() => flyToLetterStar(letter.starId)}
                >
                  <div className={s.letterCardStar}>
                    HYG-{letter.starId} · {EMOTION_LABELS[letter.emotion.type]}
                    {letter.emotion.type} · {TEMP_LABELS[letter.emotion.temperature]}
                  </div>
                  <div className={s.letterCardContent}>{letter.content}</div>
                  <div className={s.letterCardFooter}>
                    <span>
                      {new Date(letter.createdAt).toLocaleDateString('zh-CN')}
                    </span>
                    <div className={s.letterCardEchoes}>
                      {(Object.keys(ECHO_LABELS) as EchoType[]).map((key) =>
                        letter.echoes[key] > 0 ? (
                          <span key={key} className={s.echoTag}>
                            {ECHO_LABELS[key]} {letter.echoes[key]}
                          </span>
                        ) : null,
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      <LetterModal />
      <HandZoom />
    </div>
  );
}

/**
 * 相机飞向目标恒星 + 手势缩放控制
 */
const CameraFlyToStar = () => {
  const cameraTarget = useStarStore((state) => state.cameraTarget);
  const setCameraTarget = useStarStore((state) => state.setCameraTarget);
  const cameraTargetEmotion = useStarStore((state) => state.cameraTargetEmotion);
  const isCameraOpen = useStarStore((state) => state.isCameraOpen);
  const handZoomLevel = useStarStore((state) => state.handZoomLevel);
  const handDetected = useStarStore((state) => state.handDetected);
  const handGesture = useStarStore((state) => state.handGesture);
  const handPositionX = useStarStore((state) => state.handPositionX);
  const handPositionY = useStarStore((state) => state.handPositionY);
  const starFocusMode = useStarStore((state) => state.starFocusMode);
  const setStarFocusMode = useStarStore((state) => state.setStarFocusMode);
  const focusStarId = useStarStore((state) => state.focusStarId);
  const setFocusStarId = useStarStore((state) => state.setFocusStarId);
  const stars = useStarStore((state) => state.stars);
  const setSelectedStar = useStarStore((state) => state.setSelectedStar);
  const controlsRef = useRef<any>(null);
  const { camera } = useThree();
  const animating = useRef(false);
  const currentDistance = useRef(1500);
  const prevCameraTarget = useRef<[number, number, number] | null>(null);
  const focusGrabCooldown = useRef(0);
  const focusOpenPalmStartRef = useRef(0); // 聚焦模式下张开手掌计时器

  // 飞向星星动画（情绪定位偏移）
  useEffect(() => {
    if (cameraTarget && !animating.current) {
      animating.current = true;

      // 情绪定位偏移：不同情绪星星出现在屏幕不同位置
      const EMOTION_OFFSETS: Record<string, [number, number, number]> = {
        hope: [-60, 0, -40],       // 希望：右上
        loneliness: [60, 0, 40],    // 孤独：左下
        anxiety: [60, 0, -40],      // 焦虑：左上
        longing: [-60, 0, 40],      // 思念：右下
        regret: [0, 50, 0],         // 遗憾：下方
        relief: [0, -50, 0],        // 释然：上方
      };
      const emotionOffset = cameraTargetEmotion ? (EMOTION_OFFSETS[cameraTargetEmotion] || [0, 0, 0]) : [0, 0, 0];

      const targetPos = new THREE.Vector3(
        cameraTarget[0] * 0.6 + emotionOffset[0],
        cameraTarget[1] * 0.6 + 30 + emotionOffset[1],
        cameraTarget[2] * 0.6 + 80 + emotionOffset[2],
      );
      const startPos = camera.position.clone();
      const startTarget = controlsRef.current?.target.clone() || new THREE.Vector3();
      const endTarget = new THREE.Vector3(...cameraTarget);

      const duration = 2200;
      const startTime = performance.now();

      const animate = (now: number) => {
        const t = Math.min((now - startTime) / duration, 1);
        const eased = 1 - Math.pow(1 - t, 4);

        camera.position.lerpVectors(startPos, targetPos, eased);
        if (controlsRef.current) {
          controlsRef.current.target.lerpVectors(startTarget, endTarget, eased);
          controlsRef.current.update();
        }

        if (t < 1) {
          requestAnimationFrame(animate);
        } else {
          animating.current = false;
          setCameraTarget(null);
        }
      };

      requestAnimationFrame(animate);
    }
  }, [cameraTarget, camera, setCameraTarget, cameraTargetEmotion]);

  // 手势控制：位置驱动旋转 · 捏合缩放 · 星星聚焦模式 · 张开手掌激活/关闭
  useFrame((_, delta) => {
    // ---- 检测飞行动画结束 → 进入星星聚焦模式 ----
    if (prevCameraTarget.current && !cameraTarget && focusStarId !== null && !starFocusMode) {
      console.log('⭐ 飞行动画结束，进入星星聚焦模式');
      setStarFocusMode(true);
      setSelectedStar(null);
      focusOpenPalmStartRef.current = 0;
    }
    prevCameraTarget.current = cameraTarget;

    if (!isCameraOpen || animating.current) return;
    if (!controlsRef.current) return;

    const controls = controlsRef.current;

    // ============================================================
    // 星星聚焦模式：独立于 interactionActive，只需检测到手即可
    // ============================================================
    if (starFocusMode && handDetected && focusStarId !== null) {
      controls.enableZoom = false;
      controls.enableRotate = false;

      // 捏合 → 抓取星星，显示内容（每800ms防抖）
      if (handGesture === 'pinch') {
        const now = performance.now();
        if (now - focusGrabCooldown.current > 800) {
          focusGrabCooldown.current = now;
          const star = stars.find((s) => s.id === focusStarId);
          if (star) {
            setSelectedStar(star);
            console.log(`⭐ 捏合抓取星星 HYG-${focusStarId}`);
          }
        }
      }

      // 张开手掌 → 退出聚焦模式（独立计时器，800ms）
      if (handGesture === 'openPalm') {
        if (focusOpenPalmStartRef.current === 0) {
          focusOpenPalmStartRef.current = performance.now();
        } else if (performance.now() - focusOpenPalmStartRef.current > 800) {
          console.log('⭐ 退出星星聚焦模式');
          setStarFocusMode(false);
          setFocusStarId(null);
          setSelectedStar(null);
          focusOpenPalmStartRef.current = 0;
          controls.enableRotate = true;
          controls.enableZoom = true;
          return;
        }
      } else {
        focusOpenPalmStartRef.current = 0;
      }

      // 保持相机朝向星星（轻微呼吸效果）
      const star = stars.find((s) => s.id === focusStarId);
      if (star) {
        const starPos = new THREE.Vector3(...star.position);
        const breathe = 1 + Math.sin(performance.now() * 0.0005) * 0.03;
        const targetDist = 180 * breathe;
        const smoothFactor = 1 - Math.exp(-delta * 1.5);
        currentDistance.current += (targetDist - currentDistance.current) * smoothFactor;

        const dir = camera.position.clone().sub(controls.target).normalize();
        const newTarget = starPos.clone();
        controls.target.lerp(newTarget, smoothFactor);
        const newPos = newTarget.clone().add(dir.multiplyScalar(currentDistance.current));
        camera.position.lerp(newPos, smoothFactor);
      }

      controls.update();
      return;
    }

    // 聚焦模式下手未检测到 → 仍然锁定相机在星星上
    if (starFocusMode && focusStarId !== null) {
      controls.enableZoom = false;
      controls.enableRotate = false;
      const star = stars.find((s) => s.id === focusStarId);
      if (star) {
        const starPos = new THREE.Vector3(...star.position);
        const smoothFactor = 1 - Math.exp(-delta * 1.5);
        controls.target.lerp(starPos, smoothFactor);
        const dir = camera.position.clone().sub(controls.target).normalize();
        const newPos = starPos.clone().add(dir.multiplyScalar(currentDistance.current));
        camera.position.lerp(newPos, smoothFactor);
      }
      controls.update();
      return;
    }

    // ============================================================
    // 正常交互模式：手部位置驱动旋转 + 捏合缩放（无需激活，手检测到即可）
    // ============================================================
    if (handDetected) {
      controls.enableZoom = false;
      controls.enableRotate = true;

      // ==== 位置驱动旋转 ====
      const DEAD_ZONE = 0.06;
      const MAX_ROT_SPEED = 2.5;
      const MAX_TILT_SPEED = 1.8;
      const MAX_ELEVATION = Math.PI * 0.4;

      const normX = (handPositionX - 0.5) * 2;
      const normY = (handPositionY - 0.5) * 2;

      const applyCurve = (v: number, deadZone: number): number => {
        if (Math.abs(v) < deadZone) return 0;
        const sign = Math.sign(v);
        const mag = (Math.abs(v) - deadZone) / (1 - deadZone);
        return sign * mag * mag;
      };

      const rotSpeed = applyCurve(normX, DEAD_ZONE) * MAX_ROT_SPEED;
      const tiltSpeed = applyCurve(-normY, DEAD_ZONE) * MAX_TILT_SPEED;

      const offset = camera.position.clone().sub(controls.target);
      const dist = offset.length();
      const horizontalDist = Math.sqrt(offset.x ** 2 + offset.z ** 2);
      const currentAzimuth = Math.atan2(offset.x, offset.z);
      const currentElevation = Math.atan2(offset.y, horizontalDist);

      const newAzimuth = currentAzimuth + rotSpeed * delta;
      const newElevation = Math.max(
        -MAX_ELEVATION,
        Math.min(MAX_ELEVATION, currentElevation + tiltSpeed * delta),
      );

      currentDistance.current = dist;

      // ==== 捏合缩放 ====
      const targetDist = 4500 - handZoomLevel * 4400;
      const zoomSmooth = 1 - Math.exp(-delta * 2.5);
      currentDistance.current += (targetDist - currentDistance.current) * zoomSmooth;

      const d = currentDistance.current;
      camera.position.set(
        controls.target.x + d * Math.cos(newElevation) * Math.sin(newAzimuth),
        controls.target.y + d * Math.sin(newElevation),
        controls.target.z + d * Math.cos(newElevation) * Math.cos(newAzimuth),
      );

      controls.update();
    } else {
      controls.enableZoom = true;
      controls.enableRotate = true;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      enableDamping
      dampingFactor={0.08}
      minDistance={10}
      maxDistance={5000}
      zoomSpeed={1.5}
    />
  );
};

export default App;
