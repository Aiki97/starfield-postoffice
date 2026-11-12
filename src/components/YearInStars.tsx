import type { StarLetter } from '../store/starStore';
import { summarizeYear } from '../utils/yearInStars';
import { emotionColor, emotionLabel } from './EmotionTag';
import s from './YearInStars.module.css';

interface YearInStarsProps {
  letters: StarLetter[];
  /** 回访某封信对应的星：由父组件负责相机与星图页切换 */
  onRevisit: (letter: StarLetter) => void;
}

const MONTHS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

/**
 * 我的星图 · 年度星轨
 * 把散落的信收成一年：写了多少、最常出现的情绪、回声与封印，
 * 再给一个「随机回访」的入口，让旧信不是躺在列表里的数据。
 */
export const YearInStars = ({ letters, onRevisit }: YearInStarsProps) => {
  if (letters.length === 0) return null;

  const now = Date.now();
  const year = new Date(now).getFullYear();
  const currentMonth = new Date(now).getMonth();
  const summary = summarizeYear(letters, year, now);
  const revisitable = letters.filter(
    (letter) => !(letter.capsuleOpenAt && letter.capsuleOpenAt > now),
  );
  const maxCount = Math.max(1, ...summary.months);
  const chartLabel = summary.months
    .map((count, index) => `${index + 1} 月 ${count} 封`)
    .join('，');

  const revisitRandom = () => {
    if (revisitable.length === 0) return;
    const pick = revisitable[Math.floor(Math.random() * revisitable.length)];
    onRevisit(pick);
  };

  return (
    <section className={s.card} aria-label={`${year} 年度星轨`}>
      <div className={s.head}>
        <span className={s.title}>{year} · 年度星轨</span>
        <span className={s.kicker}>YEAR IN STARS</span>
      </div>

      {summary.count > 0 ? (
        <>
          <div className={s.stats}>
            <div className={s.stat}>
              <b>{summary.count}</b>
              <span>封信</span>
            </div>
            <div className={s.stat}>
              <b>{summary.echoes}</b>
              <span>回声</span>
            </div>
            <div className={s.stat}>
              <b>{summary.sealed}</b>
              <span>封印中</span>
            </div>
          </div>

          {summary.dominantEmotion && (
            <div className={s.dominant}>
              <span
                className={s.dominantDot}
                style={{
                  background: emotionColor(summary.dominantEmotion),
                  color: emotionColor(summary.dominantEmotion),
                }}
              />
              今年最常写下的是
              <b>{emotionLabel(summary.dominantEmotion)}</b>
            </div>
          )}

          <div className={s.chart} role="img" aria-label={`${year} 年每月写信数：${chartLabel}`}>
            {summary.months.map((count, index) => (
              <div
                className={s.monthCol}
                key={index}
                title={`${index + 1} 月 · ${count} 封`}
              >
                <div className={s.track}>
                  <span
                    className={`${s.bar} ${index === currentMonth ? s.barNow : ''}`}
                    style={{ height: `${count === 0 ? 2 : Math.max(10, Math.round((count / maxCount) * 100))}%` }}
                  />
                </div>
                <span className={s.monthLabel}>{MONTHS[index]}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className={s.note}>
          今年还没有写下的星。去年的星光，仍在你的星图里。
        </p>
      )}

      <button
        type="button"
        className={s.revisitBtn}
        onClick={revisitRandom}
        disabled={revisitable.length === 0}
        title={revisitable.length === 0 ? '所有信都还在封印中，等时间开启' : '随机飞向一颗你写过的星'}
      >
        <span aria-hidden>✦</span>
        {revisitable.length === 0 ? '封存的星，等时间开启' : '随机回访一颗星'}
      </button>
    </section>
  );
};
