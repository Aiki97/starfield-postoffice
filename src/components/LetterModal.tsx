import { useState, useEffect, useRef } from 'react';
import { useStarStore, type EmotionVector } from '../store/starStore';
import { analyzeAndMatchStar } from '../utils/emotionAnalyzer';
import { emotionReplyText } from '../utils/emotionCore';
import { submitStar } from '../utils/api';
import { sendShootingStar } from '../utils/live';
import type { StarData } from '../utils/parseHYG';
import { ShareCard } from './ShareCard';
import { startDictation, stopDictation, isSpeechRecognitionSupported } from '../utils/speech';
import { FeedbackStrip } from './FeedbackStrip';
import { track } from '../utils/telemetry';
import s from './LetterModal.module.css';

const EMOTION_LABELS: Record<string, string> = {
  longing: '思念', regret: '遗憾', relief: '释然',
  anxiety: '焦虑', loneliness: '孤独', hope: '希望',
};

/** 光谱型 → 人的语言（结果页人性化：从"天文报表"变成"情绪回应"） */
const SPECTRUM_DESC: Record<string, string> = {
  O: '一颗炽热的蓝白恒星，年轻而耀眼',
  B: '泛着蓝白的光，像初见时纯粹的心跳',
  A: '银白色的星光，清亮又温柔',
  F: '晨曦般的暖白，安定而明亮',
  G: '暖黄的星光，像被记住的旧时光',
  K: '橙黄的余晖，温暖而踏实',
  M: '绯红的光晕，热烈又深沉',
};
const spectrumDesc = (sp: string): string => {
  if (!sp) return '一颗安静的星';
  const key = sp.trim()[0].toUpperCase();
  return SPECTRUM_DESC[key] || '一颗安静的星';
};

/** 按时间段生成的引导性写作提示（降低"空白页"焦虑，参考 AI Journals 的思路） */
const getWritingHint = (): string => {
  const h = new Date().getHours();
  if (h >= 0 && h < 5) return '夜深了，有什么一直没放下？';
  if (h >= 5 && h < 9) return '早安，今天想为哪件事写一封信？';
  if (h >= 9 && h < 12) return '此刻心里最重的那件小事，是什么？';
  if (h >= 12 && h < 18) return '想起谁，或者想起什么了吗？';
  if (h >= 18 && h < 23) return '把今天没说出口的话，交给星星';
  return '夜深了，有什么一直没放下？';
};

export const LetterModal = () => {
  const isOpen = useStarStore((state) => state.isLetterOpen);
  const setIsOpen = useStarStore((state) => state.setIsLetterOpen);
  const currentLetter = useStarStore((state) => state.currentLetter);
  const setCurrentLetter = useStarStore((state) => state.setCurrentLetter);
  const analyzing = useStarStore((state) => state.analyzing);
  const setAnalyzing = useStarStore((state) => state.setAnalyzing);
  const stars = useStarStore((state) => state.stars);
  const letters = useStarStore((state) => state.letters);
  const addLetter = useStarStore((state) => state.addLetter);
  const setSelectedStar = useStarStore((state) => state.setSelectedStar);
  const setCameraTarget = useStarStore((state) => state.setCameraTarget);
  const setFocusStarId = useStarStore((state) => state.setFocusStarId);
  const setCameraTargetEmotion = useStarStore((state) => state.setCameraTargetEmotion);

  const [error, setError] = useState('');
  const [matchedStar, setMatchedStar] = useState<StarData | null>(null);
  const [matchedEmotion, setMatchedEmotion] = useState<string>('');
  const [matchedEmotionType, setMatchedEmotionType] = useState<string>('');
  const [matchedStarId, setMatchedStarId] = useState<number>(0);
  const [matchedEmotionIntensity, setMatchedEmotionIntensity] = useState<number>(5);
  const [matchedEmotionWeight, setMatchedEmotionWeight] = useState<number>(5);
  const [phase, setPhase] = useState<'write' | 'analyzing' | 'result'>('write');
  const [showShare, setShowShare] = useState(false);
  const [crisisMessage, setCrisisMessage] = useState('');
  const [matchedReply, setMatchedReply] = useState('');
  /** 时间胶囊：0=立即，1/3/10=年数（寄给未来的自己） */
  const [capsuleYears, setCapsuleYears] = useState(0);
  /** 语音写信 */
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState('');
  const [speechSupported] = useState(() => isSpeechRecognitionSupported());
  /** 分析耗时（提交时间戳；必须放在任何条件 return 之前，遵守 Hooks 规则） */
  const startTimeRef = useRef(Date.now());
  /** 结果展示 / 相机飞行的延迟定时器（提前关闭时撤销，避免幽灵回调改动全局状态） */
  const resultTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 关闭时停止语音（必须放在条件 return 之前，保证 hooks 顺序稳定）
  useEffect(() => {
    return () => {
      stopDictation();
      if (resultTimerRef.current) clearTimeout(resultTimerRef.current);
      if (flyTimerRef.current) clearTimeout(flyTimerRef.current);
    };
  }, []);

  if (!isOpen) return null;

  // 语音写信：开始/停止听写
  const toggleDictation = () => {
    if (listening) {
      stopDictation();
      setListening(false);
      return;
    }
    setSpeechError('');
    const started = startDictation(currentLetter, {
      onTranscript: (text, isFinal) => {
        // 实时转写（interim 也显示，final 落定）
        setCurrentLetter(text.slice(0, 500));
        setSpeechError('');
        if (isFinal) setListening(false);
      },
      onError: (msg) => {
        setSpeechError(msg);
        setListening(false);
      },
      onEnd: () => setListening(false),
    });
    if (started) setListening(true);
  };

  const handleSubmit = async () => {
    const text = currentLetter.trim();
    if (!text) { setError('请先写下你想说的话'); return; }
    if (stars.length === 0) { setError('星表还在加载中'); return; }

    setError('');
    startTimeRef.current = Date.now();
    setPhase('analyzing');
    setAnalyzing(true);

    try {
      // 优先调用后端 API（情绪分析 + 恒星匹配 + SQLite 落盘）
      let emotion: EmotionVector & { reply?: string; advice?: string };
      let matched: StarData;
      let savedEmotionId: number | undefined; // 后端 emotions.id（回声上送用）

      try {
        // 时间胶囊信件不公开（与 UI 承诺一致：isPublic=false 后端不落公开星穹、不广播流星）
        const apiResult = await submitStar(text, capsuleYears === 0);
        if (!apiResult.success || !apiResult.star) throw new Error('API 返回无效');

        emotion = apiResult.emotion;
        // 将 API 返回的 star 映射为 StarData
        matched = {
          id: apiResult.star.id,
          position: apiResult.star.position,
          color: apiResult.star.color,
          magnitude: apiResult.star.magnitude,
          absMagnitude: apiResult.star.abs_magnitude,
          distance: apiResult.star.distance,
          bv: apiResult.star.bv,
          spectrum: apiResult.star.spectrum,
          ra: apiResult.star.ra,
          dec: apiResult.star.dec,
        };
        savedEmotionId = apiResult.id;
        if (apiResult.crisis?.triggered) {
          setCrisisMessage(apiResult.crisis.message);
        }
      } catch (apiErr) {
        // 后端不可用 → 降级到本地规则引擎
        const result = await analyzeAndMatchStar(text, stars);
        if (!result.star) { setError('未能找到合适的星星'); setPhase('write'); return; }
        emotion = result.emotion;
        matched = result.star;
      }

      setAnalyzing(false);

      // 匿名埋点：只上报情绪类型，绝不包含信件内容
      track('letter_written', {
        emotionType: emotion.type,
        durationSec: Math.round((Date.now() - startTimeRef.current) / 1000),
      });
      if (capsuleYears > 0) track('capsule_created', { emotionType: emotion.type });

      addLetter({
        starId: matched.id,
        content: text,
        emotion,
        createdAt: Date.now(),
        echoes: { same: 0, understand: 0, better: 0, cheer: 0 },
        isPublic: capsuleYears === 0,
        emotionId: savedEmotionId, // 修复：保存后端 emotions.id，回声上送用
        // 时间胶囊：寄给未来的自己（内容封印，到期开启）
        capsuleOpenAt: capsuleYears > 0 ? Date.now() + capsuleYears * 365 * 86400000 : undefined,
      });

      setSelectedStar(matched);
      setMatchedStar(matched);
      setMatchedStarId(matched.id);
      setMatchedEmotionType(emotion.type);
      setMatchedEmotionIntensity(emotion.intensity);
      setMatchedEmotionWeight(emotion.weight);
      setMatchedEmotion(
        `${EMOTION_LABELS[emotion.type] || emotion.type} · 强度 ${emotion.intensity} · 重量 ${emotion.weight}`,
      );
      // AI 疏导回音：GLM 未给出时用本地共享模板兜底（前后端同一份文案）
      setMatchedReply(emotion.reply || emotionReplyText(emotion.type));

      // 公开信件 → 星海里划过一颗流星（自己立即看到；同时转发给实时频道里的其他人）
      if (capsuleYears === 0) {
        useStarStore.getState().addShootingStar({ starId: matched.id, emotion: emotion.type, ts: Date.now() });
        sendShootingStar({ starId: matched.id, emotion: emotion.type });
      }

      // 延迟展示结果，制造仪式感（记录句柄：用户提前关闭时撤销，避免幽灵回调）
      resultTimerRef.current = setTimeout(() => setPhase('result'), 1200);

      // 再延迟飞向星星
      flyTimerRef.current = setTimeout(() => {
        setCameraTarget(matched.position);
        setFocusStarId(matched.id);
        setCameraTargetEmotion(emotion.type); // 情绪类型用于定位偏移
      }, 2800);
    } catch {
      setAnalyzing(false);
      setError('分析过程中出错了');
      setPhase('write');
    }
  };

  const close = () => {
    stopDictation();
    setListening(false);
    if (resultTimerRef.current) { clearTimeout(resultTimerRef.current); resultTimerRef.current = null; }
    if (flyTimerRef.current) { clearTimeout(flyTimerRef.current); flyTimerRef.current = null; }
    if (currentLetter.trim().length > 0) track('letter_cancelled');
    setIsOpen(false);
    setError('');
    setMatchedStar(null);
    setMatchedEmotion('');
    setMatchedReply('');
    setCrisisMessage('');
    setCapsuleYears(0);
    setPhase('write');
  };

  // 回访上一颗星（第二封起显示"回去看看"）
  const visitLastStar = () => {
    const last = letters[letters.length - 1];
    const star = stars.find((x) => x.id === last.starId);
    if (!star) return;
    stopDictation();
    setListening(false);
    setIsOpen(false);
    setError('');
    setCapsuleYears(0);
    setPhase('write');
    setSelectedStar(star);
    setCameraTarget(star.position);
  };

  return (
    <div className={s.overlay} onClick={close}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()}>
        {phase === 'write' && (
          <>
            <h2 className={s.title}>有些话，写下来就好</h2>
            <p className={s.subtitle}>
              写下任何想说的话——一句话也够。AI 会读懂你的情绪，从真实星空里为你认领一颗专属的星。
            </p>
            {/* 回访上一颗星（第二封起的"回家"钩子） */}
            {letters.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  marginBottom: 10,
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'rgba(200, 160, 255, 0.07)',
                  border: '1px solid rgba(200, 160, 255, 0.18)',
                  fontSize: 12,
                  color: '#c8a0ff',
                }}
              >
                <span>
                  ✨ 你的上一颗星还在宇宙里，等你回去看看
                </span>
                <button
                  onClick={visitLastStar}
                  style={{
                    flex: '0 0 auto',
                    border: '1px solid rgba(200,160,255,0.45)',
                    background: 'rgba(200,160,255,0.12)',
                    color: '#d8b8ff',
                    borderRadius: 999,
                    padding: '4px 12px',
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  回去看看
                </button>
              </div>
            )}
            <div style={{ position: 'relative' }}>
              <textarea
                className={s.textarea}
                value={currentLetter}
                onChange={(e) => setCurrentLetter(e.target.value)}
                placeholder={getWritingHint()}
                maxLength={500}
                autoFocus
              />
              {speechSupported && (
                <button
                  onClick={toggleDictation}
                  title={listening ? '点击停止' : '语音写信（对着麦克风说，自动转成文字）'}
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 8,
                    width: 36,
                    height: 36,
                    borderRadius: '50%',
                    border: listening ? 'none' : '1px solid rgba(100,140,200,0.3)',
                    background: listening
                      ? 'radial-gradient(circle, rgba(255,80,80,0.9), rgba(180,30,30,0.7))'
                      : 'rgba(20,30,50,0.6)',
                    color: listening ? '#fff' : '#8ea4c4',
                    fontSize: 16,
                    cursor: 'pointer',
                    animation: listening ? 'micPulse 1.2s ease-in-out infinite' : undefined,
                    zIndex: 2,
                  }}
                >
                  {listening ? '⏹' : '🎤'}
                </button>
              )}
              {listening && (
                <div
                  style={{
                    position: 'absolute',
                    top: 8,
                    left: 50,
                    fontSize: 11,
                    color: '#ff9a9a',
                    background: 'rgba(40,10,10,0.6)',
                    padding: '4px 10px',
                    borderRadius: 999,
                    letterSpacing: 1,
                  }}
                >
                  🎙 正在聆听，请说话…
                </div>
              )}
            </div>
            {/* 时间胶囊：寄给未来的自己（写满 1 封后再出现，首次写信不打扰） */}
            {letters.length > 0 && (
              <>
                <div
                  style={{
                    display: 'flex',
                    gap: 8,
                    margin: '10px 0 4px',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontSize: 12, color: '#6a7a90' }}>⏳ 寄给未来的自己：</span>
                  {[
                    { v: 0, label: '现在' },
                    { v: 1, label: '1 年后' },
                    { v: 3, label: '3 年后' },
                    { v: 10, label: '10 年后' },
                  ].map((opt) => (
                    <button
                      key={opt.v}
                      onClick={() => setCapsuleYears(opt.v)}
                      style={{
                        border: `1px solid ${capsuleYears === opt.v ? 'rgba(200,160,255,0.6)' : 'rgba(100,140,200,0.25)'}`,
                        background: capsuleYears === opt.v ? 'rgba(200,160,255,0.15)' : 'transparent',
                        color: capsuleYears === opt.v ? '#c8a0ff' : '#7a90b0',
                        borderRadius: 999,
                        padding: '4px 14px',
                        fontSize: 12,
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {capsuleYears > 0 && (
                  <div style={{ fontSize: 11, color: '#8a7ab0', marginBottom: 4 }}>
                    这封信将被封印在 {capsuleYears} 年后的星空中，只有未来的你能开启（不会公开）
                  </div>
                )}
              </>
            )}
            <div className={s.footer}>
              <span className={s.counter}>{currentLetter.length}/500</span>
              {speechError && <span className={s.error} style={{ marginLeft: 8 }}>{speechError}</span>}
              {error && <span className={s.error}>{error}</span>}
            </div>
            <button
              className={s.submitBtn}
              onClick={handleSubmit}
              disabled={!currentLetter.trim()}
            >
              把它交给星星
            </button>
          </>
        )}

        {phase === 'analyzing' && (
          <div className={s.analyzingPhase}>
            <div className={s.analyzingOrb} />
            <div className={s.analyzingText}>
              你的心事，读到了
              <br />
              <span className={s.analyzingSub}>星星正在赶来的路上</span>
            </div>
          </div>
        )}

        {phase === 'result' && matchedStar && (
          <div className={s.resultPhase}>
            <div
              className={s.starOrb}
              style={{
                background: `radial-gradient(circle, rgba(${Math.round(matchedStar.color[0] * 255)}, ${Math.round(
                  matchedStar.color[1] * 255,
                )}, ${Math.round(matchedStar.color[2] * 255)}, 0.8) 0%, rgba(${Math.round(
                  matchedStar.color[0] * 255,
                )}, ${Math.round(matchedStar.color[1] * 255)}, ${Math.round(
                  matchedStar.color[2] * 255,
                )}, 0.1) 70%, transparent 100%)`,
              }}
            >
              <div
                className={s.starCore}
                style={{
                  background: `rgb(${Math.round(matchedStar.color[0] * 255)}, ${Math.round(
                    matchedStar.color[1] * 255,
                  )}, ${Math.round(matchedStar.color[2] * 255)})`,
                }}
              />
            </div>
            <h3 className={s.resultTitle}>
              这颗星星，懂你
            </h3>
            <div className={s.resultId}>
              HYG-{matchedStar.id}
              <br />
              <span style={{ fontSize: 12, color: '#5a7090', letterSpacing: '0.5px' }}>
                宇宙记住的这颗星，现在属于你
              </span>
            </div>
            <div className={s.resultMeta}>
              <span className={s.resultEmotion}>{matchedEmotion}</span>
              <br />
              {spectrumDesc(matchedStar.spectrum || '')}
              <br />
              它距你 {(matchedStar.distance * 3.262).toFixed(1)} 光年
              {matchedStar.spectrum ? ' · 光谱型 ' + matchedStar.spectrum : ''}
            </div>
            {/* AI 疏导回音：星星替你把话接住了（GLM 共情回应或本地模板兜底） */}
            {matchedReply && (
              <div
                style={{
                  marginTop: 14,
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'linear-gradient(135deg, rgba(110,140,210,0.12), rgba(60,80,140,0.10))',
                  border: '1px solid rgba(150,190,255,0.20)',
                  fontSize: 13,
                  lineHeight: 1.9,
                  color: '#cfe0ff',
                  textAlign: 'left',
                }}
              >
                <span style={{ color: '#8fb0e8', marginRight: 6, fontSize: 20, verticalAlign: '-4px' }}>“</span>
                {matchedReply}
                <span style={{ color: '#8fb0e8', marginLeft: 6, fontSize: 20, verticalAlign: '-4px' }}>”</span>
                <div style={{ fontSize: 11, color: '#6a7a90', marginTop: 6 }}>—— 星星的回音</div>
              </div>
            )}
            {/* 真人反馈闭环：写完后的感受（可选、匿名） */}
            <FeedbackStrip />
            <div className={s.resultActions}>
              <button className={s.resultBtn} onClick={close}>
                静静注视它
              </button>
              <button className={s.shareBtn} onClick={() => setShowShare(true)}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="18" cy="5" r="3" />
                  <circle cx="6" cy="12" r="3" />
                  <circle cx="18" cy="19" r="3" />
                  <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                  <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
                </svg>
                分享星辰
              </button>
            </div>

            {/* 危机干预卡片（合规红线落地：自伤/抑郁关键词触发） */}
            {crisisMessage && (
              <div
                style={{
                  marginTop: 16,
                  padding: 12,
                  borderRadius: 12,
                  background: 'rgba(255, 90, 90, 0.08)',
                  border: '1px solid rgba(255, 120, 120, 0.35)',
                  fontSize: 12,
                  lineHeight: 1.8,
                  color: '#ffc0c0',
                  whiteSpace: 'pre-line',
                  textAlign: 'left',
                }}
              >
                💛 {crisisMessage}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 分享卡片 */}
      {matchedStar && (
        <ShareCard
          text={currentLetter}
          emotionType={matchedEmotionType}
          emotionIntensity={matchedEmotionIntensity}
          emotionWeight={matchedEmotionWeight}
          star={matchedStar}
          starId={matchedStarId}
          isOpen={showShare}
          onClose={() => setShowShare(false)}
        />
      )}
    </div>
  );
};