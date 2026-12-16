/**
 * 星穹邮局 · 星海导航
 *
 * 把真实星表里的 30 颗知名恒星和 88 个星座变成可搜索、可漫游的探索入口：
 * - 搜索后一键飞过去，并打开对应的星光档案 / 星座档案
 * - 随机漫游优先去没去过的地方
 * - 探索足迹记录在本地，给"逛星空"一个长期目标
 */
import { useMemo, useState } from 'react';
import { STAR_KNOWLEDGE, type StarKnowledge } from '../data/starKnowledge';
import { CONSTELLATIONS, type Constellation3D } from '../data/constellations';
import { useStarStore } from '../store/starStore';
import { findNearestStar, constellationSkyCenter } from '../utils/starGuide';
import { projectToSky } from '../utils/skyProjection';
import { getSkyPosition, azimuthToText } from '../utils/skyPosition';
import { track } from '../utils/telemetry';
import s from '../App.module.css';

interface Props {
  onClose: () => void;
}

type GuideTab = 'stars' | 'constellations';

const STAR_TOTAL = STAR_KNOWLEDGE.length;
const CONS_TOTAL = CONSTELLATIONS.length;
const TOTAL = STAR_TOTAL + CONS_TOTAL;

export const StarGuide = ({ onClose }: Props) => {
  const stars = useStarStore((st) => st.stars);
  const setCameraTarget = useStarStore((st) => st.setCameraTarget);
  const setSelectedStar = useStarStore((st) => st.setSelectedStar);
  const setConstellationFocus = useStarStore((st) => st.setConstellationFocus);
  const setViewMode = useStarStore((st) => st.setViewMode);
  const setSkyEpoch = useStarStore((st) => st.setSkyEpoch);
  const setCameraTargetEmotion = useStarStore((st) => st.setCameraTargetEmotion);
  const setFocusStarId = useStarStore((st) => st.setFocusStarId);
  const setStarFocusMode = useStarStore((st) => st.setStarFocusMode);
  const setIsSidebarOpen = useStarStore((st) => st.setIsSidebarOpen);
  const visitedStars = useStarStore((st) => st.visitedStars);
  const visitedConstellations = useStarStore((st) => st.visitedConstellations);
  const markStarVisited = useStarStore((st) => st.markStarVisited);
  const markConstellationVisited = useStarStore((st) => st.markConstellationVisited);
  const hasCollected = useStarStore((st) => st.hasCollected);

  const [tab, setTab] = useState<GuideTab>('stars');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');

  const q = query.trim().toLowerCase();

  // 此刻在北京上空的方向（只在打开面板时算一次，避免每次输入都重算）
  const starSky = useMemo(
    () =>
      new Map(
        STAR_KNOWLEDGE.map((k) => [k.name, getSkyPosition(k.ra, k.dec)] as const),
      ),
    [],
  );

  const filteredStars = useMemo(() => {
    if (!q) return STAR_KNOWLEDGE;
    return STAR_KNOWLEDGE.filter((k) =>
      `${k.name} ${k.westernName} ${k.constellation} ${k.constellationEn}`
        .toLowerCase()
        .includes(q),
    );
  }, [q]);

  const filteredConstellations = useMemo(() => {
    if (!q) return CONSTELLATIONS;
    return CONSTELLATIONS.filter((c) =>
      `${c.nameZh} ${c.nameEn} ${c.id} ${c.mythology}`.toLowerCase().includes(q),
    );
  }, [q]);

  const visitedTotal = visitedStars.length + visitedConstellations.length;

  const flyToStar = (k: StarKnowledge) => {
    const hit = findNearestStar(stars, k.ra, k.dec, 0.8);
    if (!hit) {
      setNotice(`「${k.name}」还在赶来的路上，等星表加载完再试一次`);
      return;
    }

    setIsSidebarOpen(false);
    setSelectedStar(hit.star);
    setConstellationFocus(null);
    setCameraTargetEmotion(null);
    // 退出摄像头手势聚焦，否则它会继续锁定相机、和这次导航抢控制权
    setStarFocusMode(false);
    setFocusStarId(null);
    // 星海导航针对真实天球：从银河/时刻天球回来，再飞向真实恒星
    setViewMode('sky');
    setSkyEpoch(null);
    setCameraTarget(projectToSky(hit.star.ra * 15, hit.star.dec));
    markStarVisited(k.name);
    track('guide_star_opened', {
      starName: k.name,
    });
    onClose();
  };

  const flyToConstellation = (cons: Constellation3D) => {
    setIsSidebarOpen(false);
    setSelectedStar(null);
    // 星座连线只在真实天球里与恒星同层对齐
    setViewMode('sky');
    setSkyEpoch(null);
    setConstellationFocus(cons.id);
    setCameraTargetEmotion(null);
    setStarFocusMode(false);
    setFocusStarId(null);
    setCameraTarget(constellationSkyCenter(cons));
    markConstellationVisited(cons.id);
    track('guide_constellation_opened', { constellationId: cons.id });
    onClose();
  };

  const roam = () => {
    const unseenStars = STAR_KNOWLEDGE.filter((k) => !visitedStars.includes(k.name));
    const unseenCons = CONSTELLATIONS.filter((c) => !visitedConstellations.includes(c.id));

    if (unseenStars.length === 0 && unseenCons.length === 0) {
      setNotice('这片星海已经走遍了。再去看看收藏夹里的星光吧');
      return;
    }

    // 恒星 65% / 星座 35%，让漫游既有故事也有形状
    if (unseenStars.length > 0 && (unseenCons.length === 0 || Math.random() < 0.65)) {
      flyToStar(unseenStars[Math.floor(Math.random() * unseenStars.length)]);
    } else {
      flyToConstellation(unseenCons[Math.floor(Math.random() * unseenCons.length)]);
    }
  };

  return (
    <div className={s.guidePanel}>
      <div className={s.guideHead}>
        <div>
          <div className={s.guideEyebrow}>✦ 04 / 真实天球</div>
          <div className={s.guideTitle}>星海导航</div>
          <div className={s.guideSub}>
            {STAR_TOTAL} 颗真实恒星 · {CONS_TOTAL} 个星座 · 放大后暗星会逐颗浮现
          </div>
        </div>
        <button className={s.guideClose} onClick={onClose} title="收起">✕</button>
      </div>

      <div className={s.guideProgress}>
        <div className={s.guideProgressText}>
          <span>探索足迹</span>
          <b>{visitedTotal} / {TOTAL}</b>
        </div>
        <div className={s.guideBar}>
          <i style={{ width: `${TOTAL > 0 ? (visitedTotal / TOTAL) * 100 : 0}%` }} />
        </div>
      </div>

      <div className={s.guideActions}>
        <button className={s.guideRoam} onClick={roam}>✦ 随机漫游</button>
        <span className={s.guideHint}>优先去没去过的地方</span>
      </div>

      <div className={s.guideSearch}>
        <span className={s.guideSearchIcon}>⌕</span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜星名、星座、西文名…"
          aria-label="搜索恒星或星座"
        />
        {query && (
          <button className={s.guideClear} onClick={() => setQuery('')} title="清空">✕</button>
        )}
      </div>

      <div className={s.guideTabs}>
        <button
          className={`${s.guideTab} ${tab === 'stars' ? s.on : ''}`}
          onClick={() => setTab('stars')}
        >
          恒星 <span>{STAR_TOTAL}</span>
        </button>
        <button
          className={`${s.guideTab} ${tab === 'constellations' ? s.on : ''}`}
          onClick={() => setTab('constellations')}
        >
          星座 <span>{CONS_TOTAL}</span>
        </button>
      </div>

      <div className={s.guideList}>
        {tab === 'stars' &&
          filteredStars.map((k) => {
            const visited = visitedStars.includes(k.name);
            const sky = starSky.get(k.name);
            return (
              <button
                key={k.name}
                className={`${s.guideItem} ${visited ? s.visited : ''}`}
                onClick={() => flyToStar(k)}
              >
                <span className={s.guideIcon}>{visited ? '✓' : '✦'}</span>
                <span className={s.guideMain}>
                  <span className={s.guideName}>
                    {k.name}
                    {hasCollected(k.name) && <i className={s.guideCollected}>已收藏</i>}
                  </span>
                  <span className={s.guideMeta}>
                    {k.westernName} · {k.constellation} · {k.magnitude.toFixed(2)} 等
                  </span>
                </span>
                <span className={s.guideSky}>
                  {sky && sky.altitude > 0
                    ? `${azimuthToText(sky.azimuth)} ${Math.round(sky.altitude)}°`
                    : '地平线下'}
                </span>
              </button>
            );
          })}

        {tab === 'constellations' &&
          filteredConstellations.map((c) => {
            const visited = visitedConstellations.includes(c.id);
            return (
              <button
                key={c.id}
                className={`${s.guideItem} ${visited ? s.visited : ''}`}
                onClick={() => flyToConstellation(c)}
              >
                <span className={s.guideIcon}>{visited ? '✓' : '✧'}</span>
                <span className={s.guideMain}>
                  <span className={s.guideName}>{c.nameZh}</span>
                  <span className={s.guideMeta}>
                    {c.nameEn} · {c.id} · 面积第 {c.rank}
                  </span>
                </span>
                <span className={s.guideSky}>连线</span>
              </button>
            );
          })}

        {((tab === 'stars' && filteredStars.length === 0) ||
          (tab === 'constellations' && filteredConstellations.length === 0)) && (
          <div className={s.guideEmpty}>
            没有找到“{query}”
            <br />
            试试“天狼”“猎户”“天琴”
          </div>
        )}
      </div>

      {notice && <div className={s.guideNotice}>{notice}</div>}

      <div className={s.guideFoot}>
        放大星空，会看见更暗的星 · 数据来自 HYG 星表与 88 星座
      </div>
    </div>
  );
};
