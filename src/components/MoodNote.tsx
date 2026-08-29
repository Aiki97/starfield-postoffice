/**
 * 星穹邮局 · 情绪小记
 * 打开"我的星图"时，温和地看一眼最近的情绪走向。
 * 触发条件（任一）：
 * - 信件趋势出现低落信号（level=low/care）
 * - PHQ-9 连续两期中重度（含自伤意念）——持续照护提醒
 * 无信号绝不打扰。
 */
import { useEffect, useState } from 'react';
import { getMyTrends, type MoodTrend } from '../utils/api';
import s from '../App.module.css';

const NEUTRAL_TREND: MoodTrend = { level: 'none', count: 0, windowCount: 0, avgValence: 0, lowCount: 0, lastType: '', phq9: null };

/** 持续照护文案：连续自评负担变重 / 出现自伤意念 */
const PHQ9_CARE_SELF_HARM =
  '星星注意到，你最近的自评里出现了伤害自己的念头。这样的感受不该一个人扛——请一定联系身边的人，或拨打 24 小时心理援助热线 12356。';
const PHQ9_CARE_STEADY =
  '连续两期自评，你背上的重量都比上次更沉。别硬撑——把话写给星星，或找一个信任的人聊聊；24 小时心理援助热线 12356 也随时为你开着。';

export const MoodNote = () => {
  const [trend, setTrend] = useState<MoodTrend>(NEUTRAL_TREND);

  useEffect(() => {
    let alive = true;
    getMyTrends().then((t) => { if (alive) setTrend(t); });
    return () => { alive = false; };
  }, []);

  const phq9Care = trend.phq9?.needsCare ?? false;
  const trendCare = trend.level === 'care';
  if (!phq9Care && (trend.level === 'none' || !trend.message)) return null;

  const msg = phq9Care
    ? (trend.phq9?.hasSelfHarm ? PHQ9_CARE_SELF_HARM : PHQ9_CARE_STEADY)
    : trend.message!;

  return (
    <div className={phq9Care || trendCare ? `${s.moodNote} ${s.moodNoteCare}` : s.moodNote}>
      <div className={s.moodNoteTitle}>
        {phq9Care || trendCare ? '🌙 星星想抱抱你' : '🌠 来自星星的小纸条'}
      </div>
      <div className={s.moodNoteMsg}>{msg}</div>
    </div>
  );
};