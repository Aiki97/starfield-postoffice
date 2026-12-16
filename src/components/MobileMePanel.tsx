/**
 * 星穹邮局 · 手机端「我的」页
 * 复用桌面端更多菜单的功能项，并展示星域统计
 */
import { useStarStore } from '../store/starStore';
import s from '../App.module.css';

export interface MeMenuItem {
  icon: string;
  label: string;
  value?: string;
  active?: boolean;
  onClick: () => void;
}

interface MobileMePanelProps {
  items: MeMenuItem[];
  onClose: () => void;
}

export const MobileMePanel = ({ items, onClose }: MobileMePanelProps) => {
  const letters = useStarStore((st) => st.letters);
  const domainName = useStarStore((st) => st.domainName);
  const echoTotal = letters.reduce(
    (sum, l) => sum + Object.values(l.echoes).reduce((a, b) => a + b, 0),
    0,
  );

  return (
    <div className={s.mePanel}>
      <span className={s.meEyebrow}>✦ 星域概览</span>
      <div className={s.meTitle}>{domainName}</div>
      <div className={s.meSub}>我的情绪宇宙 · 数据仅存本地与云端加密</div>

      <div className={s.meStats}>
        <div className={s.meStat}>
          <div className={s.num}>{letters.length}</div>
          <div className={s.lab}>我的星辰</div>
        </div>
        <div className={s.meStat}>
          <div className={s.num}>{echoTotal}</div>
          <div className={s.lab}>收到回声</div>
        </div>
        <div className={s.meStat}>
          <div className={s.num}>83,293</div>
          <div className={s.lab}>真实恒星</div>
        </div>
      </div>

      <div className={s.meList}>
        {items.map((item) => (
          <button
            key={item.label}
            className={`${s.meItem} ${item.active ? s.on : ''}`}
            onClick={() => {
              item.onClick();
              onClose();
            }}
          >
            <span className={s.mi}>{item.icon}</span>
            <span className={s.mt}>{item.label}</span>
            {item.value && <span className={s.mv}>{item.value}</span>}
          </button>
        ))}
      </div>
    </div>
  );
};
