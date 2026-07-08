import { useEffect, useRef, useCallback } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import { Starfield } from './components/Starfield';
import { LetterModal } from './components/LetterModal';
import { useStarStore, ECHO_LABELS, type EmotionVector } from './store/starStore';
import type { EchoType } from './store/starStore';
import { parseHYG } from './utils/parseHYG';
import { generateStarCatalog } from './utils/starCatalogGenerator';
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

  // 加载星表
  useEffect(() => {
    setLoading(true);
    fetch('/hygdata_v3.csv')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((text) => {
        const firstLine = text.split('\n')[0];
        if (firstLine.includes('"ra"') || firstLine.includes('"mag"')) {
          const data = parseHYG(text);
          setStars(data);
          console.log(`✨ 成功加载真实星表：${data.length.toLocaleString()} 颗恒星`);
        } else {
          throw new Error('CSV 格式无效');
        }
      })
      .catch((err) => {
        console.warn('HYG 星表加载失败:', err.message);
        const data = generateStarCatalog(50000);
        setStars(data);
      })
      .finally(() => setLoading(false));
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
          {stars.length.toLocaleString()} 颗真实恒星 · 拖拽旋转 · 滚轮缩放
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
    </div>
  );
}

/**
 * 相机飞向目标恒星
 */
const CameraFlyToStar = () => {
  const cameraTarget = useStarStore((state) => state.cameraTarget);
  const setCameraTarget = useStarStore((state) => state.setCameraTarget);
  const controlsRef = useRef<any>(null);
  const { camera } = useThree();
  const animating = useRef(false);

  useEffect(() => {
    if (cameraTarget && !animating.current) {
      animating.current = true;

      const targetPos = new THREE.Vector3(
        cameraTarget[0] * 0.6,
        cameraTarget[1] * 0.6 + 30,
        cameraTarget[2] * 0.6 + 80,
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
  }, [cameraTarget, camera, setCameraTarget]);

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
