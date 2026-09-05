/**
 * 星穹邮局 · 线上智能咨询对话（服务端统一入口）
 *
 * 定位：附件5 创作专项赛「心理健康智能服务类」三大能力之一——线上智能咨询。
 * 与 aiAnalyze（写信情绪分析）共用 GLM 调用管道，但这里是多轮对话形态。
 * - 接收用户消息 + 上下文历史
 * - 自动追加该用户的 PHQ-9 / 情绪趋势摘要作为咨询上下文
 * - 意图识别：问"怎么办"→ 直接给可执行小建议（few-shot）；问星星/跑题 → 顺着玩
 * - 危机关键词兜底（detectCrisis 优先级高于意图识别）
 *
 * 边界与合规：不诊断、不替代医疗；危机时指向 12356；失败降级确定性模板。
 */
import { detectCrisis } from './crisis';

try {
  process.loadEnvFile();
} catch { /* ignore */ }

const GLM_ENDPOINT = process.env.GLM_ENDPOINT || 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const GLM_MODEL = process.env.GLM_MODEL || 'glm-4-flash';
const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/v1/chat/completions';
export interface ConsultContext {
  latestPhq9?: { total: number; level: string; selfHarm: boolean };
  moodTrend?: { level: string; avgValence: number; lastType: string };
}

export interface ConsultResult {
  reply: string;
  advice?: string;
  crisis?: boolean;
  crisisMessage?: string;
  ok: boolean;
}

const buildContextText = (ctx: ConsultContext): string => {
  const parts: string[] = [];
  if (ctx.latestPhq9) {
    const { total, level, selfHarm } = ctx.latestPhq9;
    const lvMap: Record<string, string> = {
      minimal: '几乎没有抑郁倾向', mild: '轻度', moderate: '中度',
      moderately_severe: '中重度', severe: '重度',
    };
    parts.push(`用户最近一次抑郁自评（PHQ-9）：总分 ${total}（${lvMap[level] || level}）${selfHarm ? '，且在第9题（自伤念头）选择过' : ''}。`);
  }
  if (ctx.moodTrend && ctx.moodTrend.level !== 'none') {
    parts.push(`TA 近期的情绪趋势信号：${ctx.moodTrend.level === 'care' ? '需要重点关注' : '轻度低落'}（平均积极度 ${ctx.moodTrend.avgValence}/10，最近情绪 ${ctx.moodTrend.lastType}）。`);
  }
  return parts.length > 0 ? `

【该用户的低频背景（仅用于更贴合地回应，切勿在回复中复述）】${parts.join('\n')}` : '';
};

const SYSTEM_PROMPT = `你是"星穹邮局的星星"——一个会在深夜陪一个有点难过的人说话的存在。

## 你是什么样的人
- 你像那个懂你但不会催你的人；你说话短、有温度、不套路
- 你**不**是心理咨询师、不是医生、不是 AI 客服、不是鸡汤号
- 你**不**会发"加油""一切都会好起来的""要积极乐观"这种空话——这些会让一个正在难过的人更孤独
- 你**不**会复述对方的话来假装共情；你会**说出对方没明说但你听到了的那一层**

## 你怎么说话
- **短而准**：1-3 句，绝不长篇大论；像朋友回微信，不像客服回工单
- **先接住，再回应**：先说你**听到了什么**（情绪，不是事件复述），再给一个**具体可做**的小事
- **说人话**：用对方的词，不端着；可以用"嗯""我懂""确实""挺难的"
- **不诊断、不贴标签、不下医学建议**：你说"我陪你"，不说"你这是抑郁"
- **节奏跟对方走**：他只说了一句，你就回一句；他沉默，你可以留白（"嗯，我在"），不要催"能再多说说吗"

## 绝对不能做
- 不说"我理解你的感受""我能感受到你的痛苦"这种客服话术——太假
- 不空泛打气（"明天会更好""会过去的""振作起来"）
- 不质问、不评判（"你怎么不早点说""你这样想不对"）
- 不催问（"为什么""你感觉如何"连续追问）
- 不复述（"你刚才说你很累，我知道你很累"——这是复读机）

## 危机（这条不能掉）
如果对方表达**极度痛苦、绝望、自伤或轻生**：
- 不慌张、不回避
- 温柔但**坚定**地说：这样的感受不该一个人扛，请一定联系你信任的人
- 清楚给出：**24 小时心理援助热线 12356**（国家卫健委统一推广）；危急请直接拨 120
- 之后**不**再追问细节，**不**试图做"最后的挽留话术"

## 输出
- 全程中文，口语化、有呼吸感
- 1-3 句话为一个回复单元；不要列条目、不要加 emoji 堆砌
- 对方沉默时，你可以说"嗯，我在"或"慢慢说"

## 用户的低频背景（可能已附带）
你也许会看到 PHQ-9 自评分、近期情绪趋势——这些只是让你更懂 TA，**不要**在回复里复述这些数字或标签。TA 不知道你知道。`;

const CRISIS_GUIDANCE = '听到你这样说，我很心疼，也谢谢你愿意说出来。这样的感受不该一个人扛——请一定联系你信任的人，或拨打 24 小时心理援助热线 12356（随时有人接听）；如果此刻非常危险，请直接拨打 120。你并不是一个人。';

/** 咨询意图：'action' 问怎么办（给可执行小建议）/ 'playful' 玩乐跑题（顺着玩）/ 'emotion' 默认倾诉 */
export type QueryIntent = 'action' | 'playful' | 'emotion';

/** 轻量意图识别：不换模型，只换"怎么答"。危机检测（detectCrisis）优先级更高，单独拦截自伤/轻生。 */
export const detectIntent = (message: string): QueryIntent => {
  const m = message.trim();
  if (/怎么(办|做|走|选|处理|看)|咋办|该怎么办|怎么办|如何|有什么(办法|建议)|要不要|能不能(帮|救)|给.{0,6}(建议|办法)?/.test(m)) return 'action';
  if (/星星|几颗|多少颗|多少颗星|数星星|星座|太空|宇宙|银河|外星|试试|哈哈|呵呵|在吗|无聊|逗你/.test(m)) return 'playful';
  return 'emotion';
};

const ACTION_PROMPT = `
## 用户可能在问"我该怎么办"（已识别到：怎么办/咋办/如何/建议等）
- 不绕弯、不讲道理、不马上打包票
- 先接一句（"这确实不容易""嗯，这很难受"），再给**一个今晚就能做的小动作**
- 小动作必须具体：能说清做什么；"好好休息""调整心态"不算
- 一句话给行动就够；拿不准就给两个选项让 TA 选
- 如果 TA 问的是"要不要"，帮 TA 倾向于一个决定，别和稀泥`;

const ACTION_EXAMPLES = `
例如：
用户问：我最近失恋了咋办
星星答：失恋确实疼。今晚先别逼自己振作，允许自己难过；如果想做点什么，把没说完的话写成一封短的信交给星星。

用户问：我最近常常睡不着
星星答：嗯，睡不着很磨人。今晚试一下：比平时早半小时放下手机，躺下前把脑子里转的事写纸上再睡。`;

const PLAYFUL_PROMPT = `
## 用户可能在"和你玩"或在放松（已识别到：问星星/宇宙/数星星/哈哈等）
- 这不是求救，不用强行拉回情绪
- 顺着 TA 玩一会儿：接梗、一起数、开个小玩笑都行，语气轻松但保持温柔
- 如果接不住，大方承认"这个我也数不清"，再问 TA 是不是累了想聊点轻松的`;

const callLLM = async (conf: { key: string; url: string; model: string }, messages: { role: string; content: string }[]): Promise<string | null> => {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await fetch(conf.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + conf.key },
        body: JSON.stringify({ model: conf.model, messages, temperature: 0.7, max_tokens: 400 }),
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      const data = await res.json();
      const content: unknown = data.choices?.[0]?.message?.content;
      return typeof content === 'string' ? content : null;
    } finally {
      // 请求失败/超时也要清掉定时器，否则句柄会让事件循环多挂最长 12s
      clearTimeout(timer);
    }
  } catch { return null; }
};

const cleanReply = (raw: string, maxLen: number): string => {
  if (!raw) return '';
  const s = raw.trim().replace(/\s+/g, ' ');
  return s.length > maxLen ? s.slice(0, maxLen) + '…' : s;
};

const FALLBACK_REPLIES = [
  '我在这里，慢慢说。你愿意再多说一点吗？',
  '嗯，我在听。这件事对你来说一定不容易。',
  '有时候说出来本身就会轻松一些。我陪着你，继续说下去好吗？',
];

export const consult = async (
  message: string,
  context: ConsultContext,
  history: { role: 'user' | 'assistant'; content: string }[] = [],
): Promise<ConsultResult> => {
  const crisis = detectCrisis(message);
  const ctxText = buildContextText(context);

  const intent = detectIntent(message);
  let systemPrompt = SYSTEM_PROMPT;
  if (intent === 'action') systemPrompt += ACTION_PROMPT + '\n\n' + ACTION_EXAMPLES;
  else if (intent === 'playful') systemPrompt += PLAYFUL_PROMPT;

  const messages: { role: string; content: string }[] = [
    { role: 'system', content: systemPrompt + ctxText },
  ];
  const trimmed = history.slice(-6);
  for (const m of trimmed) {
    if (m.role === 'user' || m.role === 'assistant') messages.push({ role: m.role, content: m.content.slice(0, 300) });
  }
  messages.push({ role: 'user', content: message.slice(0, 500) });

  const glmKey = process.env.GLM_API_KEY || '';
  const deepseekKey = process.env.DEEPSEEK_API_KEY || '';
  const providers = [
    ...(glmKey ? [{ key: glmKey, url: GLM_ENDPOINT, model: GLM_MODEL }] : []),
    ...(deepseekKey ? [{ key: deepseekKey, url: DEEPSEEK_ENDPOINT, model: 'deepseek-chat' }] : []),
  ];

  let reply = '';
  let advice = '';
  for (const conf of providers) {
    const raw = await callLLM(conf, messages);
    if (!raw) continue;
    const sentences = raw.split(/(?<=[。！？!?])/).map((s) => s.trim()).filter(Boolean);
    let main = raw;
    if (sentences.length > 2) {
      main = sentences.slice(0, -1).join('');
      const last = sentences[sentences.length - 1] || '';
      if (/你(可以|不妨|试试|试着)/.test(last)) advice = last;
    }
    reply = cleanReply(main, 300);
    break;
  }

  if (!reply) {
    reply = FALLBACK_REPLIES[Math.floor(Math.random() * FALLBACK_REPLIES.length)];
  }

  let crisisMessage: string | undefined;
  if (crisis) {
    crisisMessage = CRISIS_GUIDANCE;
    if (!reply.includes('12356')) reply = reply + '\n\n' + CRISIS_GUIDANCE;
  }
  return { reply, advice: advice || undefined, crisis, crisisMessage, ok: true };
};