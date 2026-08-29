/**
 * 星穹邮局 · 星图百科（已收藏星光碎片）
 *
 * 自由探索的"收藏"维度：在星空点击知名恒星 → 收藏星光档案，
 * 在这里浏览全部收藏（科学/神话/中国星宿/诗词），并可取消收藏。
 */
import { useStarStore } from '../store/starStore';

interface Props {
  onClose: () => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  science: '科学档案',
  mythology: '神话传说',
  china: '中国星宿',
  poem: '诗词',
};

export const StarEncyclopedia = ({ onClose }: Props) => {
  const collections = useStarStore((s) => s.collections);
  const toggleCollect = useStarStore((s) => s.toggleCollect);

  return (
    <div
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        width: 400,
        background: 'rgba(6,10,20,0.97)',
        borderLeft: '1px solid rgba(100,140,200,0.12)',
        zIndex: 60,
        backdropFilter: 'blur(20px)',
        display: 'flex',
        flexDirection: 'column',
        animation: 'slideLeft 0.3s ease-out',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '20px 24px',
          borderBottom: '1px solid rgba(100,140,200,0.1)',
        }}
      >
        <div>
          <div style={{ fontSize: 16, fontWeight: 600, color: '#d8e4f4' }}>📚 星图百科</div>
          <div style={{ fontSize: 11, color: '#4a6080', marginTop: 4 }}>
            已收藏 {collections.length} 份星光碎片 · 在星空点击恒星上的 ☆ 即可收藏
          </div>
        </div>
        <button
          onClick={onClose}
          style={{
            width: 28,
            height: 28,
            borderRadius: 8,
            border: 'none',
            background: 'rgba(255,255,255,0.06)',
            color: '#6a7a90',
            cursor: 'pointer',
          }}
        >
          ✕
        </button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
        {collections.length === 0 ? (
          <div
            style={{
              textAlign: 'center',
              color: '#4a6080',
              fontSize: 13,
              lineHeight: 2,
              marginTop: 60,
            }}
          >
            星图百科还是空的
            <br />
            去星空中寻找织女星、天狼星、心宿二……
            <br />
            点亮它们的 ✦ 星光档案，收藏进你的百科
          </div>
        ) : (
          collections.map((k) => (
            <div
              key={k.name}
              style={{
                background: 'rgba(15,24,44,0.6)',
                border: '1px solid rgba(100,140,200,0.15)',
                borderRadius: 12,
                padding: 14,
                marginBottom: 12,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <span style={{ fontSize: 15, fontWeight: 600, color: '#e8dcc0' }}>{k.name}</span>
                  <span style={{ fontSize: 11, color: '#6a7a90', marginLeft: 8 }}>{k.westernName}</span>
                </div>
                <button
                  onClick={() => toggleCollect(k)}
                  style={{
                    border: '1px solid rgba(255,120,120,0.3)',
                    background: 'transparent',
                    color: '#c07a7a',
                    borderRadius: 8,
                    padding: '2px 8px',
                    fontSize: 11,
                    cursor: 'pointer',
                  }}
                >
                  移除
                </button>
              </div>
              <div style={{ fontSize: 11, color: '#5a7090', margin: '4px 0 8px' }}>
                {k.constellation} · {k.constellationEn} · 视星等 {k.magnitude.toFixed(2)} · {k.distanceLy} 光年 · {k.spectralType}
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.7, color: '#a0b8d8' }}>
                <div><b style={{ color: '#8ab8ff' }}>科学档案</b> {k.science}</div>
                {k.mythology && (
                  <div style={{ marginTop: 5 }}><b style={{ color: '#c8a0ff' }}>神话传说</b> {k.mythology}</div>
                )}
                {k.china && (
                  <div style={{ marginTop: 5 }}><b style={{ color: '#ffb080' }}>中国星宿</b> {k.china}</div>
                )}
                {k.poem && (
                  <div style={{ marginTop: 5, color: '#d0c8a0', fontStyle: 'italic' }}>「{k.poem}」</div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
