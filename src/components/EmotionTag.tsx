import type { EmotionVector } from '../store/starStore';
import s from './EmotionTag.module.css';

/** 情绪类型 → 中文标签 */
export const EMOTION_LABELS: Record<string, string> = {
  longing: '思念', regret: '遗憾', relief: '释然',
  anxiety: '焦虑', loneliness: '孤独', hope: '希望',
};

/** 情绪类型 → 令牌色（与恒星光谱色一致） */
export const EMOTION_COLORS: Record<string, string> = {
  hope: 'var(--em-hope)',
  loneliness: 'var(--em-lonely)',
  anxiety: 'var(--em-anxiety)',
  longing: 'var(--em-miss)',
  regret: 'var(--em-regret)',
  relief: 'var(--em-relief)',
};

export const emotionLabel = (type: string): string => EMOTION_LABELS[type] || '心声';
export const emotionColor = (type: string): string => EMOTION_COLORS[type] || 'var(--text-3)';

/** 情绪标签：色点 + 文案（星图列表 / 侧栏 / 面板通用） */
export const EmotionTag = ({
  type,
  size = 'md',
}: {
  type: EmotionVector['type'] | string;
  size?: 'sm' | 'md';
}) => (
  <span className={`${s.tag} ${size === 'sm' ? s.sm : s.md}`}>
    <span className={s.dot} style={{ background: emotionColor(type), color: emotionColor(type) }} />
    {emotionLabel(type)}
  </span>
);
