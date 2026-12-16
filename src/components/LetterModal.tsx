import { useState, useEffect, useRef } from 'react';
import { useStarStore, type EmotionVector } from '../store/starStore';
import { analyzeAndMatchStar } from '../utils/emotionAnalyzer';
import { emotionReplyText } from '../utils/emotionCore';
import { submitStar } from '../utils/api';
import { decideSubmitFailure, LOCAL_ONLY_NOTICE } from '../utils/submitOutcome';
import { deliveryForSubmit } from '../utils/deliveryState';
import type { StarData } from '../utils/parseHYG';
import { ShareCard } from './ShareCard';
import { startDictation, stopDictation, isSpeechRecognitionSupported } from '../utils/speech';
import { FeedbackStrip } from './FeedbackStrip';
import { EMOTION_LABELS, EMOTION_COLORS } from './EmotionTag';
import { track } from '../utils/telemetry';
import { WRITING_TEMPLATES, insertTemplateAt } from '../utils/writingTemplates';
import { starSkyPosition } from '../utils/skyProjection';
import s from './LetterModal.module.css';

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
const SPECTRUM_WORD: Record<string, string> = {
  O: '炽蓝光谱', B: '蓝白光谱', A: '银白光谱',
  F: '暖白光谱', G: '暖金光谱', K: '橙黄光谱', M: '绯红光谱',
};
const spectrumDesc = (sp: string): string => {
  if (!sp) return '一颗安静的星';
  const key = sp.trim()[0].toUpperCase();
  return SPECTRUM_DESC[key] || '一颗安静的星';
};
const spectrumWord = (sp: string): string => {
  if (!sp) return '未知光谱';
  return SPECTRUM_WORD[sp.trim()[0].toUpperCase()] || '未知光谱';
};

const intensityWord = (v: number): string =>
  v >= 8 ? '强烈的情绪' : v >= 6 ? '明显的情绪' : v >= 4 ? '中等强度' : '轻微的情绪';
const timeFeelWord = (t: string): string =>
  t === 'past' ? '回望过去' : t === 'future' ? '指向未来' : '就在此刻';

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

/** 六种情绪（产品规格：选择 / 识别二选一） */
const EMOTION_ORDER: EmotionVector['type'][] = ['hope', 'loneliness', 'anxiety', 'longing', 'regret', 'relief'];

export const LetterModal = ({ onOpenChat }: { onOpenChat?: () => void }) => {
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
  const viewMode = useStarStore((state) => state.viewMode);
  const setFocusStarId = useStarStore((state) => state.setFocusStarId);
  const setCameraTargetEmotion = useStarStore((state) => state.setCameraTargetEmotion);

  const [error, setError] = useState('');
  /** 这封信只写进了本机（断网降级），结果页必须说清楚 */
  const [localOnly, setLocalOnly] = useState(false);
  const [matchedStar, setMatchedStar] = useState<StarData | null>(null);
  const [matchedEmotion, setMatchedEmotion] = useState<string>('');
  const [matchedEmotionType, setMatchedEmotionType] = useState<string>('');
  const [matchedStarId, setMatchedStarId] = useState<number>(0);
  const [matchedEmotionIntensity, setMatchedEmotionIntensity] = useState<number>(5);
  const [matchedEmotionWeight, setMatchedEmotionWeight] = useState<number>(5);
  const [matchedEmotionTimeFeel, setMatchedEmotionTimeFeel] = useState<string>('present');
  const [phase, setPhase] = useState<'write' | 'analyzing' | 'result'>('write');
  const [showShare, setShowShare] = useState(false);
  const [crisisMessage, setCrisisMessage] = useState('');
  const [matchedReply, setMatchedReply] = useState('');
  /** 公开信件的飞行分钟数（0=不展示飞行提示） */
  const [flightMinutes, setFlightMinutes] = useState(0);
  /** 情绪自选标签（不选则 AI 识别） */
  const [emotionHint, setEmotionHint] = useState<string>('');
  /** 时间胶囊：0=立即，1/3/10=年数（寄给未来的自己） */
  const [capsuleYears, setCapsuleYears] = useState(0);
  // 是否寄入公共星穹（用户显式选择，默认开启；关闭即仅自己可见）
  const [publishToSky, setPublishToSky] = useState(true);
  /** 当前选中的场景开头（只做视觉反馈，不限制用户改写） */
  const [activeTemplate, setActiveTemplate] = useState('');
  /** 语音写信 */
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState('');
  const [speechSupported] = useState(() => isSpeechRecognitionSupported());
  /** 分析耗时（提交时间戳；必须放在任何条件 return 之前，遵守 Hooks 规则） */
  const startTimeRef = useRef(Date.now());
  /** 结果展示 / 相机飞行的延迟定时器（提前关闭时撤销，避免幽灵回调改动全局状态） */
  const resultTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 信纸光标位置：场景模板插入到用户正在写的地方 */
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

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

  const applyTemplate = (templateId: string) => {
    const template = WRITING_TEMPLATES.find((t) => t.id === templateId);
    if (!template) return;
    const el = textareaRef.current;
    const start = el?.selectionStart ?? currentLetter.length;
    const end = el?.selectionEnd ?? start;
    const result = insertTemplateAt(currentLetter, template.opener, start, end);
    if (!result.inserted) return;
    setCurrentLetter(result.text);
    setActiveTemplate(template.id);
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(result.cursor, result.cursor);
    });
  };

  const handleSubmit = async () => {
    const text = currentLetter.trim();
    if (!text) { setError('请先写下你想说的话'); return; }
    if (stars.length === 0) { setError('星表还在加载中'); return; }

    setError('');
    setLocalOnly(false);
    startTimeRef.current = Date.now();
    setFlightMinutes(0);
    setPhase('analyzing');
    setAnalyzing(true);

    // 这次提交是否走了断网降级：落进信件的持久状态（结果页提示是一次性的）
    let degradedToLocal = false;
    try {
      // 优先调用后端 API（情绪分析 + 恒星匹配 + SQLite 落盘）
      let emotion: EmotionVector & { reply?: string; advice?: string };
      let matched: StarData;
      let savedEmotionId: number | undefined; // 后端 emotions.id（回声上送用）
      const hint = emotionHint || undefined;
      // EADSM 锚定种子：同一次提交的重试必须复用，保证落点不变
      const anchorSeed = `sf1-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`}`;

      try {
        // 时间胶囊信不公开；用户关掉「寄入公共星穹」时也不公开（与 UI 开关一致）
        const apiResult = await submitStar(text, capsuleYears === 0 && publishToSky, hint, anchorSeed);
        if (!apiResult.success || !apiResult.star) throw new Error('API 返回无效');

        emotion = apiResult.emotion;
        // 后端返回 HYG 原始坐标（未缩放、未压扁），本地星场用的是可视化坐标。
        // 优先取本地同 id 恒星的位置，避免镜头飞向两套坐标系之间的空处。
        const localStar = stars.find((s) => s.id === apiResult.star!.id);
        matched = {
          id: apiResult.star.id,
          position: localStar ? localStar.position : apiResult.star.position,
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
        setFlightMinutes(apiResult.flight?.status === 'in_flight' ? apiResult.flight.minutes : 0);
        if (apiResult.crisis?.triggered) {
          setCrisisMessage(apiResult.crisis.message);
        }
      } catch (apiErr) {
        // 三种失败必须分开：服务端明确拒绝 / 请求到了但没存下 / 连不上服务端。
        // 判定收在 submitOutcome 里，那里有独立测试；组件只负责执行判定。
        const decision = decideSubmitFailure(apiErr);
        if (decision.action === 'stop') {
          setAnalyzing(false);
          setError(decision.message);
          setPhase('write');
          return;
        }
        // 连不上服务端：降级到本地规则引擎。这封信只存在本机，
        // 结果页必须写明「尚未送达」，否则又变成假装寄出。
        setLocalOnly(true);
        degradedToLocal = true;
        const result = await analyzeAndMatchStar(text, stars, hint, anchorSeed);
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
        isPublic: capsuleYears === 0 && publishToSky,
        emotionId: savedEmotionId, // 修复：保存后端 emotions.id，回声上送用
        // 一次性的结果页提示之外，投递状态要跟着信一起持久化（未知项 0003）
        delivery: deliveryForSubmit(degradedToLocal),
        // 时间胶囊：寄给未来的自己（内容封印，到期开启）
        capsuleOpenAt: capsuleYears > 0 ? Date.now() + capsuleYears * 365 * 86400000 : undefined,
      });

      setSelectedStar(matched);
      setMatchedStar(matched);
      setMatchedStarId(matched.id);
      setMatchedEmotionType(emotion.type);
      setMatchedEmotionIntensity(emotion.intensity);
      setMatchedEmotionWeight(emotion.weight);
      setMatchedEmotionTimeFeel(emotion.timeFeel);
      setMatchedEmotion(
        `${EMOTION_LABELS[emotion.type] || emotion.type} · 强度 ${emotion.intensity} · 重量 ${emotion.weight}`,
      );
      // AI 疏导回音：GLM 未给出时用本地共享模板兜底（前后端同一份文案）
      setMatchedReply(emotion.reply || emotionReplyText(emotion.type));

      // 公开信件 → 自己立即看到一颗流星；其他人要等这封信飞行抵达（服务端广播）
      if (capsuleYears === 0) {
        useStarStore.getState().addShootingStar({ starId: matched.id, emotion: emotion.type, ts: Date.now() });
      }

      // 延迟展示结果，制造仪式感（记录句柄：用户提前关闭时撤销，避免幽灵回调）
      resultTimerRef.current = setTimeout(() => setPhase('result'), 1200);

      // 再延迟飞向星星
      flyTimerRef.current = setTimeout(() => {
        setCameraTarget(
          viewMode === 'sky' ? starSkyPosition(matched) : matched.position,
        );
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
    setFlightMinutes(0);
    setCapsuleYears(0);
    setEmotionHint('');
    setActiveTemplate('');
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
    setEmotionHint('');
    setActiveTemplate('');
    setPhase('write');
    setSelectedStar(star);
    setCameraTarget(viewMode === 'sky' ? starSkyPosition(star) : star.position);
  };

  const distanceLy = matchedStar ? (matchedStar.distance * 3.262).toFixed(1) : '—';

  return (
    <div className={s.overlay} onClick={close}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()}>
        {/* 手机端全屏页头（PC 隐藏） */}
        <div className={s.mobileHeader}>
          <button className={s.mobileClose} onClick={close} aria-label="关闭">✕</button>
          <span className={s.mobileTitle}>写一封信</span>
          <span className={s.mobileDraft}>草稿</span>
        </div>

        {phase === 'write' && (
          <>
            {/* 邮戳元素：强化邮局心智 */}
            <div className={s.stamp} aria-hidden>
              <span className={s.stampCn}>星穹邮局</span>
              <span className={s.stampEn}>寄往 · 宇宙</span>
            </div>

            <h2 className={s.title}>此刻，你想把什么交给星星？</h2>
            <p className={s.subtitle}>
              最多 500 字。情绪在本机读懂，不会上传给任何大模型；再从 8 万颗真实恒星中为你认领一颗专属星辰。
            </p>

            {/* 回访上一颗星（第二封起的"回家"钩子） */}
            {letters.length > 0 && (
              <div className={s.revisit}>
                <span>✦ 你的上一颗星还在宇宙里，等你回去看看</span>
                <button className={s.revisitBtn} onClick={visitLastStar}>
                  回去看看
                </button>
              </div>
            )}

            {/* 场景开头：先解决“不知道从哪写起”，再把情绪交给识别 */}
            <div className={s.templateBlock}>
              <div className={s.templateLabel}>
                不知道从哪写起？选一个场景开头
                <span className={s.templateOptional}>可选</span>
              </div>
              <div className={s.templateRow} role="group" aria-label="写信场景模板">
                {WRITING_TEMPLATES.map((template) => {
                  const on = activeTemplate === template.id;
                  return (
                    <button
                      key={template.id}
                      type="button"
                      className={`${s.templateChip} ${on ? s.templateChipOn : ''}`}
                      onClick={() => applyTemplate(template.id)}
                      aria-pressed={on}
                      title={`插入「${template.label}」的开头`}
                    >
                      {template.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 情绪自选标签（选择 / 识别二选一；不选则 AI 识别） */}
            <div className={s.mlabel}>你的情绪是 ——</div>
            <div className={s.chips}>
              {EMOTION_ORDER.map((key) => {
                const on = emotionHint === key;
                return (
                  <button
                    key={key}
                    className={`${s.chip} ${on ? s.chipOn : ''}`}
                    style={{ '--ec': EMOTION_COLORS[key] } as React.CSSProperties}
                    onClick={() => setEmotionHint(on ? '' : key)}
                    aria-pressed={on}
                  >
                    <span className={s.chipDot} style={{ background: EMOTION_COLORS[key] }} />
                    {EMOTION_LABELS[key]}
                  </button>
                );
              })}
            </div>

            <div style={{ position: 'relative' }}>
              <textarea
                ref={textareaRef}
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
                  className={`${s.micBtn} ${listening ? s.micOn : ''}`}
                >
                  {listening ? '■' : '◍'}
                </button>
              )}
              {listening && <div className={s.listening}>◉ 正在聆听，请说话…</div>}
            </div>

            {/* 时间胶囊：寄给未来的自己（写满 1 封后再出现，首次写信不打扰） */}
            {letters.length > 0 && (
              <>
                <div className={s.capsuleRow}>
                  <span className={s.capsuleLabel}>⏳ 寄给未来的自己：</span>
                  {[
                    { v: 0, label: '现在' },
                    { v: 1, label: '1 年后' },
                    { v: 3, label: '3 年后' },
                    { v: 10, label: '10 年后' },
                  ].map((opt) => (
                    <button
                      key={opt.v}
                      className={`${s.capsuleBtn} ${capsuleYears === opt.v ? s.capsuleBtnOn : ''}`}
                      onClick={() => setCapsuleYears(opt.v)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {capsuleYears > 0 && (
                  <div className={s.capsuleHint}>
                    这封信将被封印在 {capsuleYears} 年后的星空中，只有未来的你能开启（不会公开）
                  </div>
                )}
              </>
            )}

            <div className={s.footer}>
              <span className={s.counter}>{currentLetter.length}/500</span>
              {speechError && <span className={s.error}>{speechError}</span>}
              {error && <span className={s.error}>{error}</span>}
            </div>
            <button
              type="button"
              className={s.privRow}
              onClick={() => setPublishToSky((v) => !v)}
              disabled={capsuleYears > 0}
              aria-pressed={capsuleYears === 0 && publishToSky}
              title={capsuleYears > 0 ? '时间胶囊信不会公开' : '点击切换是否寄入公共星穹'}
            >
              {capsuleYears > 0 || !publishToSky
                ? '◌ 仅自己可见'
                : '✦ 寄入公共星穹 · 途中仅自己可见'}
            </button>
            <button
              className={s.submitBtn}
              onClick={handleSubmit}
              disabled={!currentLetter.trim()}
            >
              寄给星星 ✦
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
            <h3 className={s.resultTitle}>这颗星星，懂你</h3>
            {localOnly && <p className={s.localOnlyNotice}>{LOCAL_ONLY_NOTICE}</p>}
            <div className={s.resultId}>
              HYG-{matchedStar.id}
              <br />
              <span className={s.resultIdSub}>宇宙记住的这颗星，现在属于你</span>
            </div>

            {/* 情绪 → 恒星 映射可视化 */}
            <div className={s.resultMap}>
              <span className={s.mapChip}>{EMOTION_LABELS[matchedEmotionType] || '心声'} → {spectrumWord(matchedStar.spectrum || '')}</span>
              <span className={s.mapChip}>{intensityWord(matchedEmotionIntensity)} → 视星等 {matchedStar.magnitude.toFixed(2)}</span>
              <span className={s.mapChip}>{timeFeelWord(matchedEmotionTimeFeel)} → {distanceLy} 光年</span>
            </div>

            <div className={s.resultMeta}>
              <span className={s.resultEmotion}>{matchedEmotion}</span>
              <br />
              {spectrumDesc(matchedStar.spectrum || '')}
              <br />
              它距你 {distanceLy} 光年
              {matchedStar.spectrum ? ' · 光谱型 ' + matchedStar.spectrum : ''}
            </div>
            {/* 信件飞行中：抵达前只有作者可见（给审核/举报留窗口） */}
            {flightMinutes > 0 && (
              <div className={s.flightNote}>
                <span className={s.flightTitle}>这封信正在飞向星星</span>
                预计 {flightMinutes} 分钟后抵达公共星穹。在那之前，只有你能看见它。
              </div>
            )}
            {/* AI 疏导回音：星星替你把话接住了（GLM 共情回应或本地模板兜底） */}
            {matchedReply && (
              <div className={s.replyCard}>
                <span className={s.replyQuote}>“</span>
                {matchedReply}
                <span className={s.replyQuote}>”</span>
                <div className={s.replyFrom}>—— 星星的回音</div>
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

            {/* 对话入口：独立会话，盖在结果页之上；信件正文不传给 AI */}
            {onOpenChat && (
              <button className={s.chatEntry} onClick={onOpenChat}>
                ☾ 和星星聊聊
                <span className={s.chatEntrySub}>不会读取这封信 · 只听见你在这里说的话</span>
              </button>
            )}

            {/* 危机干预卡片（合规红线落地：自伤/抑郁关键词触发） */}
            {crisisMessage && (
              <div className={s.crisisCard}>
                ◍ {crisisMessage}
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
