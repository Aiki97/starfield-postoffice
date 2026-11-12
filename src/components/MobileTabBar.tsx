/**
 * 星穹邮局 · 手机端底部标签栏
 * 星空 | ✉(中央写信键) | 星图 | 我的
 */
import s from '../App.module.css';

export type MobileTab = 'sky' | 'starmap' | 'me';

interface MobileTabBarProps {
  active: MobileTab;
  onChange: (tab: MobileTab) => void;
  onWrite: () => void;
}

export const MobileTabBar = ({ active, onChange, onWrite }: MobileTabBarProps) => {
  return (
    <nav className={s.tabbar}>
      <div className={s.ends}>
        <button className={`${s.tab} ${active === 'sky' ? s.on : ''}`} onClick={() => onChange('sky')}>
          <span className={s.ti}>✦</span>
          星空
        </button>
      </div>
      <button className={s.tabFab} onClick={onWrite} title="写一封信" aria-label="写一封信">
        ✉
      </button>
      <div className={s.ends}>
        <button className={`${s.tab} ${active === 'starmap' ? s.on : ''}`} onClick={() => onChange('starmap')}>
          <span className={s.ti}>☰</span>
          星图
        </button>
        <button className={`${s.tab} ${active === 'me' ? s.on : ''}`} onClick={() => onChange('me')}>
          <span className={s.ti}>☾</span>
          我的
        </button>
      </div>
    </nav>
  );
};
