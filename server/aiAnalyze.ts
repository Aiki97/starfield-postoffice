/**
 * 星穹邮局 · AI 情绪分析统一入口
 *
 * 链路：GLM（智谱，默认 GLM-4-Flash 免费模型）→ DeepSeek → 返回 null（调用方降级本地规则引擎）。
 * 与本地规则引擎（emotionCore）的职责边界：这里只负责"更懂中文表达"的语义层，
 * 输出与 EmotionResult 同构、且包含真实 VAD 连续维度（valence/arousal/dominance），
 * 让情绪的细腻度（文绉绉、反讽、克制）能被捕捉到。
 *
 * 配置（仅后端，不暴露到前端）：
 * - GLM_API_KEY：智谱开放平台密钥（open.bigmodel.cn 申请）
 * - GLM_MODEL：默认 glm-4-flash（免费），可换 glm-4-plus 等
 * - GLM_ENDPOINT：默认智谱 v4 OpenAI 兼容端点
 * - DEEPSEEK_API_KEY：备用降级（既有能力）
 *
 * 安全性：单次调用 10s 超时；JSON 严格校验；失败一律返回 null，绝不让 AI 错误中断写信流程。
 */
import type { EmotionResult } from '../src/utils/emotionCore';

// Node ≥20.12 原生 .env 加载（放在读取 env 常量之前；生产由平台注入，无 .env 时静默跳过）
try {
  process.loadEnvFile();
} catch {
  /* ignore */
}

const GLM_ENDPOINT = process.env.GLM_ENDPOINT || 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const GLM_MODEL = process.env.GLM_MODEL || 'glm-4-flash';
const GLM_API_KEY = process.env.GLM_API_KEY || '';
const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/v1/chat/completions';
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || '';

/**
 * AI 情绪分析总开关，默认关闭。
 *
 * 产品原则：信件正文不出服务器，情绪只走本地规则引擎（emotionCore）。
 * 即使部署环境里存在 GLM/DEEPSEEK 密钥，也不会把用户原文发给第三方。
 * 需要临时启用时显式设置 AI_EMOTION_ENABLED=1。
 */
const AI_EMOTION_ENABLED = process.env.AI_EMOTION_ENABLED === '1';

export const AI_PROMPT = `你是一个细腻的中文情绪分析专家。请设身处地读懂这段文字背后的情绪——包括克制、反讽、口是心非的复杂表达。
只输出严格 JSON（不要包含任何其他文字、注释或标点说明）：

{
  "type": "longing" | "regret" | "relief" | "anxiety" | "loneliness" | "hope",
  "temperature": "warm" | "neutral" | "cold",
  "weight": 1-10,
  "timeFeel": "past" | "present" | "future",
  "intensity": 1-10,
  "valence": 1-10,
  "arousal": 1-10,
  "dominance": 1-10,
  "reply": "写给这位写信人的一段共情回应（1-3 句）",
  "advice": "一条可立即执行的自我关怀小建议（一句话）",
  "matchNote": "为什么选这颗星给 TA（40-70字）：结合写信人的具体情绪与心境，说明这恒星的颜色/温度/距离如何呼应 TA——像一颗恰好在最合适位置亮着的星，绝不空洞套话",
  "comfort": "一段专属治愈絮语（2-3 句）：承接 TA 的心事，温柔具体，不鸡汤不说教，让 TA 觉得这颗星是真的懂 TA 的"
}

字段含义：
- type: 情绪主类型——longing(思念/眷恋)、regret(遗憾/悔恨)、relief(释然/放下)、anxiety(焦虑/不安)、loneliness(孤独/疏离)、hope(希望/期待)。选最贴切的一个
- temperature: 情绪温度——warm温暖/积极，cold冷漠/悲伤/孤独，neutral中性
- weight: 情绪沉重程度，1=轻盈，10=极度沉重
- timeFeel: 时间指向——past怀念过去，present当下感受，future对未来的期待/担忧
- intensity: 情绪强烈程度，1=微弱，10=极其强烈
- valence: 效价（积极↔消极），1=极消极，10=极积极
- arousal: 唤醒度（平静↔激动），1=极平静，10=极亢奋
- dominance: 支配感（失控↔掌控），1=完全失控/无力，10=完全掌控
- reply: 直接写给写信人的情感回应——1-3 句，共情且具体（可回应信中细节），不诊断、不说教、不给空洞安慰，不逐字复述原文
- advice: 一条具体、可执行、语气温暖的自我关怀小建议（一句话）
- matchNote: 我为什么把这一颗星交给 TA（40-70 字，结合信的内容与情绪，说清星与人的呼应；不用任何天文术语堆砌，而是讲“它像 TA 此刻的哪一面”）
- comfort: 我给 TA 的专属治愈絮语（2-3 句，承接 TA 具体的心事，不写万金油句子如“你会好起来的”）

重要原则（疏导边界，请始终遵守）：
- 若文字流露出极度痛苦、绝望、自伤或轻生倾向：reply 必须首先稳稳接住这份痛苦，承认它是真实存在的，语气温柔而不轻飘，不否定感受、不说教、不强行乐观；随后在 reply 末尾轻轻提醒——这类感受值得被认真对待，可以寻求专业心理援助（如拨打 24 小时心理援助热线 12356）。绝不代替医疗建议，绝不诊断。
- 当 intensity 较高（≥8）或 valence 很低（≤2）时：advice 应优先给"照顾当下、先求稳"的微小行动（如喝口水、做三次深呼吸、暂时离开当下环境），不要给出需要大量意志力才能完成的大目标。
- 求助引导（强制条件）：当 intensity≥8，或（valence≤3 且 weight≥6）时，reply 结尾必须自然带出一句轻柔的求助引导，例："这样的感受不要一个人扛——可以拨打 24 小时心理援助热线 12356，或告诉一个你信任的人。"；而当情绪积极（hope/relief 或 valence≥6）时，不添加这段引导。

文字内容：`;

const VALID_TYPES = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];
const VALID_TEMPS = ['warm', 'neutral', 'cold'];
const VALID_TIMES = ['past', 'present', 'future'];

/** 是否已配置任一 AI 提供方（受总开关约束：默认关闭即视为未启用） */
export const AI_STATUS = {
  glm: AI_EMOTION_ENABLED && !!GLM_API_KEY,
  deepseek: AI_EMOTION_ENABLED && !!DEEPSEEK_API_KEY,
  enabled: AI_EMOTION_ENABLED && (!!GLM_API_KEY || !!DEEPSEEK_API_KEY),
};

/** 从模型输出中提取并校验情绪 JSON（任一字段非法即判失败，走降级）。导出供单测 */
export type AIAnalysis = EmotionResult & { reply?: string; advice?: string; matchNote?: string; comfort?: string };

export const parseEmotion = (raw: string): AIAnalysis | null => {
  const matched = raw.match(/\{[\s\S]*\}/);
  if (!matched) return null;
  try {
    const p = JSON.parse(matched[0]);
    if (
      !VALID_TYPES.includes(p.type) ||
      !VALID_TEMPS.includes(p.temperature) ||
      !VALID_TIMES.includes(p.timeFeel)
    ) {
      return null;
    }
    const clamp = (v: unknown, fallback = 5): number => {
      // null/undefined/空串 视为缺省；0 是合法数值（会被钳制到 1），不能被 || 误吞
      const raw = v === null || v === undefined || v === '' ? fallback : Number(v);
      const base = Number.isFinite(raw) ? raw : fallback;
      return Math.max(1, Math.min(10, Math.round(base)));
    };
    const clean = (v: unknown, maxLen: number): string | undefined => {
      if (typeof v !== 'string') return undefined;
      const s = v.trim();
      return s ? s.slice(0, maxLen) : undefined;
    };
    return {
      type: p.type,
      temperature: p.temperature,
      weight: clamp(p.weight),
      timeFeel: p.timeFeel,
      intensity: clamp(p.intensity),
      valence: clamp(p.valence),
      arousal: clamp(p.arousal),
      dominance: clamp(p.dominance),
      reply: clean(p.reply, 200),
      advice: clean(p.advice, 160),
      matchNote: clean(p.matchNote, 160),
      comfort: clean(p.comfort, 240),
    };
  } catch {
    return null;
  }
};

const callProvider = async (
  conf: { key: string; url: string; model: string },
  text: string,
): Promise<AIAnalysis | null> => {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(conf.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${conf.key}`,
        },
        body: JSON.stringify({
          model: conf.model,
          messages: [
            { role: 'system', content: '你是一个情绪分析专家。只输出 JSON，不输出任何其他文字。' },
            { role: 'user', content: AI_PROMPT + text },
          ],
          temperature: 0.3,
          max_tokens: 520,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      const data = await res.json();
      const content: unknown = data.choices?.[0]?.message?.content;
      if (typeof content !== 'string') return null;
      return parseEmotion(content);
    } finally {
      // 请求失败/超时也要清掉定时器，否则句柄会让事件循环多挂最长 10s
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
};

/** AI 分析主入口：GLM → DeepSeek → null（失败一律静默降级）。
 *  注意：provider 在调用时读取 env（而非模块加载时固化），便于测试注入与配置热改。 */
export const analyzeWithAI = async (text: string): Promise<AIAnalysis | null> => {
  // 总开关关闭时直接返回 null：不发起任何外发请求，调用方降级到本地规则引擎
  if (!AI_EMOTION_ENABLED) return null;
  const glmKey = process.env.GLM_API_KEY || '';
  const deepseekKey = process.env.DEEPSEEK_API_KEY || '';
  const providers = [
    ...(glmKey ? [{ key: glmKey, url: GLM_ENDPOINT, model: GLM_MODEL }] : []),
    ...(deepseekKey ? [{ key: deepseekKey, url: DEEPSEEK_ENDPOINT, model: 'deepseek-chat' }] : []),
  ];
  for (const conf of providers) {
    const result = await callProvider(conf, text);
    if (result) return result;
  }
  return null;
};