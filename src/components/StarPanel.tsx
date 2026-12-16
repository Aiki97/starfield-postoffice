/**
 * 星穹邮局 · 选中星星信息面板（v2 设计系统）
 *
 * 支持两种数据源：
 * - selectedLetter：自己的信件（回声上送 emotionId）
 * - publicStar：他人的公开信件（匿名展示 content + 回声）
 *
 * 布局：PC = 左侧悬浮面板；手机 = 底部 Sheet（CSS 媒体查询）
 */
import { useState, useRef, useEffect } from 'react';
import { useStarStore, ECHO_LABELS, type StarLetter, type PublicStar, type EchoType, type EmotionVector } from '../store/starStore';
import type { StarData } from '../utils/parseHYG';
import { matchStarKnowledgeWithDist } from '../data/starKnowledge';
import { CONSTELLATIONS } from '../data/constellations';
import { getSkyPosition, azimuthToText, altitudeToText, DEFAULT_LOCATION } from '../utils/skyPosition';
import { starSkyPosition } from '../utils/skyProjection';
import { constellationSkyCenter, findNearestStar } from '../utils/starGuide';
import { pickEpochStar } from '../utils/tonight';
import { speak, isSpeechSynthesisSupported } from '../utils/speech';
import { track } from '../utils/telemetry';
import { sendReport } from '../utils/api';
import { EmotionTag, EMOTION_LABELS } from './EmotionTag';
import { deliveryBadge } from '../utils/deliveryState';
import s from '../App.module.css';

const TEMP_LABELS: Record<string, string> = {
  warm: '温暖', neutral: '平和', cold: '清冷',
};

const TIME_FEEL_WORD: Record<string, string> = {
  past: '回望过去', present: '就在此刻', future: '指向未来',
};

const SPECTRUM_WORD: Record<string, string> = {
  O: '炽蓝光谱', B: '蓝白光谱', A: '银白光谱',
  F: '暖白光谱', G: '暖金光谱', K: '橙黄光谱', M: '绯红光谱',
};

const intensityWord = (v: number): string =>
  v >= 8 ? '强烈的情绪' : v >= 6 ? '明显的情绪' : v >= 4 ? '中等强度' : '轻微的情绪';

/** 举报原因（与服务端 /api/reports 白名单一致） */
const REPORT_REASONS = [
  { key: 'spam', label: '垃圾广告' },
  { key: 'abuse', label: '攻击辱骂' },
  { key: 'sensitive', label: '敏感不适' },
  { key: 'other', label: '其他' },
] as const;

interface StarPanelProps {
  star: StarData;
  letter: StarLetter | null;
  publicStar: PublicStar | null;
  onEcho: (echoType: EchoType) => void;
  onClose: () => void;
}

export const StarPanel = ({ star, letter, publicStar, onEcho, onClose }: StarPanelProps) => {
  const hasEchoSent = useStarStore((st) => st.hasEchoSent);
  const kidMode = useStarStore((st) => st.kidMode);
  const collections = useStarStore((st) => st.collections);
  const toggleCollect = useStarStore((st) => st.toggleCollect);
  const hasCollected = useStarStore((st) => st.hasCollected);
  const markStarVisited = useStarStore((st) => st.markStarVisited);
  const stars = useStarStore((st) => st.stars);
  const setViewMode = useStarStore((st) => st.setViewMode);
  const setSkyEpoch = useStarStore((st) => st.setSkyEpoch);
  const setConstellationFocus = useStarStore((st) => st.setConstellationFocus);
  const markConstellationVisited = useStarStore((st) => st.markConstellationVisited);
  const setCameraTarget = useStarStore((st) => st.setCameraTarget);
  const setCameraTargetEmotion = useStarStore((st) => st.setCameraTargetEmotion);
  const starNames = useStarStore((st) => st.starNames);
  const setName = useStarStore((st) => st.setName);
  const [naming, setNaming] = useState(false);
  const [nameInput, setNameInput] = useState('');
  // 举报：先选原因再提交，成功后就地折叠（不再用 confirm/alert 打断沉浸）
  const hidePublicStar = useStarStore((st) => st.hidePublicStar);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<string>('other');
  const [reportStatus, setReportStatus] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [reportError, setReportError] = useState('');

  // 自己的信件或他人公开信件（优先自己的）
  const activeLetter = letter ?? publicStar;
  const isOwn = Boolean(letter);
  const emotion: EmotionVector | undefined = activeLetter?.emotion;
  const sealed = Boolean(letter?.capsuleOpenAt && Date.now() < letter.capsuleOpenAt);

  // 回声去重 key（自己的用 emotionId，他人的用 emotion id）
  const echoKeyFor = (type: EchoType): string | null => {
    if (!activeLetter) return null;
    const id = letter?.emotionId ?? publicStar?.id;
    if (id === undefined) return null;
    return (letter ? 'letter:' : 'public:') + String(id) + ':' + type;
  };

  // 星光档案：真实恒星知识匹配（星座/神话/中国星宿/诗词）
  // HYG 的 ra 是「小时」，知识库是「度」，这里先 ×15 再匹配
  const knowledge = matchStarKnowledgeWithDist(star.ra * 15, star.dec);
  // 查看知识卡埋点（只带星名，一次；副作用放 useEffect，避免 StrictMode 双渲染重复上报）
  const knowledgeTracked = useRef<string | null>(null);
  useEffect(() => {
    if (knowledge && knowledgeTracked.current !== knowledge.knowledge.name) {
      knowledgeTracked.current = knowledge.knowledge.name;
      track('knowledge_viewed', { starName: knowledge.knowledge.name });
      markStarVisited(knowledge.knowledge.name);
    }
  }, [knowledge, markStarVisited]);

  // 这颗星的诗意名字：用户命名 > 知识库名 > 情绪之星
  const poeticName = starNames[star.id] || knowledge?.knowledge.name || (emotion ? `${EMOTION_LABELS[emotion.type] || '未命名'}之星` : '未命名的星');
  const distanceLy = (star.distance * 3.262).toFixed(1);
  const spectrumKey = (star.spectrum || '').trim()[0]?.toUpperCase() || '';

  // 探索发现：从一颗星认识它所在的星座，而不是一开始就把 88 条线铺满天空
  const constellation = knowledge
    ? CONSTELLATIONS.find((c) => c.nameZh === knowledge.knowledge.constellation)
    : undefined;

  const discoverConstellation = () => {
    if (!constellation) return;
    setViewMode('sky');
    setSkyEpoch(null);
    setCameraTargetEmotion(null);
    setConstellationFocus(constellation.id);
    markConstellationVisited(constellation.id);
    setCameraTarget(constellationSkyCenter(constellation));
    track('constellation_discovered', {
      constellationId: constellation.id,
      starName: knowledge?.knowledge.name,
    });
    onClose();
  };

  /** 把这封信写下的那一刻，还原成当时当地的星空 */
  const goLetterSky = () => {
    if (!activeLetter) return;
    const when = new Date(activeLetter.createdAt);
    const pick = pickEpochStar(when, DEFAULT_LOCATION);
    const hit = findNearestStar(stars, pick.knowledge.ra, pick.knowledge.dec, 1.2);
    setViewMode('sky');
    setSkyEpoch({
      time: activeLetter.createdAt,
      lat: DEFAULT_LOCATION.lat,
      lng: DEFAULT_LOCATION.lng,
    });
    setCameraTargetEmotion(null);
    setCameraTarget(
      hit ? starSkyPosition(hit.star) : starSkyPosition(pick.knowledge),
    );
    track('sky_time_letter');
    onClose();
  };

  return (
    <div className={s.starPanel}>
      <button className={s.starPanelClose} onClick={onClose} title="收起">✕</button>

      {/* 头部：星表编号（眼科标签）+ 诗意星名（大标题） */}
      <div className={s.spHead}>
        <div className={s.spEyebrow}>
          <span className={s.spStarIco}>✦</span>
          HYG-{star.id}
          {!isOwn && <span className={s.spSub}>· 来自远方的星穹</span>}
        </div>
        <h4 className={s.spName}>「{poeticName}」</h4>
      </div>

      {/* 情绪 + 匿名标识 */}
      {emotion && (
        <div className={s.spMeta}>
          <EmotionTag type={emotion.type} />
          <span className={s.m}>{isOwn ? '我的恒星' : '匿名星穹'}</span>
          {sealed && <span className={s.m} style={{ color: 'var(--violet)' }}>⏳ 封印中</span>}
          {deliveryBadge(letter?.delivery) && (
            <span className={s.m} style={{ color: 'var(--violet)' }}>
              {deliveryBadge(letter?.delivery)}
            </span>
          )}
        </div>
      )}

      {/* 恒星参数 + 情绪映射可视化 */}
      <div className={s.spMeta}>
        <span className={s.m}>光谱型 <b>{star.spectrum || '—'}</b></span>
        <span className={s.m}>视星等 <b>{star.magnitude.toFixed(2)}</b></span>
        <span className={s.m}>距离 <b>{distanceLy} 光年</b></span>
      </div>
      {emotion && (
        <div className={s.spMap}>
          <span className={s.m}>{EMOTION_LABELS[emotion.type] || '心声'} → {SPECTRUM_WORD[spectrumKey] || '未知光谱'}</span>
          <span className={s.m}>{intensityWord(emotion.intensity)} → 视星等 {star.magnitude.toFixed(2)}</span>
          <span className={s.m}>{TIME_FEEL_WORD[emotion.timeFeel] || '就在此刻'} → {distanceLy} 光年</span>
        </div>
      )}

      <div className={s.spDivider} />

      {/* 信件内容（自己的或他人的匿名内容；儿童科普模式隐藏他人内容） */}
      {activeLetter && (isOwn || !kidMode) && (
        <div style={{ position: 'relative' }}>
          {isSpeechSynthesisSupported() && !sealed && (
            <button
              className={s.spSpeak}
              style={{ position: 'absolute', right: 0, top: 0 }}
              onClick={() => speak(activeLetter.content)}
              title="朗读这封信"
            >
              ◍
            </button>
          )}
          {sealed ? (
            <div className={`${s.spLetter} ${s.capsuled}`}>
              ◷ 这封信寄给未来的自己，封印中 ·{' '}
              {Math.max(0, Math.ceil((letter!.capsuleOpenAt! - Date.now()) / 86400000))} 天后开启
            </div>
          ) : (
            <>
              <div className={s.spLetter}>“{activeLetter.content}”</div>
              <button className={s.spTimeBtn} onClick={goLetterSky}>
                ◷ 回到写下这封信时的星空
              </button>
            </>
          )}
        </div>
      )}

      {/* 情绪细节（紧贴信件：先懂"你的感受"）（儿童模式隐藏） */}
      {emotion && !kidMode && (
        <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 12, letterSpacing: 0.3 }}>
          {TEMP_LABELS[emotion.temperature]} · 强度 {emotion.intensity}/10 · 重量 {emotion.weight}/10 ·{' '}
          {emotion.timeFeel === 'past' ? '回望' : emotion.timeFeel === 'future' ? '展望' : '此刻'}
        </div>
      )}

      {/* 星光档案：星座/星系/文化知识（自由探索的知识层） */}
      {knowledge && (
        <div className={s.spKnowledge}>
          <div className={s.spKnowledgeHead}>
            <span className={s.spKnowledgeTitle}>✦ 星光档案</span>
            {constellation ? (
              <button
                className={s.spKnowledgeConst}
                onClick={discoverConstellation}
                title={`发现${constellation.nameZh}，看看它的轮廓`}
              >
                {knowledge.knowledge.constellation} · {knowledge.knowledge.constellationEn}
                <span className={s.spDiscover}>发现 →</span>
              </button>
            ) : (
              <span className={s.spKnowledgeConst}>
                {knowledge.knowledge.constellation} · {knowledge.knowledge.constellationEn}
              </span>
            )}
            <button
              className={`${s.spCollect} ${hasCollected(knowledge.knowledge.name) ? s.on : ''}`}
              onClick={() => {
                const willCollect = !hasCollected(knowledge.knowledge.name);
                toggleCollect(knowledge.knowledge);
                track(willCollect ? 'collect_added' : 'collect_removed', { starName: knowledge.knowledge.name });
              }}
              title={hasCollected(knowledge.knowledge.name) ? '已收藏，再点取消' : '收藏到星图百科'}
            >
              {hasCollected(knowledge.knowledge.name) ? '✦ 已收藏' : '☆ 收藏'}
            </button>
          </div>
          <div className={s.spKName}>
            {poeticName}
            <span className={s.en}>
              {starNames[star.id] ? knowledge.knowledge.name + ' · ' : ''}{knowledge.knowledge.westernName}
            </span>
          </div>
          <div className={s.spKMeta}>
            视星等 {knowledge.knowledge.magnitude.toFixed(2)} · 距离 {knowledge.knowledge.distanceLy} 光年 ·{' '}
            {knowledge.knowledge.spectralType}
          </div>
          <div className={s.spKBody}>
            <div><b className={s.kSci}>科学档案</b> {knowledge.knowledge.science}</div>
            {knowledge.knowledge.mythology && (
              <div className={s.row}><b className={s.kMyth}>神话传说</b> {knowledge.knowledge.mythology}</div>
            )}
            {knowledge.knowledge.china && (
              <div className={s.row}><b className={s.kCn}>中国星宿</b> {knowledge.knowledge.china}</div>
            )}
            {knowledge.knowledge.poem && (
              <div className={`${s.row} ${s.kPoem}`}>「{knowledge.knowledge.poem}」</div>
            )}
          </div>
        </div>
      )}

      {/* 命名这颗星（认领感：自由探索的"拥有"维度） */}
      {isOwn && !kidMode && (
        <div className={s.spActions}>
          {naming ? (
            <>
              <input
                className={s.spInput}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="给它起个名字"
                maxLength={12}
                autoFocus
              />
              <button
                className={s.spMiniBtn}
                onClick={() => {
                  if (nameInput.trim()) setName(star.id, nameInput.trim());
                  setNaming(false);
                }}
              >
                命名
              </button>
            </>
          ) : (
            <button
              className={s.spNameBtn}
              onClick={() => {
                setNameInput(starNames[star.id] || '');
                setNaming(true);
              }}
            >
              {starNames[star.id] ? `✦ 已命名：${starNames[star.id]}（点击修改）` : '✎ 为这颗星命名'}
            </button>
          )}
        </div>
      )}

      {/* 回声（自己或他人的星星；儿童模式隐藏） */}
      {activeLetter && !kidMode && !sealed && (
        <div className={s.echoSection}>
          <div className={s.echoTitle}>
            来自远方的回声
            <span className={s.n}>
              {(Object.values(activeLetter.echoes).reduce((a, b) => a + b, 0))} 条
            </span>
          </div>
          <div className={s.echoButtons}>
            {(Object.keys(ECHO_LABELS) as EchoType[]).map((key) => {
              const sent = echoKeyFor(key) ? hasEchoSent(echoKeyFor(key)!) : false;
              return (
                <button
                  key={key}
                  className={s.echoBtn}
                  disabled={sent}
                  onClick={() => !sent && onEcho(key)}
                  title={sent ? '你已经回应过这份心情了' : ECHO_LABELS[key]}
                >
                  {ECHO_LABELS[key]}
                  <span className={s.cnt}>{activeLetter.echoes[key]}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 举报（他人星穹：举报 → 折叠的内容安全闭环） */}
      {publicStar && !kidMode && (
        <div className={s.spActions} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          {reportStatus === 'done' ? (
            <div className={s.m} style={{ color: 'var(--text-2)' }}>
              ⚑ 已收到举报，感谢你守护这片星穹
            </div>
          ) : reportOpen ? (
            <div>
              <div className={s.m} style={{ marginBottom: 8 }}>选择举报原因（匿名提交）</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {REPORT_REASONS.map((r) => (
                  <button
                    key={r.key}
                    className={`${s.spMiniBtn} ${reportReason === r.key ? s.on : ''}`}
                    onClick={() => setReportReason(r.key)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              {reportError && (
                <div className={s.m} style={{ color: '#e07a7a', marginBottom: 8 }}>{reportError}</div>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className={s.spMiniBtn}
                  disabled={reportStatus === 'sending'}
                  onClick={() => {
                    if (!publicStar) return;
                    setReportStatus('sending');
                    setReportError('');
                    sendReport(publicStar.id, reportReason)
                      .then(() => {
                        setReportStatus('done');
                        // 先让用户看到反馈，再折叠并从本地星穹移除
                        window.setTimeout(() => {
                          hidePublicStar(publicStar.id);
                          onClose();
                        }, 1200);
                      })
                      .catch((e: Error) => {
                        setReportStatus('error');
                        setReportError(e.message || '举报失败，请稍后再试');
                      });
                  }}
                >
                  {reportStatus === 'sending' ? '提交中…' : '提交举报'}
                </button>
                <button
                  className={s.spGhostBtn}
                  onClick={() => {
                    setReportOpen(false);
                    setReportError('');
                  }}
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <button className={s.spGhostBtn} onClick={() => setReportOpen(true)}>
              ⚑ 举报该星穹
            </button>
          )}
        </div>
      )}

      {/* 天文参数（折叠：留给想了解真实宇宙的人） */}
      <details className={s.spDetails}>
        <summary>◈ 查看这颗星的真实数据</summary>
        <div className={s.spDataGrid}>
          <span>距离</span><span className={s.v}>{(star.distance * 3.262).toFixed(1)} 光年</span>
          <span>视星等</span><span className={s.v}>{star.magnitude.toFixed(2)}</span>
          <span>光谱型</span><span className={s.v}>{star.spectrum || '—'}</span>
          <span>赤经 / 赤纬</span><span className={s.v}>{(star.ra * 15).toFixed(1)}° / {star.dec.toFixed(1)}°</span>
        </div>
        {/* 此刻它在天空哪里（P2-1：把"宇宙记得你"讲成人话，默认按北京估算） */}
        {(() => {
          const pos = getSkyPosition(star.ra * 15, star.dec);
          return (
            <div className={s.spSkyPos}>
              {pos.altitude > 0 ? (
                <>
                  ⌖ 现在抬头的方向：<b style={{ color: 'var(--text-1)' }}>{azimuthToText(pos.azimuth)}方</b>
                  ，{altitudeToText(pos.altitude)}。
                </>
              ) : (
                <>◐ 这颗星此刻在地平线下，等晚一点，它会在{azimuthToText(pos.azimuth)}方升起。</>
              )}
              <div className={s.hint}>按北京时间估算 · 真实位置以仰望为准</div>
            </div>
          );
        })()}
      </details>
    </div>
  );
};
