/**
 * 镜头锁定环
 *
 * 飞向恒星/星座时，屏幕中央出现一圈很细的准星；抵达后淡出。
 * 不是装饰：它让“镜头真的对准了那颗星”这件事被看见。
 */
import { useEffect, useState } from 'react';
import { useStarStore } from '../store/starStore';
import s from '../App.module.css';

export const CameraLockReticle = () => {
  const cameraTarget = useStarStore((st) => st.cameraTarget);
  const [visible, setVisible] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    let timer: number | undefined;
    if (cameraTarget) {
      setVisible(true);
      setLeaving(false);
    } else if (visible) {
      setLeaving(true);
      timer = window.setTimeout(() => {
        setVisible(false);
        setLeaving(false);
      }, 480);
    }
    return () => {
      if (timer) window.clearTimeout(timer);
    };
  }, [cameraTarget, visible]);

  if (!visible) return null;

  return (
    <div className={`${s.lockReticle} ${leaving ? s.lockLeaving : ''}`} aria-hidden>
      <i className={s.lockRing} />
      <i className={s.lockTickTop} />
      <i className={s.lockTickRight} />
      <i className={s.lockTickBottom} />
      <i className={s.lockTickLeft} />
      <i className={s.lockDot} />
    </div>
  );
};
