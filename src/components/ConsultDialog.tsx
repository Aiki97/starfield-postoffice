/**
 * 星穹邮局 · 线上智能咨询（附件5「心理健康智能服务类」第三能力：线上智能咨询）
 *
 * 写信 → 被读懂 → 若还想聊聊，在这里和"星星"多谈几句：
 * - 多轮对话：服务端自动注入该用户最近一次 PHQ-9 与情绪趋势作为上下文
 * - 危机信号：温柔坚定的求助引导 + 危机卡片（12356 / 120）
 * - 隐私边界：只发送你在这里输入的话，信件正文不会传给 AI；对话内容不落库
 */
import { useEffect, useRef, useState } from 'react';
import { sendConsultMessage, type ConsultMsg } from '../utils/api';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

const OPENERS = [
  '我在这里。今晚想说点什么，我都听着——从最重的那一句开始就好。',
  '有些话搁在心里久了会沉。此刻最想说的，慢慢讲给我听。',
];

const QUICK_TIPS = [
  '我最近常常睡不着',
  '我不知道该和谁说',
  '我好像对什么都没了兴趣',
  '谢谢你听我说这些',
];

const bubbleUser = {
  alignSelf: 'flex-end',
  background: 'rgba(207, 224, 255, 0.13)',
  border: '1px solid rgba(207, 224, 255, 0.3)',
  color: '#eef0f8',
} as const;

const bubbleStar = {
  alignSelf: 'flex-start',
  background: 'rgba(255, 255, 255, 0.025)',
  border: '1px solid rgba(188, 202, 244, 0.13)',
  color: '#a6adc6',
} as const;

export const ConsultDialog = ({ isOpen, onClose }: Props) => {
  const [messages, setMessages] = useState<ConsultMsg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [crisis, setCrisis] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  // 每次打开都是全新会话：不携带上一轮内容，也不读取任何信件
  useEffect(() => {
    if (!isOpen) return;
    const opener = OPENERS[Math.floor(Math.random() * OPENERS.length)];
    setMessages([{ role: 'assistant', content: opener }]);
    setInput('');
    setCrisis(false);
    setError('');
    setSending(false);
  }, [isOpen]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, sending]);

  if (!isOpen) return null;

  const send = async (text?: string) => {
    const msg = (text ?? input).trim();
    if (!msg || sending) return;
    setInput('');
    setError('');
    const history = messages.filter((m) => m.role === 'user' || m.role === 'assistant');
    setMessages((m) => [...m, { role: 'user', content: msg }]);
    setSending(true);
    try {
      const r = await sendConsultMessage(msg, history);
      // 危机跟随最新判定：用户后续表达好转 → 红卡自动解除（不再会话级常驻）
      setCrisis(!!r.crisis);
      setMessages((m) => [...m, { role: 'assistant', content: r.reply }]);
    } catch {
      setError('消息没送出去，可能是网络在飘，稍后再试');
      setMessages((m) => [...m, { role: 'assistant', content: '我刚刚走神了……你愿意再说一遍吗？' }]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="和星星聊聊"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 2, 6, 0.74)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 300,
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: 'min(420px, 100%)',
          maxHeight: 'min(620px, 86vh)',
          borderRadius: 16,
          border: '1px solid rgba(188, 202, 244, 0.13)',
          background: 'rgba(8, 10, 19, 0.9)',
          boxShadow: '0 24px 80px rgba(0, 0, 0, 0.6)',
          backdropFilter: 'blur(26px) saturate(135%)',
          WebkitBackdropFilter: 'blur(26px) saturate(135%)',
          overflow: 'hidden',
        }}
      >
        {/* 头部：眼科标签 + 衬线标题 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            padding: '20px 18px 14px',
            borderBottom: '1px solid rgba(188, 202, 244, 0.13)',
          }}
        >
          <div>
            <div
              style={{
                fontFamily: 'var(--mono)',
                fontSize: 8.5,
                letterSpacing: '2.2px',
                color: '#626a86',
                marginBottom: 7,
              }}
            >
              ✦ 在此 · AI 陪伴
            </div>
            <div
              style={{
                fontFamily: 'var(--serif)',
                fontSize: 20,
                fontWeight: 600,
                letterSpacing: '2px',
                lineHeight: 1.2,
                color: '#eef0f8',
              }}
            >
              和星星聊聊
            </div>
            <div style={{ fontSize: 10.5, color: '#626a86', marginTop: 6, letterSpacing: '0.3px' }}>
              不读取你的信 · 只听见你在这里说的话
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              border: 'none',
              background: 'transparent',
              color: '#626a86',
              fontSize: 20,
              cursor: 'pointer',
              lineHeight: 1,
              padding: 0,
            }}
            aria-label="关闭"
          >
            ×
          </button>
        </div>

        {/* 对话区 */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: 16,
          }}
        >
          {messages.map((m, i) => (
            <div
              key={i}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: m.role === 'user' ? 'flex-end' : 'flex-start',
              }}
            >
              <div
                style={{
                  maxWidth: '82%',
                  padding: '9px 12px',
                  borderRadius: 14,
                  fontSize: 13,
                  lineHeight: 1.75,
                  whiteSpace: 'pre-line',
                  ...(m.role === 'user' ? bubbleUser : bubbleStar),
                }}
              >
                {m.content}
              </div>
            </div>
          ))}
          {sending && (
            <div style={{ alignSelf: 'flex-start', fontSize: 12, color: '#626a86' }}>
              星星正在组织语言…
            </div>
          )}
          {error && (
            <div style={{ alignSelf: 'center', fontSize: 11, color: '#ff9a9a' }}>{error}</div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* 危机卡片（合规红线：出现自伤/轻生信号时，置顶显示求助通道） */}
        {crisis && (
          <div
            style={{
              margin: '0 12px 10px',
              padding: 10,
              borderRadius: 12,
              background: 'rgba(255, 90, 90, 0.10)',
              border: '1px solid rgba(255, 120, 120, 0.4)',
              fontSize: 12,
              lineHeight: 1.8,
              color: '#ffc0c0',
              whiteSpace: 'pre-line',
            }}
          >
            ◍ 如果你现在很痛苦，请一定联系信任的人，或拨打 24 小时心理援助热线 12356；情况危急请直接拨打 120。你不必一个人扛。
          </div>
        )}

        {/* 快捷话头（前几条消息内出现，替不擅长开口的人起头） */}
        {messages.length <= 4 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 12px 10px' }}>
            {QUICK_TIPS.map((tip) => (
              <button
                key={tip}
                onClick={() => send(tip)}
                disabled={sending}
                style={{
                  border: '1px solid rgba(188, 202, 244, 0.16)',
                  background: 'rgba(255, 255, 255, 0.02)',
                  color: '#a6adc6',
                  borderRadius: 999,
                  padding: '5px 11px',
                  fontSize: 12,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {tip}
              </button>
            ))}
          </div>
        )}

        {/* 输入区 */}
        <div
          style={{
            display: 'flex',
            gap: 8,
            padding: 12,
            borderTop: '1px solid rgba(188, 202, 244, 0.13)',
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="和星星说点什么…"
            maxLength={500}
            style={{
              flex: 1,
              minWidth: 0,
              padding: '10px 14px',
              borderRadius: 999,
              border: '1px solid rgba(188, 202, 244, 0.16)',
              background: 'rgba(0, 0, 0, 0.28)',
              color: '#eef0f8',
              outline: 'none',
              fontFamily: 'inherit',
              fontSize: 13,
            }}
          />
          <button
            onClick={() => send()}
            disabled={sending || !input.trim()}
            style={{
              flex: '0 0 auto',
              border: 'none',
              borderRadius: 999,
              padding: '10px 18px',
              background: sending ? 'rgba(207, 224, 255, 0.35)' : '#cfe0ff',
              color: '#070a12',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
              fontFamily: 'inherit',
              opacity: !sending && !input.trim() ? 0.5 : 1,
            }}
          >
            发送
          </button>
        </div>
      </div>
    </div>
  );
};
