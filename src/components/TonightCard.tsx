/**
 * 此刻抬头
 *
 * 首屏最容易“不知道看哪”的一小块：用真实时间算出此刻最高的亮星，
 * 一句话告诉你它在哪，点一下镜头就转过去。
 */
import { useEffect, useMemo, useState } from 'react';
import { useStarStore } from '../store/starStore';
import { findNearestStar } from '../utils/starGuide';
import { projectToSky, starSkyPosition } from '../utils/skyProjection';
import { altitudeToText, azimuthToText } from '../utils/skyPosition';
import { formatClock, pickTonightStar } from '../utils/tonight';
import { track } from '../utils/telemetry';
import s from '../App.module.css';

export const TonightCard = ({ onDismiss }: { onDismiss: () => void }) => {
  const stars = useStarStore((st) => st.stars);
  const setViewMode = useStarStore((st) => st.setViewMode);
  const setSelectedStar = useStarStore((st) => st.setSelectedStar);
  const setCameraTarget = useStarStore((st) => st.setCameraTarget);
  const setCameraTargetEmotion = useStarStore((st) => st.setCameraTargetEmotion);
  const [now, setNow] = useState(() => new Date());

  // 每 5 分钟更新一次：不让“此刻”变成一小时前的此刻
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const pick = useMemo(() => pickTonightStar(now), [now]);
  if (!pick) return null;

  const { knowledge, altitude, azimuth } = pick;

  const go = () => {
    const hit = findNearestStar(stars, knowledge.ra, knowledge.dec, 1.2);
    setViewMode('sky');
    setCameraTargetEmotion(null);
    setSelectedStar(hit?.star ?? null);
    setCameraTarget(
      hit ? starSkyPosition(hit.star) : projectToSky(knowledge.ra, knowledge.dec),
    );
    track('tonight_star_opened', { starName: knowledge.name });
    onDismiss();
  };

  return (
    <div className={s.tonightCard}>
      <button className={s.tonightClose} onClick={onDismiss} title="收起">✕</button>
      <div className={s.tonightKicker}>此刻抬头 · {formatClock(now)}</div>
      <button className={s.tonightMain} onClick={go}>
        <span className={s.tonightName}>{knowledge.name}</span>
        <span className={s.tonightConstellation}>{knowledge.constellation}</span>
        <span className={s.tonightWhere}>
          {azimuthToText(azimuth)}方 {Math.round(altitude)}° · {altitudeToText(altitude)}
        </span>
        <span className={s.tonightGo}>带我去 →</span>
      </button>
    </div>
  );
};
