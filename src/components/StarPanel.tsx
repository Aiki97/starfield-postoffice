/**
 * 星穹邮局 · 选中星星信息面板
 *
 * 支持两种数据源（2026-08 补完"他人星穹"功能）：
 * - selectedLetter：自己的信件（回声上送 emotionId）
 * - publicStar：他人的公开信件（匿名展示 content + 回声）
 */
import { useState, useRef, useEffect } from 'react';
import { useStarStore, ECHO_LABELS, type StarLetter, type PublicStar, type EchoType } from '../store/starStore';
import type { StarData } from '../utils/parseHYG';
import { matchStarKnowledgeWithDist } from '../data/starKnowledge';
import { getSkyPosition, azimuthToText, altitudeToText } from '../utils/skyPosition';
import { speak, stopSpeaking, isSpeechSynthesisSupported } from '../utils/speech';
import { track } from '../utils/telemetry';
import s from '../App.module.css';

const EMOTION_LABELS: Record<string, string> = {
  longing: '思念', regret: '遗憾', relief: '释然',
  anxiety: '焦虑', loneliness: '孤独', hope: '希望',
};
const TEMP_LABELS: Record<string, string> = {
  warm: '温暖', neutral: '平和', cold: '清冷',
};

interface StarPanelProps {
  star: StarData;
  letter: StarLetter | null;
  publicStar: PublicStar | null;
  onEcho: (echoType: EchoType) => void;
  onClose: () => void;
}

export const StarPanel = ({ star, letter, publicStar, onEcho, onClose }: StarPanelProps) => {
  const hasEchoSent = useStarStore((s) => s.hasEchoSent);
  const kidMode = useStarStore((s) => s.kidMode);
  const collections = useStarStore((s) => s.collections);
  const toggleCollect = useStarStore((s) => s.toggleCollect);
  const hasCollected = useStarStore((s) => s.hasCollected);
  const starNames = useStarStore((s) => s.starNames);
  const setName = useStarStore((s) => s.setName);
  const [naming, setNaming] = useState(false);
  const [nameInput, setNameInput] = useState('');

  // 自己的信件或他人公开信件（优先自己的）
  const activeLetter = letter ?? publicStar;
  const isOwn = Boolean(letter);
  const emotion = activeLetter?.emotion;

  // 回声去重 key（自己的用 emotionId，他人的用 emotion id）
  const echoKeyFor = (type: EchoType): string | null => {
    if (!activeLetter) return null;
    const id = letter?.emotionId ?? publicStar?.id;
    if (id === undefined) return null;
    return (letter ? 'letter:' : 'public:') + String(id) + ':' + type;
  };

  // 星光档案：真实恒星知识匹配（星座/神话/中国星宿/诗词）
  const knowledge = matchStarKnowledgeWithDist(star.ra, star.dec);
  // 查看知识卡埋点（只带星名，一次；副作用放 useEffect，避免 StrictMode 双渲染重复上报）
  const knowledgeTracked = useRef<string | null>(null);
  useEffect(() => {
    if (knowledge && knowledgeTracked.current !== knowledge.knowledge.name) {
      knowledgeTracked.current = knowledge.knowledge.name;
      track('knowledge_viewed', { starName: knowledge.knowledge.name });
    }
  }, [knowledge]);

  return (
    <div className={s.starPanel}>
      <button className={s.starPanelClose} onClick={onClose}>✕</button>
      <div className={s.starPanelId}>HYG-{star.id}</div>
      {emotion && (
        <div className={s.starPanelName}>
          {EMOTION_LABELS[emotion.type] || '未命名'}之星
          {!isOwn && <span style={{ fontSize: 12, color: '#5a7090', marginLeft: 8 }}>· 来自远方的星穹</span>}
        </div>
      )}

      {/* 信件内容（自己的或他人的匿名内容；儿童科普模式隐藏他人内容） */}
      {activeLetter && (isOwn || !kidMode) && (
        <div style={{ borderTop: '1px solid rgba(100,140,200,0.12)', padding: '10px 0' }}>
          {isSpeechSynthesisSupported() && (
            <button
              onClick={() => speak(activeLetter.content)}
              title="朗读这封信"
              style={{
                position: 'absolute',
                right: 24,
                border: 'none',
                background: 'transparent',
                color: '#5a7090',
                fontSize: 14,
                cursor: 'pointer',
                zIndex: 2,
              }}
            >
              🔊
            </button>
          )}
          <div
            style={{
              fontSize: 13,
              lineHeight: 1.7,
              color: '#a0b8d8',
              fontStyle: 'italic',
              maxHeight: 96,
              overflowY: 'auto',
              wordBreak: 'break-word',
              paddingRight: 28,
            }}
          >
            “{activeLetter.content}”
          </div>
        </div>
      )}

      {/* 情绪细节（紧贴信件：先懂"你的感受"）（儿童模式隐藏） */}
      {emotion && !kidMode && (
        <div style={{ fontSize: 11, color: '#4a6080', borderBottom: '1px solid rgba(100,140,200,0.12)', paddingBottom: 12 }}>
          {TEMP_LABELS[emotion.temperature]} · 强度 {emotion.intensity}/10 · 重量 {emotion.weight}/10 ·{' '}
          {emotion.timeFeel === 'past' ? '回望' : emotion.timeFeel === 'future' ? '展望' : '此刻'}
        </div>
      )}

      {/* 星光档案：星座/星系/文化知识（自由探索的知识层） */}
      {knowledge && (
        <div
          style={{
            borderTop: '1px solid rgba(100,140,200,0.12)',
            borderBottom: '1px solid rgba(100,140,200,0.12)',
            padding: '12px 0',
            margin: '4px 0 12px',
            maxHeight: 190,
            overflowY: 'auto',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#ffd79a', letterSpacing: 1 }}>
              ✦ 星光档案
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {isSpeechSynthesisSupported() && (
                <button
                  onClick={() =>
                    speak(
                      knowledge.knowledge.name + '。' +
                      knowledge.knowledge.science + (knowledge.knowledge.mythology ? knowledge.knowledge.mythology : '') +
                      (knowledge.knowledge.china ? knowledge.knowledge.china : '') +
                      (knowledge.knowledge.poem ? knowledge.knowledge.poem : ''),
                    )
                  }
                  title="朗读星光档案"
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
              <span style={{ fontSize: 10, color: '#4a6080' }}>
                {knowledge.knowledge.constellation} · {knowledge.knowledge.constellationEn}
              </span>
              <button
                onClick={() => {
                  const willCollect = !hasCollected(knowledge.knowledge.name);
                  toggleCollect(knowledge.knowledge);
                  track(willCollect ? 'collect_added' : 'collect_removed', { starName: knowledge.knowledge.name });
                }}
                style={{
                  border: '1px solid rgba(255,215,154,0.4)',
                  background: hasCollected(knowledge.knowledge.name) ? 'rgba(255,215,154,0.2)' : 'transparent',
                  color: hasCollected(knowledge.knowledge.name) ? '#ffd79a' : '#8a7a5a',
                  borderRadius: 8,
                  padding: '2px 8px',
                  fontSize: 11,
                  cursor: 'pointer',
                }}
                title={hasCollected(knowledge.knowledge.name) ? '已收藏，再点取消' : '收藏到星图百科'}
              >
                {hasCollected(knowledge.knowledge.name) ? '✦ 已收藏' : '☆ 收藏'}
              </button>
            </div>
          </div>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#e8dcc0', marginBottom: 2 }}>
            {starNames[star.id] || knowledge.knowledge.name}
            <span style={{ fontSize: 11, fontWeight: 400, color: '#6a7a90', marginLeft: 8 }}>
              {starNames[star.id] ? knowledge.knowledge.name + ' · ' : ''}{knowledge.knowledge.westernName}
            </span>
          </div>
          <div style={{ fontSize: 11, color: '#5a7090', marginBottom: 8 }}>
            视星等 {knowledge.knowledge.magnitude.toFixed(2)} · 距离 {knowledge.knowledge.distanceLy} 光年 ·{' '}
            {knowledge.knowledge.spectralType}
          </div>
          <div style={{ fontSize: 12, lineHeight: 1.7, color: '#a0b8d8' }}>
            <div><b style={{ color: '#8ab8ff' }}>科学档案</b> {knowledge.knowledge.science}</div>
            {knowledge.knowledge.mythology && (
              <div style={{ marginTop: 6 }}><b style={{ color: '#c8a0ff' }}>神话传说</b> {knowledge.knowledge.mythology}</div>
            )}
            {knowledge.knowledge.china && (
              <div style={{ marginTop: 6 }}><b style={{ color: '#ffb080' }}>中国星宿</b> {knowledge.knowledge.china}</div>
            )}
            {knowledge.knowledge.poem && (
              <div style={{ marginTop: 6, color: '#d0c8a0', fontStyle: 'italic' }}>「{knowledge.knowledge.poem}」</div>
            )}
          </div>
        </div>
      )}

      {/* 举报（他人星穹：内容安全链路） */}
      {publicStar && !kidMode && (
        <div style={{ borderTop: '1px solid rgba(100,140,200,0.12)', paddingTop: 10 }}>
          <button
            onClick={() => {
              if (!window.confirm('确认举报这份星穹内容？举报后管理员将进行审核。')) return;
              import('../utils/api').then(({ sendReport }) =>
                sendReport(publicStar.id, 'other')
                  .then(() => window.alert('已收到举报，我们会尽快审核'))
                  .catch((e) => window.alert(e.message || '举报失败，请稍后再试')),
              );
            }}
            style={{
              border: 'none',
              background: 'transparent',
              color: '#5a6070',
              fontSize: 11,
              cursor: 'pointer',
              padding: '4px 0',
            }}
          >
            ⚑ 举报该星穹
          </button>
        </div>
      )}

      {/* 命名这颗星（认领感：自由探索的"拥有"维度） */}
      {isOwn && !kidMode && (
        <div
          style={{
            borderTop: '1px solid rgba(100,140,200,0.12)',
            padding: '10px 0',
            display: 'flex',
            gap: 8,
            alignItems: 'center',
          }}
        >
          {naming ? (
            <>
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="给它起个名字"
                maxLength={12}
                autoFocus
                style={{
                  flex: 1,
                  background: 'rgba(20,30,50,0.6)',
                  border: '1px solid rgba(100,140,200,0.3)',
                  borderRadius: 8,
                  padding: '6px 10px',
                  color: '#d8e4f4',
                  fontSize: 12,
                  outline: 'none',
                }}
              />
              <button
                onClick={() => {
                  if (nameInput.trim()) setName(star.id, nameInput.trim());
                  setNaming(false);
                }}
                style={{
                  border: '1px solid rgba(255,215,154,0.4)',
                  background: 'rgba(255,215,154,0.15)',
                  color: '#ffd79a',
                  borderRadius: 8,
                  padding: '6px 12px',
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                命名
              </button>
            </>
          ) : (
            <button
              onClick={() => {
                setNameInput(starNames[star.id] || '');
                setNaming(true);
              }}
              style={{
                border: '1px dashed rgba(100,140,200,0.35)',
                background: 'transparent',
                color: '#7a90b0',
                borderRadius: 8,
                padding: '6px 12px',
                fontSize: 12,
                cursor: 'pointer',
                width: '100%',
              }}
            >
              {starNames[star.id] ? `⭐ 已命名：${starNames[star.id]}（点击修改）` : '✏️ 为这颗星命名'}
            </button>
          )}
        </div>
      )}

      {/* 回声（自己或他人的星星；儿童模式隐藏） */}
      {activeLetter && !kidMode && (
        <div className={s.echoSection}>
          <div className={s.echoTitle}>来自远方的回声</div>
          <div className={s.echoButtons}>
            {(Object.keys(ECHO_LABELS) as EchoType[]).map((key) => {
              const sent = echoKeyFor(key) ? hasEchoSent(echoKeyFor(key)!) : false;
              return (
                <button
                  key={key}
                  className={s.echoBtn}
                  style={sent ? { opacity: 0.45, cursor: 'default' } : undefined}
                  onClick={() => !sent && onEcho(key)}
                  title={sent ? '你已经回应过这份心情了' : ECHO_LABELS[key]}
                >
                  {ECHO_LABELS[key]}
                  <span className={s.echoCount}>{activeLetter.echoes[key]}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 天文参数（折叠：留给想了解真实宇宙的人） */}
      <details
        style={{
          marginTop: 10,
          borderTop: '1px solid rgba(100,140,200,0.12)',
          paddingTop: 8,
          fontSize: 12,
          color: '#4a6080',
          cursor: 'pointer',
        }}
      >
        <summary style={{ outline: 'none', userSelect: 'none' }}>
          🔭 查看这颗星的真实数据
        </summary>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 10px', marginTop: 8 }}>
          <span>距离</span><span style={{ color: '#7a90b0' }}>{(star.distance * 3.262).toFixed(1)} 光年</span>
          <span>视星等</span><span style={{ color: '#7a90b0' }}>{star.magnitude.toFixed(2)}</span>
          <span>光谱型</span><span style={{ color: '#7a90b0' }}>{star.spectrum || '—'}</span>
          <span>赤经 / 赤纬</span><span style={{ color: '#7a90b0' }}>{star.ra.toFixed(1)}° / {star.dec.toFixed(1)}°</span>
        </div>
        {/* 此刻它在天空哪里（P2-1：把"宇宙记得你"讲成人话，默认按北京估算） */}
        {(() => {
          const pos = getSkyPosition(star.ra, star.dec);
          return (
            <div
              style={{
                marginTop: 10,
                padding: '8px 10px',
                borderRadius: 10,
                background: 'rgba(120, 160, 220, 0.08)',
                border: '1px solid rgba(120, 160, 220, 0.15)',
                fontSize: 12,
                lineHeight: 1.6,
                color: '#9ab0d0',
              }}
            >
              {pos.altitude > 0 ? (
                <>
                  🌌 现在抬头的方向：<b style={{ color: '#d8e4f4' }}>{azimuthToText(pos.azimuth)}方</b>
                  ，{altitudeToText(pos.altitude)}。
                </>
              ) : (
                <>🌙 这颗星此刻在地平线下，等晚一点，它会在{azimuthToText(pos.azimuth)}方升起。</>
              )}
              <div style={{ fontSize: 10, color: '#4a6080', marginTop: 2 }}>
                按北京时间估算 · 真实位置以仰望为准
              </div>
            </div>
          );
        })()}
      </details>
    </div>
  );
};