import { useEffect, useRef, useCallback, useState } from 'react';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { Starfield } from './components/Starfield';
import { MyStarGlows } from './components/MyStarGlows';
import { Phq9Card } from './components/Phq9Card';
import { MoodNote } from './components/MoodNote';
import { GalaxySpiral } from './components/GalaxySpiral';
import { PublicStarGlows } from './components/PublicStarGlows';
import { ShootingStarFX } from './components/ShootingStarFX';
import { HandZoom } from './components/HandZoom';
import { TouchGestures } from './components/TouchGestures';
import { LetterModal } from './components/LetterModal';
import { StarPanel } from './components/StarPanel';
import { ConstellationLines } from './components/ConstellationLines';
import { CONSTELLATIONS, STAR_MANSIONS, type Constellation3D } from './data/constellations';
import { StarEncyclopedia } from './components/StarEncyclopedia';
import { useStarStore, ECHO_LABELS, type EmotionVector, type StarLetter, type PublicStar } from './store/starStore';
import type { EchoType } from './store/starStore';
import { parseHYG, type StarData } from './utils/parseHYG';
import { generateStarCatalog } from './utils/starCatalogGenerator';
import { loadStarsBinary, loadStarsCSV } from './utils/starLoader';
import { getPublicStars, getMyStars, sendEcho as sendEchoAPI } from './utils/api';
import { liveSubscribe } from './utils/live';
import { speak, isSpeechSynthesisSupported } from './utils/speech';
import { track } from './utils/telemetry';
import * as THREE from 'three';
import s from './App.module.css';

/** 星座查看埋点（独立组件避免重复触发） */
const ConstellationTrack = ({ id }: { id: string | null }) => {
  const prev = useRef<string | null>(null);
  useEffect(() => {
    if (id && id !== prev.current) {
      prev.current = id;
      track('constellation_viewed', { constellationId: id });
    }
    if (!id) prev.current = null;
  }, [id]);
  return null;
};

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
  const removeEcho = useStarStore((state) => state.removeEcho);
  const mergeLetters = useStarStore((state) => state.mergeLetters);
  const hasEchoSent = useStarStore((state) => state.hasEchoSent);
  const markEchoSent = useStarStore((state) => state.markEchoSent);
  const publicStars = useStarStore((state) => state.publicStars);
  const sendPublicEcho = useStarStore((state) => state.sendEcho);
  const removePublicEcho = useStarStore((state) => state.removePublicEcho);
  const setCameraTarget = useStarStore((state) => state.setCameraTarget);
  const starFocusMode = useStarStore((state) => state.starFocusMode);
  const focusStarId = useStarStore((state) => state.focusStarId);
  const setStarFocusMode = useStarStore((state) => state.setStarFocusMode);
  const setFocusStarId = useStarStore((state) => state.setFocusStarId);
  const setCameraTargetEmotion = useStarStore((state) => state.setCameraTargetEmotion);
  const constellationFocus = useStarStore((state) => state.constellationFocus);
  const setConstellationFocus = useStarStore((state) => state.setConstellationFocus);
  const kidMode = useStarStore((state) => state.kidMode);
  const setKidMode = useStarStore((state) => state.setKidMode);
  const domainName = useStarStore((state) => state.domainName);
  const setDomainName = useStarStore((state) => state.setDomainName);
  const largeFont = useStarStore((state) => state.largeFont);
  const setLargeFont = useStarStore((state) => state.setLargeFont);
  const showConstellations = useStarStore((state) => state.showConstellations);
  const setShowConstellations = useStarStore((state) => state.setShowConstellations);
  const [encyclopediaOpen, setEncyclopediaOpen] = useState(false);
  const [domainEditing, setDomainEditing] = useState(false);
  const [domainInput, setDomainInput] = useState('');
  // 首屏收敛：更多功能菜单（一次只暴露写信主行动）
  const [menuOpen, setMenuOpen] = useState(false);
  const [phq9Open, setPhq9Open] = useState(false);
  // 首次进入引导语（会话内一次，几秒后淡出）
  const [introVisible, setIntroVisible] = useState(false);
  // 今日星穹来信：用户主动关闭后本会话不再打扰
  const [dailyDismissed, setDailyDismissed] = useState(false);
  // 实时在线人数（/ws/live presence）
  const [online, setOnline] = useState(0);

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
      })
      .catch((err) => {
        loadStarsCSV()
          .then((data) => {
            setStars(data);
            setLoading(false);
          })
          .catch((csvErr) => {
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
              id: item.id,
              starId: item.star_id,
              content: item.content,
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
        }
      })
      .catch(() => {
      });
  }, []);

  // 大字体模式：作用于整个文档（zoom 全局放大）+ 埋点
  useEffect(() => {
    document.documentElement.classList.toggle('font-large', largeFont);
    if (largeFont) track('font_large_on');
    else track('font_large_off');
  }, [largeFont]);

  // 首次进入引导语：星空就绪后显示一次（本次会话内），几秒后淡出
  useEffect(() => {
    if (loading || stars.length === 0) return;
    if (sessionStorage.getItem('intro-shown')) return;
    sessionStorage.setItem('intro-shown', '1');
    setIntroVisible(true);
    const t = setTimeout(() => setIntroVisible(false), 4200);
    return () => clearTimeout(t);
  }, [loading, stars.length]);

  // 实时通道：在线人数 + 他人在星海里写下新信（流星）
  useEffect(() => {
    return liveSubscribe((msg) => {
      if (msg.type === 'presence') {
        setOnline(msg.online);
      } else if (msg.type === 'shootingstar') {
        useStarStore.getState().addShootingStar(msg);
      }
    });
  }, []);

  // 匿名行为埋点：会话与页面（不含任何内容）
  useEffect(() => {
    track('page_view', { page: 'index' });
    track('session_start');
    const onLeave = () => track('session_end');
    window.addEventListener('pagehide', onLeave);
    return () => window.removeEventListener('pagehide', onLeave);
  }, []);

  // 启动时合并后端"我的星图"到本地（修复：换设备/清缓存后信件丢失）
  useEffect(() => {
    getMyStars()
      .then((data) => {
        if (data.length === 0) return;
        const remoteLetters: StarLetter[] = data.map((item) => ({
          starId: item.star_id,
          content: item.content,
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
          isPublic: item.is_public === 1,
          emotionId: item.id,
        }));
        mergeLetters(remoteLetters);
      })
      .catch(() => {
      });
  }, [mergeLetters]);

  // 查找选中星星对应的信件（自己的）
  const selectedLetter = selectedStar
    ? letters.find((l) => l.starId === selectedStar.id)
    : null;

  // 查找选中星星对应的他人公开信件（"他人星穹"功能，修复：原数据加载但从未展示）
  const publicStar = selectedStar
    ? publicStars.find((p) => p.starId === selectedStar.id) ?? null
    : null;

  // 回声处理：本地去重 + 乐观更新 + 失败回滚（修复：误传 starId 与无限重复发送）
  const handleEcho = useCallback(
    (echoType: EchoType) => {
      if (!selectedStar) return;

      if (selectedLetter) {
        // 自己的星星：用后端 emotionId 上送
        const key = `letter:${selectedLetter.emotionId ?? selectedStar.id}:${echoType}`;
        if (hasEchoSent(key)) return;
        addEcho(selectedStar.id, echoType); // 乐观更新
        sendEchoAPI(selectedLetter.emotionId ?? selectedStar.id, echoType)
          .then(() => markEchoSent(key))
          .catch(() => {
            // 后端失败：回滚本地计数（409 已在 api 层静默）
            removeEcho(selectedStar.id, echoType);
          });
      } else if (publicStar) {
        // 他人的星星：emotionId = publicStar.id
        const key = `public:${publicStar.id}:${echoType}`;
        if (hasEchoSent(key)) return;
        sendPublicEcho(publicStar.id, echoType); // 乐观更新
        sendEchoAPI(publicStar.id, echoType)
          .then(() => markEchoSent(key))
          .catch(() => {
            removePublicEcho(publicStar.id, echoType);
          });
      }
    },
    [selectedStar, selectedLetter, publicStar, addEcho, removeEcho, hasEchoSent, markEchoSent, sendPublicEcho, removePublicEcho],
  );



  // 点击侧栏信件 → 飞向对应星星
  const flyToLetterStar = (starId: number) => {
    const star = stars.find((s) => s.id === starId);
    if (star) {
      setSelectedStar(star);
      setCameraTarget(star.position);
    }
  };

  // 飞向最近写的星星（"找找我那颗星"）
  const flyToLastStar = () => {
    if (letters.length === 0) return;
    const lastLetter = letters[letters.length - 1];
    const star = stars.find((s) => s.id === lastLetter.starId);
    if (star) {
      setCameraTarget(star.position);
      setFocusStarId(star.id);
      setCameraTargetEmotion(lastLetter.emotion.type);
    }
  };

  return (
    <div className={s.app}>
      {/* 加载 */}
      {loading && (
        <div className={s.loading}>
          <div className={s.loadingIcon}>🌌</div>
          星星们正在赶来的路上…
          <br />
          <span className={s.loadingSub}>把夜空一片片铺开，稍等片刻</span>
        </div>
      )}

      {/* 3D 画布 */}
      <Canvas style={{ background: '#000000' }}>
        <PerspectiveCamera makeDefault position={[0, 500, 1500]} fov={60} near={1} far={10000} />
        <CameraFlyToStar />
        <GalaxySpiral />
        <Starfield />
        {/* 我的星：认领过的星星带着情绪色常驻发光（点击可打开） */}
        <MyStarGlows />
        {/* 首屏点缀：他人的星（让宇宙不空） */}
        {!kidMode && <PublicStarGlows />}
        {/* 实时流星：有人新认领了星星 */}
        {!kidMode && <ShootingStarFX />}
        {/* 星座连线（真实 88 星座，与恒星同一坐标空间；默认关闭，避免干扰银河沉浸感） */}
        <ConstellationLines
          visible={showConstellations}
          highlightedId={constellationFocus}
          onSelect={(id) => setConstellationFocus(id)}
        />
      </Canvas>

      {/* 顶部导航（首屏收敛：只留 logo 与"更多"菜单，主行动交给写信按钮） */}
      <div className={s.topbar}>
        <div className={s.logo}>
          <span className={s.logoDot} />
          星穹邮局
        </div>
        <div className={s.topActions}>
          {menuOpen && <div className={s.menuBackdrop} onClick={() => setMenuOpen(false)} />}
          <button
            className={s.menuBtn}
            onClick={() => setMenuOpen(!menuOpen)}
            title="更多功能"
          >
            ···
          </button>
          {menuOpen && (
            <div className={s.menuPop}>
              {letters.length > 0 && (
                <button
                  className={s.menuItem}
                  onClick={() => { setMenuOpen(false); flyToLastStar(); }}
                  title="飞向我最近写的星星"
                >
                  <span className={s.menuIcon}>⭐</span> 找找我那颗星
                </button>
              )}
              <button
                className={s.menuItem}
                style={largeFont ? { color: '#ffb078' } : undefined}
                onClick={() => { setMenuOpen(false); setLargeFont(!largeFont); }}
              >
                <span className={s.menuIcon}>字</span>
                {largeFont ? '关闭大字体模式' : '开启大字体模式'}
              </button>
              <button
                className={s.menuItem}
                style={kidMode ? { color: '#8affc0' } : undefined}
                onClick={() => {
                  setMenuOpen(false);
                  setKidMode(!kidMode);
                  track(!kidMode ? 'kid_mode_on' : 'kid_mode_off');
                }}
              >
                <span className={s.menuIcon}>{kidMode ? '🌱' : '🌙'}</span>
                {kidMode ? '关闭儿童科普模式' : '儿童科普模式'}
              </button>
              <button
                className={s.menuItem}
                style={showConstellations ? { color: '#9cc8ff' } : undefined}
                onClick={() => {
                  setMenuOpen(false);
                  setShowConstellations(!showConstellations);
                  track(!showConstellations ? 'constellations_on' : 'constellations_off');
                }}
              >
                <span className={s.menuIcon}>✦</span>
                {showConstellations ? '关闭星座连线' : '星座连线'}
              </button>
              <button
                className={s.menuItem}
                onClick={() => { setMenuOpen(false); setEncyclopediaOpen(true); }}
              >
                <span className={s.menuIcon}>📚</span> 星图百科
              </button>
              <button
                className={s.menuItem}
                onClick={() => { setMenuOpen(false); setPhq9Open(true); }}
              >
                <span className={s.menuIcon}>⚖</span> 心情自评
              </button>
              <button
                className={s.menuItem}
                onClick={() => { setMenuOpen(false); setIsSidebarOpen(true); }}
              >
                <span className={s.menuIcon}>☁</span> 我的星图
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 首次进入引导语 */}
      {introVisible && (
        <div className={s.intro}>
          写一封信，宇宙会为你留下一颗星
        </div>
      )}

      {/* 写信按钮 */}
      {!loading && (
        <button className={s.writeBtn} onClick={() => setIsLetterOpen(true)}>
          ✨ 把不敢说出口的话，交给星星
        </button>
      )}

      {/* 今日星穹来信：首屏 3 封最近的匿名来信（让宇宙不空 + 被看见的入口） */}
      {!loading && stars.length > 0 && !kidMode && publicStars.length > 0 && !dailyDismissed && !isSidebarOpen && !selectedStar && (
        <DailyLettersCard onClose={() => setDailyDismissed(true)} />
      )}

      {/* 左下角信息 */}
      {!loading && stars.length > 0 && (
        <div className={s.starInfo}>
          {stars.length.toLocaleString()} 颗真实恒星 · 滑动旋转 · 双指缩放
        </div>
      )}
      {/* 实时在线（隐含"有人也在这片星空下"） */}
      {online > 1 && !loading && (
        <div className={s.liveBadge}>✨ {online} 人此刻在这片星空下</div>
      )}
      {starFocusMode && focusStarId !== null && (
        <div className={s.focusBanner}>
          ⭐ 这是你的星星 · 点击星星可以打开它 · 长按 0.8 秒离开
        </div>
      )}

      {/* 操作指引（人话版） */}
      {!loading && stars.length > 0 && (
        <div className={s.gestureGuide}>
          <span>👆 拖动旋转视角</span>
          <span>🤏 缩放远近</span>
          <span>🖱 点击星星，看它的故事</span>
        </div>
      )}

      {/* 选中星星信息面板（自己的信件 + 他人星穹） */}
      {selectedStar && !isSidebarOpen && (selectedLetter || publicStar) && (
        <StarPanel
          star={selectedStar}
          letter={selectedLetter ?? null}
          publicStar={publicStar}
          onEcho={handleEcho}
          onClose={() => setSelectedStar(null)}
        />
      )}

      {/* 侧栏：我的星图 */}
      {isSidebarOpen && (
        <div className={s.sidebar}>
          <div className={s.sidebarHeader}>
            {domainEditing ? (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flex: 1 }}>
                <input
                  value={domainInput}
                  onChange={(e) => setDomainInput(e.target.value)}
                  maxLength={16}
                  autoFocus
                  placeholder="星域名称"
                  style={{
                    flex: 1,
                    background: 'rgba(20,30,50,0.6)',
                    border: '1px solid rgba(100,140,200,0.3)',
                    borderRadius: 8,
                    padding: '4px 8px',
                    color: '#d8e4f4',
                    fontSize: 13,
                    outline: 'none',
                  }}
                />
                <button
                  onClick={() => {
                    if (domainInput.trim()) setDomainName(domainInput.trim());
                    setDomainEditing(false);
                  }}
                  style={{
                    border: '1px solid rgba(255,215,154,0.4)',
                    background: 'rgba(255,215,154,0.15)',
                    color: '#ffd79a',
                    borderRadius: 8,
                    padding: '4px 10px',
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  保存
                </button>
              </div>
            ) : (
              <span
                className={s.sidebarTitle}
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setDomainInput(domainName);
                  setDomainEditing(true);
                }}
                title="点击重命名你的星域"
              >
                {domainName}
              </span>
            )}
            <button
              className={s.sidebarClose}
              onClick={() => setIsSidebarOpen(false)}
            >
              ✕
            </button>
          </div>
          {/* 情绪小记：低落信号时给一句温柔的回应（无信号不出现） */}
          <MoodNote />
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
                    {letter.capsuleOpenAt && (
                      <span style={{ color: '#c8a0ff', marginLeft: 6 }}>
                        {Date.now() < letter.capsuleOpenAt ? '⏳ 时间胶囊' : '📬 已解封'}
                      </span>
                    )}
                  </div>
                  {letter.capsuleOpenAt && Date.now() < letter.capsuleOpenAt ? (
                    <div className={s.letterCardContent} style={{ color: '#5a7090', fontStyle: 'italic' }}>
                      🔒 这封信寄给未来的自己，封印中 ·{' '}
                      {Math.max(0, Math.ceil((letter.capsuleOpenAt - Date.now()) / 86400000))} 天后开启
                    </div>
                  ) : (
                    <div className={s.letterCardContent}>{letter.content}</div>
                  )}
                  <div className={s.letterCardFooter}>
                    {isSpeechSynthesisSupported() && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          speak(letter.content);
                        }}
                        title="朗读这封信"
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#5a7090',
                          fontSize: 13,
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      >
                        🔊
                      </button>
                    )}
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

      {/* 星座信息面板：点击星座连线后展示档案 + 中国星宿 */}
      {constellationFocus && (
        <ConstellationPanel
          id={constellationFocus}
          onClose={() => setConstellationFocus(null)}
        />
      )}
      {/* 星座查看埋点 */}
      <ConstellationTrack id={constellationFocus} />

      {/* 星图百科：已收藏的星光碎片 */}
      {encyclopediaOpen && (
        <StarEncyclopedia onClose={() => setEncyclopediaOpen(false)} />
      )}

      {phq9Open && <Phq9Card onClose={() => setPhq9Open(false)} />}

      <LetterModal />
      <HandZoom />
      <TouchGestures />
    </div>
  );
}

/** 今日星穹来信：首屏展示最近的几封匿名来信，点击飞向那颗星 */
const DailyLettersCard = ({ onClose }: { onClose: () => void }) => {
  const publicStars = useStarStore((s) => s.publicStars);
  const stars = useStarStore((s) => s.stars);
  const setSelectedStar = useStarStore((s) => s.setSelectedStar);
  const setCameraTarget = useStarStore((s) => s.setCameraTarget);
  const pick = [...publicStars].sort((a, b) => b.createdAt - a.createdAt).slice(0, 3);
  const fly = (p: PublicStar) => {
    const star = stars.find((x) => x.id === p.starId);
    if (!star) return;
    setSelectedStar(star);
    setCameraTarget(star.position);
  };
  return (
    <div className={s.dailyCard}>
      <div className={s.dailyHeader}>
        <span className={s.dailyTitle}>今日星穹来信</span>
        <button className={s.dailyClose} onClick={onClose} title="关闭">✕</button>
      </div>
      {pick.map((p) => {
        const total = Object.values(p.echoes).reduce((a, b) => a + b, 0);
        return (
          <button key={String(p.id)} className={s.dailyItem} onClick={() => fly(p)}>
            <span className={s.dailyEmo}>{EMOTION_LABELS[p.emotion.type] || '心声'}</span>
            <span className={s.dailyText}>
              “{p.content.slice(0, 22)}{p.content.length > 22 ? '…' : ''}”
            </span>
            <span className={s.dailyEcho}>{total > 0 ? `${total} 个回声` : '去看看'}</span>
          </button>
        );
      })}
    </div>
  );
};

/** 星座信息面板（神话 + 面积 + 关联中国星宿） */
const ConstellationPanel = ({ id, onClose }: { id: string; onClose: () => void }) => {
  const cons = CONSTELLATIONS.find((x) => x.id === id);
  if (!cons) return null;
  return (
    <div className={s.starPanel} style={{ bottom: 120, right: 24, width: 340, maxHeight: '70vh', overflowY: 'auto' }}>
      <button className={s.starPanelClose} onClick={onClose}>✕</button>
      <div className={s.starPanelId}>星座档案 · {cons.nameEn}</div>
      <div className={s.starPanelName}>
        {cons.nameZh}
        <span style={{ fontSize: 12, color: '#5a7090', marginLeft: 8 }}>
          {cons.id} · 面积排名第 {cons.rank}
        </span>
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.8, color: '#a0b8d8', marginBottom: 12 }}>
        {cons.mythology}
      </div>

      {/* 关联中国星宿 */}
      {(() => {
        const related = STAR_MANSIONS.filter((m) => m.description.includes(cons.nameZh.slice(0, 2)) || cons.nameZh.includes(m.name));
        if (related.length === 0) return null;
        return (
          <div style={{ borderTop: '1px solid rgba(100,140,200,0.12)', paddingTop: 12 }}>
            <div style={{ fontSize: 12, color: '#4a6080', marginBottom: 8 }}>🏮 中国星宿（二十八宿）</div>
            {related.map((m) => (
              <div key={m.name} style={{ fontSize: 12, lineHeight: 1.7, color: '#c0b090', marginBottom: 6 }}>
                <b style={{ color: '#ffb080' }}>{m.direction} · {m.name}宿（{m.meaning}）</b>
                <br />
                {m.description}
              </div>
            ))}
          </div>
        );
      })()}
    </div>
  );
};

/**
 * 相机飞向目标恒星 + 手势缩放控制
 */
const CameraFlyToStar = () => {
  const cameraTarget = useStarStore((state) => state.cameraTarget);
  const setCameraTarget = useStarStore((state) => state.setCameraTarget);
  const cameraTargetEmotion = useStarStore((state) => state.cameraTargetEmotion);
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
      setStarFocusMode(true);
      setSelectedStar(null);
      focusOpenPalmStartRef.current = 0;
    }
    prevCameraTarget.current = cameraTarget;

    // 不再以 isCameraOpen 作为闸门：触摸手势与摄像头手势共用这套监听，
    // 若在此拦截，HandZoom 关闭摄像头后 TouchGestures 的旋转会同时失效
    if (animating.current) return;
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
          }
        }
      }

      // 张开手掌 → 退出聚焦模式（独立计时器，800ms）
      if (handGesture === 'openPalm') {
        if (focusOpenPalmStartRef.current === 0) {
          focusOpenPalmStartRef.current = performance.now();
        } else if (performance.now() - focusOpenPalmStartRef.current > 800) {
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
      // 2026-08 优化：死区收窄 + 速度提升，减少手势滞后感
      const DEAD_ZONE = 0.045;
      const MAX_ROT_SPEED = 3.2;
      const MAX_TILT_SPEED = 2.2;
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

      // ==== 捏合缩放（2026-08：平滑系数 2.5→3.5 更快跟手） ====
      const targetDist = 4500 - handZoomLevel * 4400;
      const zoomSmooth = 1 - Math.exp(-delta * 3.5);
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