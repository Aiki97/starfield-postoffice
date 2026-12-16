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

const LINE = 'rgba(188, 202, 244, 0.13)';
const LINE_SOFT = 'rgba(188, 202, 244, 0.1)';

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
        background: 'rgba(0, 2, 6, 0.74)', backdropFilter: 'blur(8px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(560px, 94vw)', maxHeight: '84vh', overflowY: 'auto',
          background: 'rgba(8, 10, 19, 0.9)', border: `1px solid ${LINE}`,
          borderRadius: 16, padding: '26px 26px 24px', color: '#eef0f8',
          boxShadow: '0 24px 80px rgba(0,0,0,0.6)',
          backdropFilter: 'blur(26px) saturate(135%)',
          animation: 'slideUp 0.3s ease-out',
        }}
      >
        {/* 头部：眼科标签 + 衬线标题 */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
          <div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 8.5, letterSpacing: '2.2px', color: '#626a86', marginBottom: 7 }}>
              ✦ 在此 · 心情自评
            </div>
            <div style={{ fontFamily: 'var(--serif)', fontSize: 20, fontWeight: 600, letterSpacing: '2px' }}>
              {result ? result.title : '心情自评'}
            </div>
            <div style={{ fontSize: 12, color: '#626a86', marginTop: 6, lineHeight: 1.7 }}>
              {result
                ? '关于「过去两周」的自评结果'
                : '9 个问题，关于「过去两周」的你。写下来的答案，只属于这一刻。'}
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="关闭"
            style={{
              width: 30, height: 30, borderRadius: 8, border: 'none', cursor: 'pointer',
              background: 'rgba(255,255,255,0.04)', color: '#626a86', fontSize: 15, flexShrink: 0,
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
                  marginTop: 12, padding: '12px 14px', borderRadius: 12,
                  background: 'rgba(255,255,255,0.02)', border: `1px solid ${LINE_SOFT}`,
                }}
              >
                <div style={{ fontSize: 14, lineHeight: 1.6 }}>
                  <span style={{ color: '#8ab8ff', marginRight: 8 }}>{item.id}.</span>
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
                          fontSize: 12,
                          border: `1px solid ${selected ? 'rgba(207, 224, 255, 0.7)' : 'rgba(188, 202, 244, 0.14)'}`,
                          background: selected ? 'rgba(207, 224, 255, 0.14)' : 'transparent',
                          color: selected ? '#eaf2ff' : '#a6adc6', transition: 'all 0.15s',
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
              <span style={{ fontSize: 12, fontFamily: 'var(--mono)', letterSpacing: '0.6px', color: answeredCount === 9 ? '#cfe0ff' : '#626a86' }}>
                已完成 {answeredCount} / 9
              </span>
              <button
                onClick={submit}
                disabled={!canSubmit}
                style={{
                  padding: '10px 26px', borderRadius: 10, cursor: canSubmit ? 'pointer' : 'not-allowed',
                  border: 'none', fontSize: 14, fontWeight: 600,
                  background: canSubmit ? '#cfe0ff' : 'rgba(255,255,255,0.06)',
                  color: canSubmit ? '#070a12' : '#626a86', opacity: canSubmit ? 1 : 0.7,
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
                marginTop: 16, padding: '16px 18px', borderRadius: 12,
                background: 'rgba(207, 224, 255, 0.05)',
                border: `1px solid ${LINE}`,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 30, fontWeight: 700, color: '#eaf2ff', fontFamily: 'var(--serif)' }}>{result.total}</span>
                <span style={{ fontSize: 14, color: '#a6adc6' }}>分 · {result.label}</span>
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.8, color: '#a6adc6', marginTop: 10 }}>{result.advice}</div>
            </div>

            {/* 求助通道（重度 / 第 9 项阳性时出现） */}
            {result.needsReferral && (
              <div
                style={{
                  marginTop: 12, padding: '14px 16px', borderRadius: 12,
                  background: 'rgba(255, 180, 140, 0.07)',
                  border: '1px solid rgba(255, 180, 140, 0.28)',
                }}
              >
                <div style={{ fontSize: 14, fontWeight: 600, color: '#ffd9b0', marginBottom: 6 }}>◍ 此刻，请把这份重量分出去</div>
                {HELP_LINES.map((line) => (
                  <div key={line} style={{ fontSize: 13, color: '#ffd9b0', lineHeight: 1.9 }}>· {line}</div>
                ))}
              </div>
            )}

            {/* 免责声明 */}
            <div style={{ fontSize: 11, color: '#626a86', lineHeight: 1.8, marginTop: 14 }}>
              {PHQ9_DISCLAIMER}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
              <button
                onClick={reset}
                style={{
                  padding: '8px 18px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
                  border: `1px solid ${LINE}`, background: 'transparent', color: '#a6adc6',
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
