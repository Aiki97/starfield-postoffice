/**
 * 星穹邮局 · 真人反馈闭环（写前/写后感受对比）
 *
 * 设计意图：验证"写信→被读懂→认领星星"是否真的让用户感觉好一点。
 * - 回顾式采集（写前心情在结果页回想填写），尽量减少填写成本
 * - 完全匿名：只存 1-10 分与可选一句话，用于长期产品迭代（聚合看板可见）
 * - 默认折叠，绝不打扰结果页仪式感；提交后静默感谢，本次会话不重复出现
 */
import { useState } from 'react';
import { submitFeedback } from '../utils/api';

const MOOD_LABELS = ['很糟', '低落', '一般', '还好', '很好'];

export const FeedbackStrip = () => {
  const [open, setOpen] = useState(false);
  const [before, setBefore] = useState(5);
  const [after, setAfter] = useState(5);
  const [comment, setComment] = useState('');
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    const ok = await submitFeedback(before, after, comment.trim() || undefined);
    setSaving(false);
    if (ok) setDone(true);
  };

  if (done) {
    return (
      <div style={{ marginTop: 14, fontSize: 12, color: '#7fb2c8', textAlign: 'center' }}>
        ♡ 星星收到你的心事了。谢谢你的信任。
      </div>
    );
  }

  return (
    <div
      style={{
        marginTop: 14,
        borderRadius: 12,
        border: '1px solid rgba(120,150,200,0.14)',
        background: 'rgba(30,42,70,0.35)',
        padding: open ? '12px 14px' : '8px 12px',
        textAlign: 'center',
      }}
    >
      {!open ? (
        <button
          onClick={() => setOpen(true)}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#8ea4c4', fontSize: 12 }}
        >
          ✉ 如果可以，告诉星星这封信带给你的变化
        </button>
      ) : (
        <>
          <div style={{ fontSize: 12, color: '#b8c8e4', marginBottom: 10 }}>
            如果愿意，用 1-10 分告诉星星：写完这封信后，你感觉怎样了？（匿名，只用于星星变得更好）
          </div>

          <div style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 11, color: '#7d8ba5', marginBottom: 4 }}>写下这封信之前的心情</div>
            <input
              type="range" min={1} max={10} value={before}
              onChange={(e) => setBefore(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#4a7fd0' }}
            />
            <div style={{ fontSize: 11, color: '#6a7a90' }}>{MOOD_LABELS[Math.round((before - 1) / 2)]} · {before}/10</div>
          </div>

          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, color: '#7d8ba5', marginBottom: 4 }}>现在（读完星星的回音之后）</div>
            <input
              type="range" min={1} max={10} value={after}
              onChange={(e) => setAfter(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#6a5acd' }}
            />
            <div style={{ fontSize: 11, color: '#6a7a90' }}>{MOOD_LABELS[Math.round((after - 1) / 2)]} · {after}/10</div>
          </div>

          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={200}
            placeholder="想对星星说的一句话（可选）"
            style={{
              width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8,
              border: '1px solid rgba(100,140,200,0.25)', background: 'rgba(255,255,255,0.04)',
              color: '#d8e4f4', fontSize: 12, outline: 'none', marginBottom: 10,
            }}
          />

          <button
            onClick={() => void submit()}
            disabled={saving}
            style={{
              padding: '7px 22px', borderRadius: 10, cursor: saving ? 'wait' : 'pointer',
              border: 'none', fontSize: 12, fontWeight: 600,
              background: 'linear-gradient(135deg, #4a7fd0, #6a5acd)', color: '#fff',
            }}
          >
            {saving ? '发送中…' : '告诉星星'}
          </button>
        </>
      )}
    </div>
  );
};