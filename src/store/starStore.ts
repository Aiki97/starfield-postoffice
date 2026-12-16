import { create } from 'zustand';
import type { StarData } from '../utils/parseHYG';
import type { StarKnowledge } from '../data/starKnowledge';
import type { SkyEpoch } from '../utils/skyOrientation';
import { normalizeDelivery, type DeliveryState } from '../utils/deliveryState';

/** 情绪维度参数 */
export interface EmotionVector {
  type: 'longing' | 'regret' | 'anxiety' | 'loneliness' | 'hope' | 'relief';
  temperature: 'warm' | 'neutral' | 'cold';
  weight: number;
  timeFeel: 'past' | 'present' | 'future';
  intensity: number;
  /** 论文2: 连续情绪维度 VAD (Valence-Arousal-Dominance) */
  valence: number;   // 效价：1(极负) ~ 10(极正)
  arousal: number;   // 唤醒度：1(极平静) ~ 10(极兴奋)
  dominance: number; // 支配感：1(完全失控) ~ 10(完全掌控)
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

/** 实时流星事件（有人新认领了一颗星 → 划过的流星） */
export interface LiveShootingStar {
  id: number;
  starId: number;
  emotion: string;
  ts: number;
}

/** 流星事件自增 id */
let shootingSeq = 0;

/** 用户投递的星星记录 */
export interface StarLetter {
  starId: number;
  content: string;
  emotion: EmotionVector;
  createdAt: number;
  echoes: Record<EchoType, number>;
  /** 是否公开（别人能在星穹中看到） */
  isPublic: boolean;
  /** 后端 emotions 表 id（回声上送时作为 emotionId，修复：原来误传 starId） */
  emotionId?: number;
  /** 时间胶囊：指定开启时间（ms），未到时间内容封印（寄给未来的自己） */
  capsuleOpenAt?: number;
  /** 投递状态：sent=服务端已收下；local=仅在本机（断网降级，尚未送达） */
  delivery: DeliveryState;
}

/** 公开星穹中的他人信件（匿名） */
export interface PublicStar {
  /** 后端 emotions 表 id（回声上送时作为 emotionId） */
  id: number | string;
  starId: number;
  emotion: EmotionVector;
  createdAt: number;
  echoes: Record<EchoType, number>;
  /** 匿名信件内容（后端已按 is_public 过滤） */
  content: string;
}

// localStorage key
const STORAGE_KEY = 'starfield-postoffice-letters';
/** 已发送回声记录（starId 或 emotionId : echoType），用于本地去重与回滚 */
const ECHO_KEY = 'starfield-postoffice-sent-echoes';
/** 已收藏星光碎片 */
const COLLECT_KEY = 'starfield-postoffice-collections';
/** 星星命名（starId → 名字） */
const STAR_NAME_KEY = 'starfield-postoffice-star-names';
/** 我的星域名 */
const DOMAIN_KEY = 'starfield-postoffice-domain';
/** 儿童科普模式 */
const KID_KEY = 'starfield-postoffice-kid-mode';
/** 大字体模式（老年友好） */
const FONT_KEY = 'starfield-postoffice-font-large';
/** 星座连线开关（默认关闭：88 星座连线常驻会干扰沉浸感，按需打开） */
const CONSTELLATION_KEY = 'starfield-postoffice-show-constellations';
/** 已举报折叠的公开信（本地立即消失，刷新后也不复活；服务端阈值折叠对所有人生效） */
const HIDDEN_PUBLIC_KEY = 'starfield-postoffice-hidden-public';
/** 星海探索足迹：去过的知名恒星 / 星座 */
const VISITED_KEY = 'starfield-postoffice-visited';
/** 视角模式：真实天球（默认）/ 程序银河 */
const VIEW_MODE_KEY = 'starfield-postoffice-view-mode';
/** 夜空模式（红色弱光，保护暗适应） */
const NIGHT_KEY = 'starfield-postoffice-night-mode';

/** 视角模式 */
export type ViewMode = 'sky' | 'galaxy';

/** 读视角模式（默认真实天球） */
const loadViewMode = (): ViewMode => {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'galaxy' ? 'galaxy' : 'sky';
  } catch {
    return 'sky';
  }
};

/** 读夜空模式（默认关闭） */
const loadNightMode = (): boolean => {
  try {
    return localStorage.getItem(NIGHT_KEY) === '1';
  } catch {
    return false;
  }
};

/** 读回声发送记录 */
const loadSentEchoes = (): Set<string> => {
  try {
    const raw = localStorage.getItem(ECHO_KEY);
    if (raw) return new Set(JSON.parse(raw));
  } catch { /* ignore */ }
  return new Set();
};

/** 写回声发送记录 */
const saveSentEchoes = (set: Set<string>) => {
  try {
    localStorage.setItem(ECHO_KEY, JSON.stringify([...set]));
  } catch { /* ignore */ }
};

/** 读收藏碎片 */
const loadCollections = (): StarKnowledge[] => {
  try {
    const raw = localStorage.getItem(COLLECT_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return [];
};

/** 读探索足迹 */
const loadVisited = (): { stars: string[]; constellations: string[] } => {
  try {
    const raw = localStorage.getItem(VISITED_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        stars: Array.isArray(parsed.stars) ? parsed.stars : [],
        constellations: Array.isArray(parsed.constellations) ? parsed.constellations : [],
      };
    }
  } catch { /* ignore */ }
  return { stars: [], constellations: [] };
};

/** 写探索足迹 */
const saveVisited = (visited: { stars: string[]; constellations: string[] }) => {
  try {
    localStorage.setItem(VISITED_KEY, JSON.stringify(visited));
  } catch { /* ignore */ }
};

/** 读星星命名 */
const loadStarNames = (): Record<number, string> => {
  try {
    const raw = localStorage.getItem(STAR_NAME_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return {};
};

/** 读星域名 */
const loadDomainName = (): string => {
  try {
    return localStorage.getItem(DOMAIN_KEY) || '我的星域';
  } catch { /* ignore */ }
  return '我的星域';
};

/** 读儿童模式 */
const loadKidMode = (): boolean => {
  try {
    return localStorage.getItem(KID_KEY) === '1';
  } catch { /* ignore */ }
  return false;
};

/** 读大字体模式 */
const loadLargeFont = (): boolean => {
  try {
    return localStorage.getItem(FONT_KEY) === '1';
  } catch { /* ignore */ }
  return false;
};

/** 读已折叠的公开信 id */
const loadHiddenPublic = (): string[] => {
  try {
    const raw = localStorage.getItem(HIDDEN_PUBLIC_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return [];
};

/** 读星座连线开关（默认关闭） */
const loadShowConstellations = (): boolean => {
  try {
    return localStorage.getItem(CONSTELLATION_KEY) === '1';
  } catch { /* ignore */ }
  return false;
};

/** 从 localStorage 恢复数据 */
const loadLetters = (): StarLetter[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        // 旧数据没有 delivery 字段：按 sent 读（无从分辨当时是否断网降级）
        return (parsed as StarLetter[]).map((l) => ({ ...l, delivery: normalizeDelivery(l.delivery) }));
      }
    }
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
  { id: 'p1', starId: 1001, content: '凌晨三点，我又想起你了。', emotion: { type: 'longing', temperature: 'cold', weight: 7, timeFeel: 'past', intensity: 8, valence: 3, arousal: 4, dominance: 2 }, createdAt: Date.now() - 86400000 * 3, echoes: { same: 12, understand: 8, better: 3, cheer: 5 } },
  { id: 'p2', starId: 2045, content: '一个人吃饭，一个人走路，一个人看日落。', emotion: { type: 'loneliness', temperature: 'cold', weight: 9, timeFeel: 'present', intensity: 6, valence: 2, arousal: 2, dominance: 2 }, createdAt: Date.now() - 86400000 * 1, echoes: { same: 23, understand: 15, better: 7, cheer: 11 } },
  { id: 'p3', starId: 3102, content: '撑过了今天，明天依然会来。', emotion: { type: 'hope', temperature: 'warm', weight: 3, timeFeel: 'future', intensity: 7, valence: 8, arousal: 7, dominance: 7 }, createdAt: Date.now() - 86400000 * 5, echoes: { same: 5, understand: 3, better: 18, cheer: 22 } },
  { id: 'p4', starId: 4088, content: '如果能重来一次，我会把那些话说出口。', emotion: { type: 'regret', temperature: 'neutral', weight: 8, timeFeel: 'past', intensity: 9, valence: 2, arousal: 5, dominance: 2 }, createdAt: Date.now() - 86400000 * 2, echoes: { same: 19, understand: 14, better: 6, cheer: 4 } },
  { id: 'p5', starId: 5067, content: '明天就要交论文了，我好慌。', emotion: { type: 'anxiety', temperature: 'cold', weight: 6, timeFeel: 'present', intensity: 5, valence: 2, arousal: 8, dominance: 2 }, createdAt: Date.now() - 86400000 * 0.5, echoes: { same: 9, understand: 6, better: 2, cheer: 3 } },
  { id: 'p6', starId: 6230, content: '终于放下了，感觉整个人都轻了。', emotion: { type: 'relief', temperature: 'warm', weight: 2, timeFeel: 'present', intensity: 4, valence: 7, arousal: 3, dominance: 6 }, createdAt: Date.now() - 86400000 * 7, echoes: { same: 7, understand: 11, better: 15, cheer: 9 } },
  { id: 'p7', starId: 7415, content: '如果那时候没有搬家，我们是不是还会一起看星星。', emotion: { type: 'loneliness', temperature: 'cold', weight: 8, timeFeel: 'past', intensity: 7, valence: 2, arousal: 3, dominance: 2 }, createdAt: Date.now() - 86400000 * 4, echoes: { same: 31, understand: 22, better: 8, cheer: 12 } },
  { id: 'p8', starId: 8590, content: '新的城市，新的开始，一切都会好起来的。', emotion: { type: 'hope', temperature: 'warm', weight: 4, timeFeel: 'future', intensity: 8, valence: 8, arousal: 7, dominance: 7 }, createdAt: Date.now() - 86400000 * 0.2, echoes: { same: 3, understand: 2, better: 9, cheer: 14 } },
];

interface StarStore {
  stars: StarData[];
  setStars: (stars: StarData[]) => void;

  selectedStar: StarData | null;
  setSelectedStar: (star: StarData | null) => void;

  letters: StarLetter[];
  addLetter: (letter: StarLetter) => void;
  /** 合并服务端"我的星图"（按 starId 去重，服务端优先），修复双写不同步 */
  mergeLetters: (letters: StarLetter[]) => void;
  addEcho: (starId: number, echoType: EchoType) => void;
  /** 回声回滚（发送失败时扣除本地乐观计数） */
  removeEcho: (starId: number, echoType: EchoType) => void;
  /** 已发送回声集合（本地去重） */
  sentEchoes: Set<string>;
  hasEchoSent: (key: string) => boolean;
  markEchoSent: (key: string) => void;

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
  /** 航点飞行目标（世界坐标），非空时相机连续位移到该点 */
  flightTarget: [number, number, number] | null;
  setFlightTarget: (target: [number, number, number] | null) => void;

  /** 公开星穹数据 */
  publicStars: PublicStar[];
  /** 设置公开星穹（从后端加载；本地已折叠的不会再出现） */
  setPublicStars: (stars: PublicStar[]) => void;
  /** 本地已折叠的公开信 id（举报后立即隐藏） */
  hiddenPublicIds: string[];
  /** 举报成功后折叠这封信：本地立即移除并记住，服务端也会按举报阈值自动折叠 */
  hidePublicStar: (id: number | string) => void;
  /** 向公开星穹发送回声（emotionId 为后端 emotions.id） */
  sendEcho: (emotionId: number | string, echoType: EchoType) => void;
  /** 公开星回声回滚 */
  removePublicEcho: (emotionId: number | string, echoType: EchoType) => void;

  /** 已收藏星光碎片（个人星图百科） */
  collections: StarKnowledge[];
  toggleCollect: (knowledge: StarKnowledge) => void;
  hasCollected: (name: string) => boolean;

  /** 探索足迹：去过的知名恒星名 / 星座 id */
  visitedStars: string[];
  visitedConstellations: string[];
  markStarVisited: (name: string) => void;
  markConstellationVisited: (id: string) => void;

  /** 星星命名（认领感） */
  starNames: Record<number, string>;
  setName: (starId: number, name: string) => void;

  /** 我的星域名 */
  domainName: string;
  setDomainName: (name: string) => void;

  /** 儿童科普模式（分龄内容分级） */
  kidMode: boolean;
  setKidMode: (on: boolean) => void;

  /** 当前聚焦星座（连线高亮 + 信息面板） */
  constellationFocus: string | null;
  setConstellationFocus: (id: string | null) => void;

  /** 大字体模式（老年友好：全局 UI 放大） */
  largeFont: boolean;
  setLargeFont: (on: boolean) => void;

  /** 视角模式：真实天球（默认）/ 程序银河 */
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;

  /** 夜空模式：整体红光/降亮，适合深夜看完星空直接睡 */
  nightMode: boolean;
  setNightMode: (on: boolean) => void;

  /** 时刻天球：non-null 时把星空摆到该时刻/地点的地平坐标 */
  skyEpoch: SkyEpoch | null;
  setSkyEpoch: (epoch: SkyEpoch | null) => void;

  /** 星座连线开关（默认关闭，避免 88 星座常驻干扰沉浸感） */
  showConstellations: boolean;
  setShowConstellations: (on: boolean) => void;

  loading: boolean;
  setLoading: (loading: boolean) => void;

  /** 手势缩放 */
  isCameraOpen: boolean;
  setIsCameraOpen: (open: boolean) => void;
  handZoomLevel: number; // 0=最远, 1=最近
  setHandZoomLevel: (level: number) => void;
  handDetected: boolean;
  setHandDetected: (detected: boolean) => void;

  /** 手势类型 */
  handGesture: string; // 'none' | 'pinch' | 'openPalm' | 'fist' | 'swipeLeft' | 'swipeRight' | 'swipeUp' | 'swipeDown'
  setHandGesture: (gesture: string) => void;
  /** 滑动旋转增量 */
  handRotation: number;
  addHandRotation: (delta: number) => void;
  /** 滑动倾斜增量 */
  handTilt: number;
  addHandTilt: (delta: number) => void;

  /** 交互模式激活状态 */
  interactionActive: boolean;
  setInteractionActive: (active: boolean) => void;

  /** 激活刚完成（宽限期，避免激活时的张开手掌立即触发重置） */
  activationJustCompleted: boolean;
  setActivationJustCompleted: (v: boolean) => void;

  /** 手部位置（归一化 0-1，用于直接映射相机旋转） */
  handPositionX: number;
  handPositionY: number;
  setHandPosition: (x: number, y: number) => void;

  /** 星星聚焦模式：写完信后相机锁定在星星上，捏合手势抓取星星 */
  starFocusMode: boolean;
  setStarFocusMode: (v: boolean) => void;
  focusStarId: number | null;
  setFocusStarId: (id: number | null) => void;

  /** 相机飞行目标附带情绪（用于情绪定位偏移） */
  cameraTargetEmotion: string | null;
  setCameraTargetEmotion: (e: string | null) => void;

  /** 实时流星队列（最多保留 8 条，渲染完自动清理） */
  shootingStars: LiveShootingStar[];
  addShootingStar: (s: Omit<LiveShootingStar, 'id'>) => void;
  removeShootingStar: (id: number) => void;
}

const initialVisited = loadVisited();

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
  mergeLetters: (remote) => {
    const local = get().letters;
    const remoteByStar = new Map(remote.map((l) => [l.starId, l]));
    // 服务端优先：同 starId 用服务端数据（含 emotionId/回声计数），本地独有的保留
    const merged = [...local.map((l) => remoteByStar.get(l.starId) || l), ...remote.filter((r) => !local.some((l) => l.starId === r.starId))];
    // 数量相同时内容也可能变（如本机未送达的信被服务端确认 -> sent），所以不能只看长度
    saveLetters(merged);
    set({ letters: merged });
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
  removeEcho: (starId, echoType) => {
    const next = get().letters.map((l) =>
      l.starId === starId
        ? { ...l, echoes: { ...l.echoes, [echoType]: Math.max(0, l.echoes[echoType] - 1) } }
        : l,
    );
    saveLetters(next);
    set({ letters: next });
  },
  sentEchoes: loadSentEchoes(),
  hasEchoSent: (key) => get().sentEchoes.has(key),
  markEchoSent: (key) => {
    const next = new Set(get().sentEchoes);
    next.add(key);
    saveSentEchoes(next);
    set({ sentEchoes: next });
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
  flightTarget: null,
  setFlightTarget: (target) => set({ flightTarget: target }),

  // 生产构建不预置假信；开发模式保留少量样例，便于无后端时调试星穹
  publicStars: (import.meta.env.DEV ? PRESET_PUBLIC_STARS : []).filter(
    (s) => !loadHiddenPublic().includes(String(s.id)),
  ),
  hiddenPublicIds: loadHiddenPublic(),
  setPublicStars: (stars) => {
    const hidden = get().hiddenPublicIds;
    set({
      publicStars: hidden.length
        ? stars.filter((s) => !hidden.includes(String(s.id)))
        : stars,
    });
  },
  hidePublicStar: (id) => {
    const key = String(id);
    const ids = Array.from(new Set([...get().hiddenPublicIds, key]));
    try { localStorage.setItem(HIDDEN_PUBLIC_KEY, JSON.stringify(ids)); } catch { /* ignore */ }
    set({
      hiddenPublicIds: ids,
      publicStars: get().publicStars.filter((s) => String(s.id) !== key),
    });
  },
  sendEcho: (emotionId, echoType) => {
    const next = get().publicStars.map((s) =>
      String(s.id) === String(emotionId)
        ? { ...s, echoes: { ...s.echoes, [echoType]: s.echoes[echoType] + 1 } }
        : s,
    );
    set({ publicStars: next });
  },
  /** 公开星回声回滚 */
  removePublicEcho: (emotionId, echoType) => {
    const next = get().publicStars.map((s) =>
      String(s.id) === String(emotionId)
        ? { ...s, echoes: { ...s.echoes, [echoType]: Math.max(0, s.echoes[echoType] - 1) } }
        : s,
    );
    set({ publicStars: next });
  },

  collections: loadCollections(),
  toggleCollect: (knowledge) => {
    const next = get().collections.some((k) => k.name === knowledge.name)
      ? get().collections.filter((k) => k.name !== knowledge.name)
      : [...get().collections, knowledge];
    try { localStorage.setItem(COLLECT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    set({ collections: next });
  },
  hasCollected: (name) => get().collections.some((k) => k.name === name),

  visitedStars: initialVisited.stars,
  visitedConstellations: initialVisited.constellations,
  markStarVisited: (name) => {
    if (!name || get().visitedStars.includes(name)) return;
    const visited = {
      stars: [...get().visitedStars, name],
      constellations: get().visitedConstellations,
    };
    saveVisited(visited);
    set({ visitedStars: visited.stars });
  },
  markConstellationVisited: (id) => {
    if (!id || get().visitedConstellations.includes(id)) return;
    const visited = {
      stars: get().visitedStars,
      constellations: [...get().visitedConstellations, id],
    };
    saveVisited(visited);
    set({ visitedConstellations: visited.constellations });
  },

  starNames: loadStarNames(),
  setName: (starId, name) => {
    const next = { ...get().starNames, [starId]: name };
    try { localStorage.setItem(STAR_NAME_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    set({ starNames: next });
  },

  domainName: loadDomainName(),
  setDomainName: (name) => {
    try { localStorage.setItem(DOMAIN_KEY, name); } catch { /* ignore */ }
    set({ domainName: name });
  },

  kidMode: loadKidMode(),
  setKidMode: (on) => {
    try { localStorage.setItem(KID_KEY, on ? '1' : ''); } catch { /* ignore */ }
    set({ kidMode: on });
  },

  constellationFocus: null,
  setConstellationFocus: (id) => set({ constellationFocus: id }),

  largeFont: loadLargeFont(),
  setLargeFont: (on) => {
    try { localStorage.setItem(FONT_KEY, on ? '1' : ''); } catch { /* ignore */ }
    set({ largeFont: on });
  },

  showConstellations: loadShowConstellations(),
  setShowConstellations: (on) => {
    try { localStorage.setItem(CONSTELLATION_KEY, on ? '1' : ''); } catch { /* ignore */ }
    set({ showConstellations: on });
  },

  viewMode: loadViewMode(),
  setViewMode: (mode) => {
    try { localStorage.setItem(VIEW_MODE_KEY, mode); } catch { /* ignore */ }
    set({ viewMode: mode });
  },

  nightMode: loadNightMode(),
  setNightMode: (on) => {
    try { localStorage.setItem(NIGHT_KEY, on ? '1' : ''); } catch { /* ignore */ }
    set({ nightMode: on });
  },

  skyEpoch: null,
  setSkyEpoch: (epoch) => set({ skyEpoch: epoch }),

  loading: false,
  setLoading: (loading) => set({ loading }),

  isCameraOpen: false,
  setIsCameraOpen: (open) => set({ isCameraOpen: open }),
  handZoomLevel: 0.5,
  setHandZoomLevel: (level) => set({ handZoomLevel: level }),
  handDetected: false,
  setHandDetected: (detected) => set({ handDetected: detected }),

  handGesture: 'none',
  setHandGesture: (gesture) => set({ handGesture: gesture }),
  handRotation: 0,
  addHandRotation: (delta) => set((s) => ({ handRotation: s.handRotation + delta })),
  handTilt: 0,
  addHandTilt: (delta) => set((s) => ({ handTilt: s.handTilt + delta })),

  /** 交互模式激活（张开手掌1秒触发） */
  interactionActive: false,
  setInteractionActive: (active) => set({ interactionActive: active }),

  /** 激活刚完成宽限期 */
  activationJustCompleted: false,
  setActivationJustCompleted: (v) => set({ activationJustCompleted: v }),

  /** 手部位置 */
  handPositionX: 0.5,
  handPositionY: 0.5,
  setHandPosition: (x, y) => set({ handPositionX: x, handPositionY: y }),

  /** 星星聚焦模式 */
  starFocusMode: false,
  setStarFocusMode: (v) => set({ starFocusMode: v }),
  focusStarId: null,
  setFocusStarId: (id) => set({ focusStarId: id }),

  /** 相机飞行目标附带情绪 */
  cameraTargetEmotion: null,
  setCameraTargetEmotion: (e) => set({ cameraTargetEmotion: e }),

  shootingStars: [],
  addShootingStar: (s) => {
    const item: LiveShootingStar = { ...s, id: ++shootingSeq };
    const next = [...get().shootingStars, item].slice(-8);
    set({ shootingStars: next });
  },
  removeShootingStar: (id) => {
    set({ shootingStars: get().shootingStars.filter((x) => x.id !== id) });
  },
}));
