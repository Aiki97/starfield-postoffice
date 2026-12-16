import { useEffect, useState } from 'react';
import { SITES, loadDiscovered } from '../utils/discovery';

/**
 * 未发现站点的罗盘。
 *
 * 入口放在 2D HUD 而不是 3D 天空里：三维里的雾会随视野进出、会在相机背后被隐藏，
 * 四次实测都因此看不见。罗盘与视角无关，一定可见，且只给「外面还有几处东西」，
 * 不给名字、不给方位以外的信息。
 *
 * @returns 固定于右下角的一列雾点（全部发现后自隐）
 */
export const DiscoveryCompass = () => {
  const [found, setFound] = useState<Set<string>>(() => loadDiscovered());

  useEffect(() => {
    const timer = window.setInterval(() => setFound(loadDiscovered()), 800);
    return () => window.clearInterval(timer);
  }, []);

  const remaining = SITES.filter((s) => !found.has(s.id));
  if (remaining.length === 0) return null;

  return (
    <div className="fog-compass" aria-label="星图上还有未探明的地方">
      {remaining.map((site) => (
        <button
          key={site.id}
          type="button"
          data-testid="fog-dot"
          className="fog-dot"
          aria-label="一处未探明的雾"
          onClick={() => {
            window.dispatchEvent(new CustomEvent('th:fly-to', { detail: site.id }));
          }}
        />
      ))}
    </div>
  );
};
