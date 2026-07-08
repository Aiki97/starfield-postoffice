import { create } from 'zustand';
import type { StarData } from '../utils/parseHYG';

/** 情绪维度参数 */
export interface EmotionVector {
  type: 'longing' | 'regret' | 'anxiety' | 'loneliness' | 'hope' | 'regret' | 'relief';
  temperature: 'warm' | 'neutral' | 'cold';
  weight: number;
  timeFeel: 'past' | 'present' | 'future';
  intensity: number;
}

/** 回声类型 */
export type EchoType = 'same' | 'understand' | 'better' | 'cheer';

/** 回声标签 */
export const ECHO_LABELS: Record<EchoType, string> = {
  same: '我也是',
  understand: '我懂',
  better: '会好的',
  cheer: '加油',
};

/** 用户投递的星星记录 */
export interface StarLetter {
  starId: number;
  content: string;
  emotion: EmotionVector;
  createdAt: number;
  echoes: Record<EchoType, number>;
  /** 是否公开（别人能在星穹中看到） */
  isPublic: boolean;
}

/** 公开星穹中的他人信件（匿名） */
export interface PublicStar {
  starId: number;
  emotion: EmotionVector;
  createdAt: number;
  echoes: Record<EchoType, number>;
  /** 不暴露原文，只暴露情绪标签 */
}

// localStorage key
const STORAGE_KEY = 'starfield-postoffice-letters';

/** 从 localStorage 恢复数据 */
const loadLetters = (): StarLetter[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return [];
};

/** 保存到 localStorage */
const saveLetters = (letters: StarLetter[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(letters));
  } catch { /* ignore */ }
};

// 预置的公开星穹数据（模拟他人投递）
const PRESET_PUBLIC_STARS: PublicStar[] = [
  { starId: 1001, emotion: { type: 'longing', temperature: 'cold', weight: 7, timeFeel: 'past', intensity: 8 }, createdAt: Date.now() - 86400000 * 3, echoes: { same: 12, understand: 8, better: 3, cheer: 5 } },
  { starId: 2045, emotion: { type: 'loneliness', temperature: 'cold', weight: 9, timeFeel: 'present', intensity: 6 }, createdAt: Date.now() - 86400000 * 1, echoes: { same: 23, understand: 15, better: 7, cheer: 11 } },
  { starId: 3102, emotion: { type: 'hope', temperature: 'warm', weight: 3, timeFeel: 'future', intensity: 7 }, createdAt: Date.now() - 86400000 * 5, echoes: { same: 5, understand: 3, better: 18, cheer: 22 } },
  { starId: 4088, emotion: { type: 'regret', temperature: 'neutral', weight: 8, timeFeel: 'past', intensity: 9 }, createdAt: Date.now() - 86400000 * 2, echoes: { same: 19, understand: 14, better: 6, cheer: 4 } },
  { starId: 5067, emotion: { type: 'anxiety', temperature: 'cold', weight: 6, timeFeel: 'present', intensity: 5 }, createdAt: Date.now() - 86400000 * 0.5, echoes: { same: 9, understand: 6, better: 2, cheer: 3 } },
  { starId: 6230, emotion: { type: 'relief', temperature: 'warm', weight: 2, timeFeel: 'present', intensity: 4 }, createdAt: Date.now() - 86400000 * 7, echoes: { same: 7, understand: 11, better: 15, cheer: 9 } },
  { starId: 7415, emotion: { type: 'loneliness', temperature: 'cold', weight: 8, timeFeel: 'past', intensity: 7 }, createdAt: Date.now() - 86400000 * 4, echoes: { same: 31, understand: 22, better: 8, cheer: 12 } },
  { starId: 8590, emotion: { type: 'hope', temperature: 'warm', weight: 4, timeFeel: 'future', intensity: 8 }, createdAt: Date.now() - 86400000 * 0.2, echoes: { same: 3, understand: 2, better: 9, cheer: 14 } },
];

interface StarStore {
  stars: StarData[];
  setStars: (stars: StarData[]) => void;

  selectedStar: StarData | null;
  setSelectedStar: (star: StarData | null) => void;

  letters: StarLetter[];
  addLetter: (letter: StarLetter) => void;
  addEcho: (starId: number, echoType: EchoType) => void;

  currentLetter: string;
  setCurrentLetter: (text: string) => void;

  isLetterOpen: boolean;
  setIsLetterOpen: (open: boolean) => void;

  /** "我的星图"侧栏是否展开 */
  isSidebarOpen: boolean;
  setIsSidebarOpen: (open: boolean) => void;

  analyzing: boolean;
  setAnalyzing: (analyzing: boolean) => void;

  cameraTarget: [number, number, number] | null;
  setCameraTarget: (target: [number, number, number] | null) => void;

  /** 公开星穹数据 */
  publicStars: PublicStar[];
  /** 设置公开星穹（从后端加载） */
  setPublicStars: (stars: PublicStar[]) => void;
  /** 向公开星穹发送回声 */
  sendEcho: (starId: number, echoType: EchoType) => void;

  loading: boolean;
  setLoading: (loading: boolean) => void;
}

export const useStarStore = create<StarStore>((set, get) => ({
  stars: [],
  setStars: (stars) => set({ stars }),

  selectedStar: null,
  setSelectedStar: (star) => set({ selectedStar: star }),

  letters: loadLetters(),
  addLetter: (letter) => {
    const next = [...get().letters, letter];
    saveLetters(next);
    set({ letters: next });
  },
  addEcho: (starId, echoType) => {
    const next = get().letters.map((l) =>
      l.starId === starId
        ? { ...l, echoes: { ...l.echoes, [echoType]: l.echoes[echoType] + 1 } }
        : l,
    );
    saveLetters(next);
    set({ letters: next });
  },

  currentLetter: '',
  setCurrentLetter: (text) => set({ currentLetter: text }),

  isLetterOpen: false,
  setIsLetterOpen: (open) => set({ isLetterOpen: open }),

  isSidebarOpen: false,
  setIsSidebarOpen: (open) => set({ isSidebarOpen: open }),

  analyzing: false,
  setAnalyzing: (analyzing) => set({ analyzing }),

  cameraTarget: null,
  setCameraTarget: (target) => set({ cameraTarget: target }),

  publicStars: PRESET_PUBLIC_STARS,
  setPublicStars: (stars) => set({ publicStars: stars }),
  sendEcho: (starId, echoType) => {
    const next = get().publicStars.map((s) =>
      s.starId === starId
        ? { ...s, echoes: { ...s.echoes, [echoType]: s.echoes[echoType] + 1 } }
        : s,
    );
    set({ publicStars: next });
  },

  loading: false,
  setLoading: (loading) => set({ loading }),
}));
