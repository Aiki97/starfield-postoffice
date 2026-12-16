/**
 * 星穹邮局 · 星图百科（已收藏星光碎片）
 *
 * 自由探索的"收藏"维度：在星空点击知名恒星 → 收藏星光档案，
 * 在这里浏览全部收藏（科学/神话/中国星宿/诗词），并可取消收藏。
 */
import { useStarStore } from '../store/starStore';
import s from '../App.module.css';

interface Props {
  onClose: () => void;
}

export const StarEncyclopedia = ({ onClose }: Props) => {
  const collections = useStarStore((s) => s.collections);
  const toggleCollect = useStarStore((s) => s.toggleCollect);

  return (
    <div className={s.encPanel}>
      <div className={s.panelHead}>
        <div className={s.panelHeadMain}>
          <span className={s.panelEyebrow}>✦ 05 / 星光碎片</span>
          <span className={s.panelTitle}>星图百科</span>
        </div>
        <span className={s.panelCount}>{collections.length}</span>
        <button className={s.panelClose} onClick={onClose} title="收起">✕</button>
      </div>

      <div className={s.encIntro}>
        在星空点击恒星上的 ☆ 收藏，碎片会留在这里
      </div>

      <div className={s.encList}>
        {collections.length === 0 ? (
          <div className={s.encEmpty}>
            星图百科还是空的
            <br />
            去星空中寻找织女星、天狼星、心宿二……
            <br />
            点亮它们的星光档案，收藏进你的百科
          </div>
        ) : (
          collections.map((k) => (
            <div key={k.name} className={s.encCard}>
              <div className={s.encCardHead}>
                <div>
                  <span className={s.encName}>{k.name}</span>
                  <span className={s.encEn}>{k.westernName}</span>
                </div>
                <button className={s.encRemove} onClick={() => toggleCollect(k)}>
                  移除
                </button>
              </div>
              <div className={s.encMeta}>
                {k.constellation} · {k.constellationEn} · 视星等 {k.magnitude.toFixed(2)} ·{' '}
                {k.distanceLy} 光年 · {k.spectralType}
              </div>
              <div className={s.encBody}>
                <div><b className={s.encSci}>科学档案</b> {k.science}</div>
                {k.mythology && (
                  <div className={s.row}><b className={s.encMyth}>神话传说</b> {k.mythology}</div>
                )}
                {k.china && (
                  <div className={s.row}><b className={s.encCn}>中国星宿</b> {k.china}</div>
                )}
                {k.poem && (
                  <div className={`${s.row} ${s.encPoem}`}>「{k.poem}」</div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
