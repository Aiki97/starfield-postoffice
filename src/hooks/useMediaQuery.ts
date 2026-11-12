import { useEffect, useState } from 'react';

/** 监听媒体查询（用于 PC / 手机行为分流；视觉分流由 CSS 负责） */
export const useMediaQuery = (query: string): boolean => {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false,
  );

  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
};

/** 是否为手机布局（≤ 820px，与 App.module.css 断点保持一致） */
export const useIsMobile = (): boolean => useMediaQuery('(max-width: 820px)');
