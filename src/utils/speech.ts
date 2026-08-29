/**
 * 星穹邮局 · 语音能力封装（Web Speech API）
 *
 * - 语音写信（听写）：SpeechRecognition，中文 zh-CN，免费、由浏览器提供识别
 * - 朗读（TTS）：SpeechSynthesis，中文语音朗读信件与知识卡（老年友好）
 *
 * 兼容性：Chrome / Edge / Safari 支持；Firefox 部分支持。不支持时优雅降级（返回 false）。
 */

// ============================================================
// 类型声明（TS lib.dom 未包含 Web Speech API）
// ============================================================

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
};

// ============================================================
// 听写（语音写信）
// ============================================================

export interface DictationCallbacks {
  /** 实时转写（interim + final 都会回调） */
  onTranscript: (text: string, isFinal: boolean) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
}

/** 语音听写是否可用 */
export const isSpeechRecognitionSupported = (): boolean =>
  typeof window !== 'undefined' &&
  Boolean(
    (window as unknown as Record<string, unknown>)['SpeechRecognition'] ||
      (window as unknown as Record<string, unknown>)['webkitSpeechRecognition'],
  );

let recognition: SpeechRecognitionLike | null = null;

/** 创建识别器（懒加载） */
const getRecognition = (): SpeechRecognitionLike | null => {
  if (recognition) return recognition;
  const Ctor =
    (window as unknown as Record<string, unknown>)['SpeechRecognition'] ||
    (window as unknown as Record<string, unknown>)['webkitSpeechRecognition'];
  if (!Ctor) return null;
  recognition = new (Ctor as new () => SpeechRecognitionLike)();
  recognition.lang = 'zh-CN';
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  return recognition;
};

/** 开始语音听写（自动追加到已有文本之后） */
export const startDictation = (
  existingText: string,
  cb: DictationCallbacks,
): boolean => {
  const rec = getRecognition();
  if (!rec) {
    cb.onError?.('当前浏览器不支持语音输入，请使用 Chrome / Edge / Safari');
    return false;
  }

  let finalText = existingText.trim();

  rec.onresult = (e) => {
    let interim = '';
    for (let i = 0; i < e.results.length; i++) {
      const result = e.results[i];
      const transcript = result[0]?.transcript || '';
      // @ts-expect-error webkit 扩展字段
      if (result.isFinal) {
        finalText = finalText ? finalText + transcript : transcript;
      } else {
        interim += transcript;
      }
    }
    const combined = finalText + interim;
    cb.onTranscript(combined, interim === '');
  };

  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      cb.onError?.('麦克风权限被拒绝，请在浏览器地址栏允许麦克风后重试');
    } else if (e.error === 'no-speech') {
      cb.onError?.('没有听到声音，请靠近麦克风再试');
    } else if (e.error === 'audio-capture') {
      cb.onError?.('未检测到麦克风设备');
    } else if (e.error) {
      cb.onError?.('语音识别出错：' + e.error);
    }
  };

  rec.onend = () => {
    cb.onEnd?.();
  };

  try {
    rec.start();
    return true;
  } catch {
    cb.onError?.('语音识别启动失败，请重试');
    return false;
  }
};

/** 停止语音听写 */
export const stopDictation = (): void => {
  try {
    recognition?.stop();
  } catch { /* ignore */ }
};

// ============================================================
// 朗读（TTS）
// ============================================================

let voicesLoaded = false;

const loadVoices = (): void => {
  if (voicesLoaded || typeof speechSynthesis === 'undefined') return;
  voicesLoaded = true;
  try { speechSynthesis.getVoices(); } catch { /* ignore */ }
  try {
    speechSynthesis.onvoiceschanged = () => { /* 触发语音列表加载 */ };
  } catch { /* ignore */ }
};

/** 挑选中文语音（优先普通话女声） */
const pickChineseVoice = (): SpeechSynthesisVoice | null => {
  try {
    const voices = speechSynthesis.getVoices();
    const zh = voices.filter((v) => v.lang?.toLowerCase().startsWith('zh'));
    if (zh.length === 0) return null;
    const preferred = ['xiaoxiao', 'huihui', 'tingting', 'yaoyao', 'kangkang', 'meijia', 'yunjian', 'google', 'Microsoft'];
    for (const key of preferred) {
      const hit = zh.find((v) => v.name.toLowerCase().includes(key));
      if (hit) return hit;
    }
    return zh[0];
  } catch {
    return null;
  }
};

/** 朗读文本（中文语音优先） */
export const speak = (text: string, opts?: { rate?: number; onEnd?: () => void }): boolean => {
  if (typeof speechSynthesis === 'undefined') return false;
  if (!text) return false;

  loadVoices();
  try {
    speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voice = pickChineseVoice();
    if (voice) utter.voice = voice;
    utter.lang = voice?.lang || 'zh-CN';
    utter.rate = opts?.rate ?? 0.95;
    utter.pitch = 1.05;
    if (opts?.onEnd) {
      utter.onend = () => opts.onEnd?.();
      utter.onerror = () => opts.onEnd?.();
    }
    speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
};

/** 停止朗读 */
export const stopSpeaking = (): void => {
  try {
    speechSynthesis.cancel();
  } catch { /* ignore */ }
};

/** TTS 是否可用 */
export const isSpeechSynthesisSupported = (): boolean =>
  typeof window !== 'undefined' && 'speechSynthesis' in window;
