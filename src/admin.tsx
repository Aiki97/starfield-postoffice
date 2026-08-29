/**
 * 星穹邮局 · 运营看板（长期产品基础设施，非比赛应景）
 *
 * 定位：让"服务了多少人、用户情绪分布如何、危机拦住了几次、真人反馈如何"可被产品团队看见，
 * 支撑长期迭代决策。所有数据均为匿名聚合，不含任何信件内容。
 * 鉴权：与后端 adminGuard 一致（ADMIN_TOKEN，Bearer），token 仅存本机 localStorage。
 */
import { useState, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) || '/api';

const EMOTION_LABELS: Record<string, string> = {
  longing: '思念', regret: '遗憾', relief: '释然',
  anxiety: '焦虑', loneliness: '孤独', hope: '希望',
};
const EMOTION_COLORS: Record<string, string> = {
  longing: '#7fb2ff', regret: '#c8a0ff', relief: '#7fd0a8',
  anxiety: '#ffb07f', loneliness: '#8fb0e8', hope: '#ffd98a',
};

interface Summary {
  generatedAt: string;
  overview: { events: number; letters: number; echoes: number; reports: number; uniqueUsers: number };
  events: { event: string; cnt: number }[];
  emotionDistribution: { emotion_type: string; cnt: number }[];
  topFeatures: [string, number][];
  phq9: { count: number; selfHarmSignals: number; moderateOrAbove: number };
  feedback: { count: number; moodBetter: number; averageDelta: number | null };
  note: string;
}

const g = (key: string): string => localStorage.getItem(key) || '';

const AdminApp = () => {
  const [token, setToken] = useState<string>(() => g('starfield-admin-token'));
  const [data, setData] = useState<Summary | null>(null);
  const [security, setSecurity] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastFetched, setLastFetched] = useState('');

  const fetchAll = async (tk: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/analytics/summary`, {
        headers: { Authorization: `Bearer ${tk}` },
      });
      if (res.status === 401 || res.status === 503) {
        setError('连接失败或令牌无效。请在本地 .env 配置 ADMIN_TOKEN 并携带相同值。');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
      const sec = await fetch(`${API_BASE}/security-status`, { headers: { Authorization: `Bearer ${tk}` } });
      if (sec.ok) setSecurity(await sec.json());
      setLastFetched(new Date().toLocaleTimeString('zh-CN'));
    } catch {
      setError('看板加载失败，请确认后端已启动（npm run server）。');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) { void fetchAll(token); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const card = (title: string, children: ReactNode, color = 'rgba(120,150,200,0.10)') => (
    <div style={{
      background: color, border: '1px solid rgba(120,150,200,0.16)', borderRadius: 16,
      padding: '16px 18px', minWidth: 0,
    }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: '#b8c8e4', marginBottom: 10 }}>{title}</div>
      {children}
    </div>
  );

  const stat = (label: string, value: string | number) => (
    <div style={{ textAlign: 'center', minWidth: 70 }}>
      <div style={{ fontSize: 24, fontWeight: 800, color: '#ffe9b8' }}>{value}</div>
      <div style={{ fontSize: 11, color: '#7d8ba5', marginTop: 2 }}>{label}</div>
    </div>
  );

  const maxDist = Math.max(1, ...(data?.emotionDistribution ?? []).map((d) => d.cnt));

  return (
    <div style={{ minHeight: '100vh', background: '#060b16', color: '#d8e4f4', padding: '28px 20px 60px', fontFamily: 'system-ui, -apple-system, "PingFang SC", sans-serif' }}>
      <div style={{ maxWidth: 940, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 20 }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: 1 }}>星穹邮局 · 运营看板</div>
            <div style={{ fontSize: 12, color: '#6a7a90', marginTop: 4 }}>匿名聚合 · 不包含任何信件内容 · 长期迭代的数据底座</div>
          </div>
          {data && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 11, color: '#5a6a85' }}>更新于 {lastFetched}</span>
              <button onClick={() => { void fetchAll(token); }} style={{ padding: '6px 14px', borderRadius: 8, cursor: 'pointer', border: '1px solid rgba(100,140,200,0.3)', background: 'transparent', color: '#8ea4c4', fontSize: 12 }}>刷新</button>
              <a href={`${API_BASE}/analytics/export`} style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid rgba(100,140,200,0.3)', color: '#8ea4c4', fontSize: 12, textDecoration: 'none' }}>导出 CSV</a>
            </div>
          )}
        </div>

        {!token || !data ? (
          <div style={{ background: 'rgba(30,42,70,0.4)', border: '1px solid rgba(120,150,200,0.16)', borderRadius: 16, padding: '26px 22px', maxWidth: 440 }}>
            <div style={{ fontSize: 14, marginBottom: 10 }}>输入管理令牌（与后端 ADMIN_TOKEN 一致）</div>
            <input
              type="password" value={token} onChange={(e) => setToken(e.target.value)}
              placeholder="ADMIN_TOKEN"
              style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(100,140,200,0.3)', background: 'rgba(255,255,255,0.05)', color: '#d8e4f4', fontSize: 14, outline: 'none', marginBottom: 12 }}
            />
            <button onClick={() => { localStorage.setItem('starfield-admin-token', token); void fetchAll(token); }} style={{ padding: '10px 24px', borderRadius: 10, border: 'none', cursor: 'pointer', background: 'linear-gradient(135deg,#4a7fd0,#6a5acd)', color: '#fff', fontWeight: 600, fontSize: 14 }}>进入看板</button>
            {error && <div style={{ color: '#ff9c8a', fontSize: 12, marginTop: 10, lineHeight: 1.6 }}>{error}</div>}
          </div>
        ) : (
          <>
            {/* 总览 */}
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 16 }}>
              {card('总览', (
                <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', justifyContent: 'space-between' }}>
                  {stat('用户', data.overview.uniqueUsers)}
                  {stat('信件', data.overview.letters)}
                  {stat('回声', data.overview.echoes)}
                  {stat('举报', data.overview.reports)}
                  {stat('行为事件', data.overview.events)}
                </div>
              ))}
            </div>

            {/* 情绪分布 */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, marginBottom: 16 }}>
              {card('用户情绪分布（全部信件，仅类型统计）', (
                data.emotionDistribution.length === 0 ? <div style={{ fontSize: 12, color: '#6a7a90' }}>暂无数据</div> :
                data.emotionDistribution.map((d) => (
                  <div key={d.emotion_type} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <span style={{ width: 52, fontSize: 12, color: '#b8c8e4' }}>{EMOTION_LABELS[d.emotion_type] || d.emotion_type}</span>
                    <div style={{ flex: 1, height: 12, borderRadius: 6, background: 'rgba(255,255,255,0.06)', overflow: 'hidden' }}>
                      <div style={{ width: `${(d.cnt / maxDist) * 100}%`, height: '100%', background: EMOTION_COLORS[d.emotion_type] || '#7fb2ff', borderRadius: 6 }} />
                    </div>
                    <span style={{ width: 30, textAlign: 'right', fontSize: 12, color: '#ffe9b8' }}>{d.cnt}</span>
                  </div>
                ))
              ))}

              {card('情绪关怀 · PHQ-9', (
                <div>
                  <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 8 }}>
                    {stat('自评次数', data.phq9.count)}
                    {stat('中重度(≥10)', data.phq9.moderateOrAbove)}
                    {stat('自伤信号', data.phq9.selfHarmSignals)}
                  </div>
                  <div style={{ fontSize: 11, color: '#7d8ba5', marginTop: 6 }}>仅统计分数分布，不存储任何作答内容。</div>
                </div>
              ))}

              {card('真人反馈（写给星星后的变化）', (
                <div>
                  <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                    {stat('反馈数', data.feedback.count)}
                    {stat('感觉变好', data.feedback.moodBetter)}
                    {stat('平均变化', data.feedback.averageDelta === null ? '—' : (data.feedback.averageDelta > 0 ? '+' + data.feedback.averageDelta : String(data.feedback.averageDelta)))}
                  </div>
                  <div style={{ fontSize: 11, color: '#7d8ba5', marginTop: 6 }}>
                    平均变化 = 写后感受均值 − 写前感受均值。持续为正 → "被读懂"的疗愈效果有数据支撑。
                  </div>
                </div>
              ))}
            </div>

            {/* 功能使用排行 */}
            {data.topFeatures.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                {card('功能使用排行（埋点元数据）', (
                  <div>
                    {data.topFeatures.map(([k, v]) => (
                      <div key={k} style={{ fontSize: 12, color: '#9db0c8', padding: '3px 0', display: 'flex', justifyContent: 'space-between', maxWidth: 420 }}>
                        <span>{k}</span><span style={{ color: '#ffe9b8' }}>{v}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}

            {security && (
              <div style={{ marginBottom: 16 }}>
                {card('安全状态', (
                  <div style={{ fontSize: 12, lineHeight: 2, display: 'flex', flexWrap: 'wrap', gap: '4px 18px' }}>
                    {Object.entries(security).map(([k, v]) => (
                      <span key={k} style={{ color: v === 'ok' || v === true ? '#7fd0a8' : '#ffd98a' }}>
                        {k}: {String(v)}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            )}

            <div style={{ fontSize: 11, color: '#4a5870', maxWidth: 720, lineHeight: 1.8, marginTop: 18 }}>
              数据口径：{data.note}。隐私红线：本看板只展示聚合指标，任何情况下不展示信件内容与个人作答数据。
            </div>
          </>
        )}
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<AdminApp />);