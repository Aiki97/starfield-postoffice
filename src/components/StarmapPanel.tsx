/**
 * 星穹邮局 · 我的星图
 * 双端复用：PC = 右侧玻璃态悬浮面板（variant=panel）；手机 = 星图 Tab 全屏页（variant=page）
 */
import { useState } from 'react';
import { useStarStore, ECHO_LABELS, type EchoType } from '../store/starStore';
import { starSkyPosition } from '../utils/skyProjection';
import { MoodNote } from './MoodNote';
import { YearInStars } from './YearInStars';
import { EmotionTag } from './EmotionTag';
import { speak, isSpeechSynthesisSupported } from '../utils/speech';
import { deliveryBadge } from '../utils/deliveryState';
import s from '../App.module.css';

const TEMP_LABELS: Record<string, string> = {
  warm: '温暖', neutral: '平和', cold: '清冷',
};

const EMOTION_FILTERS: { key: string; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'hope', label: '希望' },
  { key: 'loneliness', label: '孤独' },
  { key: 'anxiety', label: '焦虑' },
  { key: 'longing', label: '思念' },
  { key: 'regret', label: '遗憾' },
  { key: 'relief', label: '释然' },
];

interface StarmapPanelProps {
  /** panel = PC 悬浮面板；page = 手机全屏页 */
  variant?: 'panel' | 'page';
  onClose?: () => void;
}

export const StarmapPanel = ({ variant = 'panel', onClose }: StarmapPanelProps) => {
  const letters = useStarStore((st) => st.letters);
  const viewMode = useStarStore((st) => st.viewMode);
  const domainName = useStarStore((st) => st.domainName);
  const setDomainName = useStarStore((st) => st.setDomainName);
  const setIsSidebarOpen = useStarStore((st) => st.setIsSidebarOpen);
  const setSelectedStar = useStarStore((st) => st.setSelectedStar);
  const setCameraTarget = useStarStore((st) => st.setCameraTarget);

  const [domainEditing, setDomainEditing] = useState(false);
  const [domainInput, setDomainInput] = useState('');
  const [filter, setFilter] = useState('all');

  const flyToLetterStar = (starId: number) => {
    const star = useStarStore.getState().stars.find((x) => x.id === starId);
    if (!star) return;
    setSelectedStar(star);
    setCameraTarget(viewMode === 'sky' ? starSkyPosition(star) : star.position);
    if (variant === 'page') {
      // 手机端星图是全屏页，必须真正关闭才能看到飞过去的星
      setIsSidebarOpen(false);
      onClose?.();
    }
  };

  const close = () => {
    if (onClose) onClose();
    else setIsSidebarOpen(false);
  };

  const visible = filter === 'all' ? letters : letters.filter((l) => l.emotion.type === filter);

  return (
    <aside className={s.starmapPanel}>
      <div className={s.panelHead}>
        <div className={s.panelHeadMain}>
          <span className={s.panelEyebrow}>✦ 03 / 我的星图</span>
          {domainEditing ? (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                className={s.spInput}
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                maxLength={16}
                autoFocus
                placeholder="星域名称"
              />
              <button
                className={s.spMiniBtn}
                onClick={() => {
                  if (domainInput.trim()) setDomainName(domainInput.trim());
                  setDomainEditing(false);
                }}
              >
                保存
              </button>
            </div>
          ) : (
            <span
              className={s.panelTitle}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                setDomainInput(domainName);
                setDomainEditing(true);
              }}
              title="点击重命名你的星域"
            >
              {domainName}
            </span>
          )}
        </div>
        {!domainEditing && <span className={s.panelCount}>{letters.length} 颗</span>}
        {!domainEditing && (
          <button className={s.panelClose} onClick={close} title="收起星图">
            ✕
          </button>
        )}
      </div>

      {/* 年度星轨：把这一年的信收成一页，并提供随机回访 */}
      <YearInStars letters={letters} onRevisit={(letter) => flyToLetterStar(letter.starId)} />

      {/* 情绪小记：低落信号时给一句温柔的回应（无信号不出现） */}
      <MoodNote />

      {/* 手机端：情绪筛选 */}
      {variant === 'page' && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '10px 2px 4px' }}>
          {EMOTION_FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              style={{
                fontSize: 11,
                color: filter === f.key ? 'var(--gold-bright)' : 'var(--text-2)',
                border: `1px solid ${filter === f.key ? 'rgba(207,224,255,0.45)' : 'var(--line)'}`,
                background: filter === f.key ? 'var(--gold-dim)' : 'rgba(255,255,255,0.02)',
                borderRadius: 999,
                padding: '4px 12px',
                cursor: 'pointer',
                fontFamily: 'var(--sans)',
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      <div className={s.panelList}>
        {letters.length === 0 ? (
          <div className={s.panelEmpty}>
            还没有星星属于你
            <br />
            写一封信，让宇宙为你选一颗
          </div>
        ) : visible.length === 0 ? (
          <div className={s.panelEmpty}>这种情绪的星星还没有<br />写下一封，让它亮起</div>
        ) : (
          visible.map((letter) => {
            const sealed = letter.capsuleOpenAt && Date.now() < letter.capsuleOpenAt;
            const undelivered = deliveryBadge(letter.delivery);
            return (
              <button
                key={letter.starId}
                className={s.letterCard}
                onClick={() => flyToLetterStar(letter.starId)}
              >
                <span
                  className={s.edot}
                  style={{
                    background:
                      letter.emotion.type === 'hope' ? 'var(--em-hope)'
                      : letter.emotion.type === 'loneliness' ? 'var(--em-lonely)'
                      : letter.emotion.type === 'anxiety' ? 'var(--em-anxiety)'
                      : letter.emotion.type === 'longing' ? 'var(--em-miss)'
                      : letter.emotion.type === 'regret' ? 'var(--em-regret)'
                      : 'var(--em-relief)',
                    color:
                      letter.emotion.type === 'hope' ? 'var(--em-hope)'
                      : letter.emotion.type === 'loneliness' ? 'var(--em-lonely)'
                      : letter.emotion.type === 'anxiety' ? 'var(--em-anxiety)'
                      : letter.emotion.type === 'longing' ? 'var(--em-miss)'
                      : letter.emotion.type === 'regret' ? 'var(--em-regret)'
                      : 'var(--em-relief)',
                  }}
                />
                <span className={s.txt}>
                  <span className={s.snip}>
                    {sealed ? '◌ 这封信寄给未来的自己，封印中' : letter.content}
                  </span>
                  <span className={s.meta}>
                    <EmotionTag type={letter.emotion.type} size="sm" />
                    {' '}HYG-{letter.starId} · {TEMP_LABELS[letter.emotion.temperature]} ·{' '}
                    {new Date(letter.createdAt).toLocaleDateString('zh-CN')}
                    {undelivered && (
                      <span className={s.undelivered} title="这封信只存在本机，尚未送达星空">
                        {undelivered}
                      </span>
                    )}
                    {sealed && (
                      <span className={s.capsule}>
                        {' '}⏳ {Math.max(0, Math.ceil((letter.capsuleOpenAt! - Date.now()) / 86400000))} 天后开启
                      </span>
                    )}
                  </span>
                  {(Object.keys(ECHO_LABELS) as EchoType[]).some((k) => letter.echoes[k] > 0) && (
                    <span style={{ display: 'flex', gap: 8, marginTop: 5, flexWrap: 'wrap' }}>
                      {(Object.keys(ECHO_LABELS) as EchoType[]).map((k) =>
                        letter.echoes[k] > 0 ? (
                          <span key={k} style={{ fontSize: 10, color: 'var(--blue)', fontFamily: 'var(--mono)' }}>
                            {ECHO_LABELS[k]} {letter.echoes[k]}
                          </span>
                        ) : null,
                      )}
                    </span>
                  )}
                </span>
                {isSpeechSynthesisSupported() && !sealed && (
                  <span
                    className={s.spSpeak}
                    onClick={(e) => {
                      e.stopPropagation();
                      speak(letter.content);
                    }}
                    title="朗读这封信"
                  >
                    ◍
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      <div className={s.panelFoot}>点击信件 · 相机飞向对应恒星</div>
    </aside>
  );
};
