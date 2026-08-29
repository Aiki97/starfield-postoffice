/**
 * 星穹邮局 · Cloudflare Workers AI 情绪分析服务
 *
 * 使用 Llama 3 免费推理进行情绪分析，每日 1 万次免费配额
 * 部署：cd workers/emotion-analyzer && npm run deploy
 *
 * 安全（2026-08 修复）：支持 TOKEN 鉴权。
 * - 设置 TOKEN 环境变量后，请求必须携带 Authorization: Bearer <TOKEN>，
 *   防止免费推理额度被任意刷取。
 * - 前端通过 VITE_CF_WORKER_TOKEN 配置后自动携带该头（见 src/utils/emotionAnalyzer.ts）。
 */

interface Env {
  AI: Ai;
  TOKEN?: string;
}

interface EmotionVector {
  type: 'longing' | 'regret' | 'relief' | 'anxiety' | 'loneliness' | 'hope';
  temperature: 'warm' | 'neutral' | 'cold';
  weight: number;
  timeFeel: 'past' | 'present' | 'future';
  intensity: number;
}

const SYSTEM_PROMPT = `你是一个细腻的情绪分析专家。分析文字中蕴含的情绪，输出严格JSON（不要包含任何其他文字）：

{
  "type": "longing" | "regret" | "relief" | "anxiety" | "loneliness" | "hope",
  "temperature": "warm" | "neutral" | "cold",
  "weight": 1-10,
  "timeFeel": "past" | "present" | "future",
  "intensity": 1-10
}

参数说明：
- type: 情绪主类型
- temperature: warm温暖/积极，cold冷漠/悲伤/孤独，neutral中性
- weight: 情绪沉重程度，1=轻盈，10=极度沉重
- timeFeel: past怀念过去，present当下感受，future对未来的期待/担忧
- intensity: 情绪强烈程度，1=微弱，10=极其强烈`;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

function isValidEmotion(obj: unknown): obj is EmotionVector {
  if (!obj || typeof obj !== 'object') return false;
  const o = obj as Record<string, unknown>;
  const validTypes = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];
  const validTemps = ['warm', 'neutral', 'cold'];
  const validTimes = ['past', 'present', 'future'];
  return (
    validTypes.includes(o.type as string) &&
    validTemps.includes(o.temperature as string) &&
    typeof o.weight === 'number' && o.weight >= 1 && o.weight <= 10 &&
    validTimes.includes(o.timeFeel as string) &&
    typeof o.intensity === 'number' && o.intensity >= 1 && o.intensity <= 10
  );
}

function cleanJsonResponse(text: string): string {
  // 去掉 markdown 代码块包裹
  let cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  // 找到第一个 { 和最后一个 }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    cleaned = cleaned.slice(start, end + 1);
  }
  return cleaned;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // CORS 预检
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: '请使用 POST 请求' }, 405);
    }

    // ---- token 鉴权（可选；配置 TOKEN 后强制校验） ----
    if (env.TOKEN) {
      const auth = request.headers.get('Authorization') || '';
      const expected = `Bearer ${env.TOKEN}`;
      if (auth !== expected) {
        return jsonResponse({ error: '未授权' }, 401);
      }
    }

    try {
      const body = await request.json() as { text?: string };
      const text = body?.text?.trim();

      if (!text || text.length > 500) {
        return jsonResponse({ error: '文字长度需在 1-500 字之间' }, 400);
      }

      // 调用 Llama 3 进行情绪分析
      const aiResponse = await env.AI.run('@cf/meta/llama-3-8b-instruct', {
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `请分析这段文字的情绪：${text}` },
        ],
        max_tokens: 200,
        temperature: 0.3,
      });

      const rawText = (aiResponse as { response?: string }).response || '';
      const cleaned = cleanJsonResponse(rawText);
      const parsed = JSON.parse(cleaned);

      if (!isValidEmotion(parsed)) {
        throw new Error('Invalid emotion format');
      }

      return jsonResponse(parsed);
    } catch (error) {
      console.error('情绪分析失败:', error);
      return jsonResponse(
        { error: '情绪分析失败，请稍后重试' },
        500,
      );
    }
  },
};
