/**
 * 时刻天球状态条
 *
 * 进入「写信那晚的星空」后，底部留一条可退出的提示：
 * 你看到的是哪一刻、哪个地点，以及一键回到此刻。
 */
import { useStarStore } from '../store/starStore';
import { formatSkyEpochTime } from '../utils/skyOrientation';
import s from '../App.module.css';

export const SkyEpochBanner = () => {
  const epoch = useStarStore((st) => st.skyEpoch);
  const setSkyEpoch = useStarStore((st) => st.setSkyEpoch);
  const setCameraTarget = useStarStore((st) => st.setCameraTarget);

  if (!epoch) return null;

  return (
    <div className={s.epochBanner}>
      <span className={s.epochText}>
        ◷ 正在看 <b>{formatSkyEpochTime(epoch.time)}</b> 的星空 · 北京
      </span>
      <button
        className={s.epochBack}
        onClick={() => {
          setSkyEpoch(null);
          setCameraTarget(null);
        }}
      >
        回到此刻
      </button>
    </div>
  );
};
