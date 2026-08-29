/**
 * 星穹邮局 · 情绪小记
 * 打开"我的星图"时，温和地看一眼最近的情绪走向。
 * 只有出现低落信号（level=low/care）时才出现；无信号绝不打扰。
 */
import { useEffect, useState } from 'react';
import { getMyTrends, type MoodTrend } from '../utils/api';
import s from '../App.module.css';

const NEUTRAL_TREND: MoodTrend = { level: 'none', count: 0, windowCount: 0, avgValence: 0, lowCount: 0, lastType: '' };

export const MoodNote = () => {
  const [trend, setTrend] = useState<MoodTrend>(NEUTRAL_TREND);

  useEffect(() => {
    let alive = true;
    getMyTrends().then((t) => { if (alive) setTrend(t); });
    return () => { alive = false; };
  }, []);

  if (trend.level === 'none' || !trend.message) return null;

  return (
    <div className={trend.level === 'care' ? `${s.moodNote} ${s.moodNoteCare}` : s.moodNote}>
      <div className={s.moodNoteTitle}>
        {trend.level === 'care' ? '🌙 星星想抱抱你' : '🌠 来自星星的小纸条'}
      </div>
      <div className={s.moodNoteMsg}>{trend.message}</div>
    </div>
  );
};