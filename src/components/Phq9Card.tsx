/**
 * 星穹邮局 · 心情自评（PHQ-9 自评量表）
 *
 * 定位：情绪关怀链的"用户显式自评"一环。9 题自评 -> 分级陪伴文案。
 * 边界：
 * - 结果页始终显示免责声明（自评参考，不做诊断）。
 * - 重度 / 第 9 项阳性 -> 只展示求助渠道（12356），不输出诊断。
 * - 落库仅存总分/分级/自伤标志（不存题目与作答，隐私最小化），用于长期持续照护。
 */
import { useState } from 'react';
import {
  PHQ9_ITEMS,
  PHQ9_OPTIONS,
  scorePhq9,
  PHQ9_DISCLAIMER,
  type Phq9Result,
} from '../utils/phq9';
import { submitPhq9 } from '../utils/api';

const HELP_LINES = [
  '全国 24 小时心理援助热线：12356',
  '北京心理危机研究与干预中心：010-82951332',
];

export const Phq9Card = ({ onClose }: { onClose: () => void }) => {
  const [answers, setAnswers] = useState<number[]>(new Array(9).fill(-1));
  const [result, setResult] = useState<Phq9Result | null>(null);

  const answeredCount = answers.filter((v) => v >= 0).length;
  const canSubmit = answeredCount === 9;

  const submit = () => {
    if (!canSubmit) return;
    const r = scorePhq9(answers);
    setResult(r);
    // 长期照护：只上报总分/分级/自伤标志；失败静默，绝不影响用户看结果
    void submitPhq9(r.total, r.level, r.riskItem9);
  };

  const reset = () => {
    setAnswers(new Array(9).fill(-1));
    setResult(null);
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 80,
        background: 'rgba(4, 8, 18, 0.78)', backdropFilter: 'blur(8px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(560px, 94vw)', maxHeight: '84vh', overflowY: 'auto',
          background: 'rgba(10, 16, 32, 0.97)', border: '1px solid rgba(100, 140, 200, 0.18)',
          borderRadius: 20, padding: '24px 26px', color: '#d8e4f4',
          boxShadow: '0 24px 80px rgba(0,0,0,0.6)', animation: 'slideUp 0.3s ease-out',
        }}
      >
        {/* 头部 */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: 0.5 }}>
              {result ? result.title : '⚖️ 心情自评'}
            </div>
            <div style={{ fontSize: 12, color: '#6a7a90', marginTop: 4, lineHeight: 1.6 }}>
              {result
                ? '关于「过去两周」的自评结果'
                : '9 个问题，关于「过去两周」的你。写下来的答案，只属于这一刻。'}
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="关闭"
            style={{
              width: 32, height: 32, borderRadius: 10, border: 'none', cursor: 'pointer',
              background: 'rgba(255,255,255,0.06)', color: '#6a7a90', fontSize: 16, flexShrink: 0,
            }}
          >
            ✕
          </button>
        </div>

        {!result ? (
          <>
            {/* 题目区 */}
            {PHQ9_ITEMS.map((item, i) => (
              <div
                key={item.id}
                style={{
                  marginTop: 14, padding: '12px 14px', borderRadius: 12,
                  background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(100,140,200,0.08)',
                }}
              >
                <div style={{ fontSize: 14, lineHeight: 1.6 }}>
                  <span style={{ color: '#7fb2ff', marginRight: 8 }}>{item.id}.</span>
                  {item.question}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  {PHQ9_OPTIONS.map((opt) => {
                    const selected = answers[i] === opt.value;
                    return (
                      <button
                        key={opt.value}
                        onClick={() => setAnswers((prev) => prev.map((v, idx) => (idx === i ? opt.value : v)))}
                        style={{
                          flex: 1, minWidth: 86, padding: '7px 4px', borderRadius: 8, cursor: 'pointer',
                          fontSize: 12, border: `1px solid ${selected ? 'rgba(127,178,255,0.7)' : 'rgba(255,255,255,0.1)'}`,
                          background: selected ? 'rgba(127,178,255,0.18)' : 'transparent',
                          color: selected ? '#cfe0ff' : '#7d8ba5', transition: 'all 0.15s',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* 进度与提交 */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 20 }}>
              <span style={{ fontSize: 12, color: answeredCount === 9 ? '#9ad0ff' : '#6a7a90' }}>
                已完成 {answeredCount} / 9
              </span>
              <button
                onClick={submit}
                disabled={!canSubmit}
                style={{
                  padding: '10px 26px', borderRadius: 12, cursor: canSubmit ? 'pointer' : 'not-allowed',
                  border: 'none', fontSize: 14, fontWeight: 600,
                  background: canSubmit ? 'linear-gradient(135deg, #4a7fd0, #6a5acd)' : 'rgba(255,255,255,0.08)',
                  color: canSubmit ? '#fff' : '#5a6a85', opacity: canSubmit ? 1 : 0.6,
                }}
              >
                看看结果
              </button>
            </div>
          </>
        ) : (
          <>
            {/* 结果区 */}
            <div
              style={{
                marginTop: 16, padding: '16px 18px', borderRadius: 14,
                background: 'linear-gradient(135deg, rgba(90,120,190,0.14), rgba(40,55,95,0.16))',
                border: '1px solid rgba(100,140,200,0.16)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 30, fontWeight: 800, color: '#ffe9b8' }}>{result.total}</span>
                <span style={{ fontSize: 14, color: '#b8c8e4' }}>分 · {result.label}</span>
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.8, color: '#c8d8ec', marginTop: 10 }}>{result.advice}</div>
            </div>

            {/* 求助通道（重度 / 第 9 项阳性时出现） */}
            {result.needsReferral && (
              <div
                style={{
                  marginTop: 12, padding: '14px 16px', borderRadius: 14,
                  background: 'linear-gradient(135deg, rgba(150,80,60,0.18), rgba(60,42,66,0.20))',
                  border: '1px solid rgba(255,170,140,0.30)',
                }}
              >
                <div style={{ fontSize: 14, fontWeight: 700, color: '#ffd9b0', marginBottom: 6 }}>💛 此刻，请把这份重量分出去</div>
                {HELP_LINES.map((line) => (
                  <div key={line} style={{ fontSize: 13, color: '#ffd9b0', lineHeight: 1.9 }}>· {line}</div>
                ))}
              </div>
            )}

            {/* 免责声明 */}
            <div style={{ fontSize: 11, color: '#5a6a85', lineHeight: 1.8, marginTop: 14 }}>
              {PHQ9_DISCLAIMER}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
              <button
                onClick={reset}
                style={{
                  padding: '8px 18px', borderRadius: 10, cursor: 'pointer', fontSize: 13,
                  border: '1px solid rgba(100,140,200,0.2)', background: 'transparent', color: '#8ea4c4',
                }}
              >
                再做一次
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};