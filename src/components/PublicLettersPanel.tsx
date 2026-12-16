import { useEffect, useRef, useState } from 'react';
import { useStarStore, type PublicStar } from '../store/starStore';
import { emotionColor, emotionLabel } from './EmotionTag';
import { starSkyPosition } from '../utils/skyProjection';
import s from './PublicLettersPanel.module.css';

type EmotionKey = PublicStar['emotion']['type'];
type FilterKey = 'all' | EmotionKey;

interface PublicLettersPanelProps {
  onClose: () => void;
}

const EMOTION_KEYS: EmotionKey[] = [
  'hope',
  'longing',
  'relief',
  'loneliness',
  'anxiety',
  'regret',
];

/** 相对时间：公开画廊里最需要的是“多久以前”，不是精确时间戳 */
const relativeTime = (timestamp: number, now: number): string => {
  const diff = Math.max(0, now - timestamp);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return minutes + ' 分钟前';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + ' 小时前';
  const days = Math.floor(hours / 24);
  if (days < 7) return days + ' 天前';
  const date = new Date(timestamp);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (date.getFullYear() === new Date(now).getFullYear()) {
    return month + ' 月 ' + day + ' 日';
  }
  return date.getFullYear() + ' 年 ' + month + ' 月 ' + day + ' 日';
};

const echoTotal = (star: PublicStar): number =>
  Object.values(star.echoes).reduce((sum, count) => sum + count, 0);

/**
 * 公开星穹：把所有匿名公开来信铺成一面可浏览、可筛选的星空。
 * 之前“公开星穹”只弹首屏 3 封小卡，这里补上完整画廊与随机回访入口。
 */
export const PublicLettersPanel = ({ onClose }: PublicLettersPanelProps) => {
  const publicStars = useStarStore((state) => state.publicStars);
  const stars = useStarStore((state) => state.stars);
  const viewMode = useStarStore((state) => state.viewMode);
  const setSelectedStar = useStarStore((state) => state.setSelectedStar);
  const setCameraTarget = useStarStore((state) => state.setCameraTarget);
  const setIsSidebarOpen = useStarStore((state) => state.setIsSidebarOpen);
  const setIsLetterOpen = useStarStore((state) => state.setIsLetterOpen);

  const [filter, setFilter] = useState<FilterKey>('all');
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // 打开时锁滚动、Esc 关闭、焦点留在面板内（关闭后还给原来的元素）
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusables = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previous?.focus();
    };
  }, []);

  const now = Date.now();
  const sorted = [...publicStars].sort((a, b) => b.createdAt - a.createdAt);
  const visible = filter === 'all' ? sorted : sorted.filter((star) => star.emotion.type === filter);
  const isSkyEmpty = publicStars.length === 0;

  const flyTo = (publicStar: PublicStar) => {
    const star = stars.find((item) => item.id === publicStar.starId);
    if (!star) return;
    setSelectedStar(star);
    setCameraTarget(viewMode === 'sky' ? starSkyPosition(star) : star.position);
    setIsSidebarOpen(false);
    onClose();
  };

  const randomRead = () => {
    if (visible.length === 0) return;
    flyTo(visible[Math.floor(Math.random() * visible.length)]);
  };

  const writeLetter = () => {
    onClose();
    setIsLetterOpen(true);
  };

  const countFor = (key: EmotionKey) =>
    publicStars.filter((star) => star.emotion.type === key).length;

  return (
    <div
      className={s.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="public-letters-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={s.panel} ref={panelRef}>
        <header className={s.head}>
          <div className={s.headText}>
            <div className={s.kicker}>OPEN SKY · ANONYMOUS LETTERS</div>
            <h2 id="public-letters-title" className={s.title}>公开星穹</h2>
            <p className={s.subtitle}>每一封匿名来信，都对应一颗真实的恒星</p>
          </div>
          <div className={s.headActions}>
            <button
              type="button"
              className={s.randomBtn}
              onClick={randomRead}
              disabled={visible.length === 0}
              title="从当前筛选里随机读一封"
              aria-label="从当前筛选里随机读一封"
            >
              <span aria-hidden>⇄</span>
              <span className={s.randomText}>随机读一封</span>
            </button>
            <button
              ref={closeRef}
              type="button"
              className={s.closeBtn}
              onClick={onClose}
              aria-label="关闭公开星穹"
              title="关闭"
            >
              ✕
            </button>
          </div>
        </header>

        <div className={s.toolbar}>
          <div className={s.filters} role="group" aria-label="按情绪筛选公开来信">
            <button
              type="button"
              className={filter === 'all' ? s.filter + ' ' + s.filterOn : s.filter}
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              全部
              <span className={s.filterCount}>{publicStars.length}</span>
            </button>
            {EMOTION_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                className={filter === key ? s.filter + ' ' + s.filterOn : s.filter}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {emotionLabel(key)}
                <span className={s.filterCount}>{countFor(key)}</span>
              </button>
            ))}
          </div>
          <span className={s.resultCount}>共 {visible.length} 封</span>
        </div>

        {isSkyEmpty ? (
          <div className={s.empty}>
            <div className={s.emptyIcon} aria-hidden>✦</div>
            <h3 className={s.emptyTitle}>公开星穹还很安静</h3>
            <p className={s.emptyText}>
              写下第一封匿名来信，让另一个正在仰望星空的人，遇见你的心事。
            </p>
            <button type="button" className={s.emptyBtn} onClick={writeLetter}>
              <span aria-hidden>✉</span> 写一封信
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className={s.empty}>
            <div className={s.emptyIcon} aria-hidden>☾</div>
            <h3 className={s.emptyTitle}>这片情绪下暂时没有来信</h3>
            <p className={s.emptyText}>换个心情看看，或者把此刻的自己交给星星。</p>
            <button type="button" className={s.emptyBtn} onClick={() => setFilter('all')}>
              看全部来信
            </button>
          </div>
        ) : (
          <div className={s.grid}>
            {visible.map((publicStar) => {
              const total = echoTotal(publicStar);
              return (
                <button
                  key={String(publicStar.id)}
                  type="button"
                  className={s.card}
                  style={{ borderLeftColor: emotionColor(publicStar.emotion.type) }}
                  onClick={() => flyTo(publicStar)}
                  title="飞向这颗星"
                >
                  <span className={s.cardTop}>
                    <span className={s.emo}>
                      <i
                        className={s.emoDot}
                        style={{
                          background: emotionColor(publicStar.emotion.type),
                          color: emotionColor(publicStar.emotion.type),
                        }}
                      />
                      {emotionLabel(publicStar.emotion.type)}
                    </span>
                    <span className={s.time}>{relativeTime(publicStar.createdAt, now)}</span>
                  </span>
                  <span className={s.content}>“{publicStar.content}”</span>
                  <span className={s.meta}>
                    <span>{total > 0 ? total + ' 个回声' : '还没有回声'}</span>
                    <span>HYG-{publicStar.starId}</span>
                  </span>
                  <span className={s.fly}>飞向它 →</span>
                </button>
              );
            })}
          </div>
        )}

        <footer className={s.foot}>
          所有来信均为匿名公开内容 · 请温柔对待陌生人的心事
        </footer>
      </div>
    </div>
  );
};
