import { useState } from 'react';
import { useStarStore, type EmotionVector } from '../store/starStore';
import { analyzeAndMatchStar } from '../utils/emotionAnalyzer';
import { submitStar } from '../utils/api';
import type { StarData } from '../utils/parseHYG';
import { ShareCard } from './ShareCard';
import s from './LetterModal.module.css';

const EMOTION_LABELS: Record<string, string> = {
  longing: '思念', regret: '遗憾', relief: '释然',
  anxiety: '焦虑', loneliness: '孤独', hope: '希望',
};

export const LetterModal = () => {
  const isOpen = useStarStore((state) => state.isLetterOpen);
  const setIsOpen = useStarStore((state) => state.setIsLetterOpen);
  const currentLetter = useStarStore((state) => state.currentLetter);
  const setCurrentLetter = useStarStore((state) => state.setCurrentLetter);
  const analyzing = useStarStore((state) => state.analyzing);
  const setAnalyzing = useStarStore((state) => state.setAnalyzing);
  const stars = useStarStore((state) => state.stars);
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

  if (!isOpen) return null;

  const handleSubmit = async () => {
    const text = currentLetter.trim();
    if (!text) { setError('请先写下你想说的话'); return; }
    if (stars.length === 0) { setError('星表还在加载中'); return; }

    setError('');
    setPhase('analyzing');
    setAnalyzing(true);

    try {
      // 优先调用后端 API（情绪分析 + 恒星匹配 + SQLite 落盘）
      let emotion: EmotionVector;
      let matched: StarData;

      try {
        const apiResult = await submitStar(text, true);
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
        console.log('✅ 后端 API 匹配成功', { emotion, starId: matched.id });
      } catch (apiErr) {
        // 后端不可用 → 降级到本地规则引擎
        console.warn('⚠️ 后端 API 不可用，降级到本地分析:', apiErr);
        const result = await analyzeAndMatchStar(text, stars);
        if (!result.star) { setError('未能找到合适的星星'); setPhase('write'); return; }
        emotion = result.emotion;
        matched = result.star;
      }

      setAnalyzing(false);

      addLetter({
        starId: matched.id,
        content: text,
        emotion,
        createdAt: Date.now(),
        echoes: { same: 0, understand: 0, better: 0, cheer: 0 },
        isPublic: true,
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

      // 延迟展示结果，制造仪式感
      setTimeout(() => setPhase('result'), 1200);

      // 再延迟飞向星星
      setTimeout(() => {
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
    setIsOpen(false);
    setError('');
    setMatchedStar(null);
    setMatchedEmotion('');
    setPhase('write');
  };

  return (
    <div className={s.overlay} onClick={close}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()}>
        {phase === 'write' && (
          <>
            <h2 className={s.title}>写一封信，寄给宇宙</h2>
            <p className={s.subtitle}>
              写下那些说不出口的话。AI 会读懂你的情绪，并从真实星表中为你认领一颗专属恒星。
            </p>
            <textarea
              className={s.textarea}
              value={currentLetter}
              onChange={(e) => setCurrentLetter(e.target.value)}
              placeholder="今天，你想对宇宙说什么？"
              maxLength={500}
              autoFocus
            />
            <div className={s.footer}>
              <span className={s.counter}>{currentLetter.length}/500</span>
              {error && <span className={s.error}>{error}</span>}
            </div>
            <button
              className={s.submitBtn}
              onClick={handleSubmit}
              disabled={!currentLetter.trim()}
            >
              投递给宇宙
            </button>
          </>
        )}

        {phase === 'analyzing' && (
          <div className={s.analyzingPhase}>
            <div className={s.analyzingOrb} />
            <div className={s.analyzingText}>
              宇宙正在聆听...
              <br />
              <span className={s.analyzingSub}>解析情绪 · 匹配星辰</span>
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
              宇宙为你认领了一颗星
            </h3>
            <div className={s.resultId}>HYG-{matchedStar.id}</div>
            <div className={s.resultMeta}>
              {matchedEmotion}
              <br />
              距离 {(matchedStar.distance * 3.262).toFixed(1)} 光年 · 视星等 {matchedStar.magnitude.toFixed(2)}
              <br />
              光谱型 {matchedStar.spectrum || '—'} · 赤经 {matchedStar.ra.toFixed(1)}°
            </div>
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
