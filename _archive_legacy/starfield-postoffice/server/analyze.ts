/**
 * 最小后端代理：保护 DeepSeek API Key 不暴露到前端
 * 开发环境用 Vite 的 proxy 挂到 /api/analyze
 */
import type { IncomingMessage, ServerResponse } from 'http';

const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || '';
const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/v1/chat/completions';

const EMOTION_PROMPT = `你是一个细腻的情绪分析专家。请分析这段文字中蕴含的情绪，输出严格 JSON（不要包含任何其他文字）：

{
  "type": "longing" | "regret" | "relief" | "anxiety" | "loneliness" | "hope",
  "temperature": "warm" | "neutral" | "cold",
  "weight": 1-10,
  "timeFeel": "past" | "present" | "future",
  "intensity": 1-10
}

参数说明：
- type: 情绪主类型——longing(思念/眷恋)、regret(遗憾/悔恨)、relief(释然/放下)、anxiety(焦虑/不安)、loneliness(孤独/疏离)、hope(希望/期待)
- temperature: 情绪温度——warm温暖/积极，cold冷漠/悲伤/孤独，neutral中性
- weight: 情绪沉重程度，1=轻盈，10=极度沉重
- timeFeel: 时间指向——past怀念过去，present当下感受，future对未来的期待/担忧
- intensity: 情绪强烈程度，1=微弱，10=极其强烈

文字内容：`;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  // 仅允许 POST
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  // 读取请求体
  let body = '';
  for await (const chunk of req) {
    body += chunk;
  }

  let text = '';
  try {
    const parsed = JSON.parse(body);
    text = String(parsed.text || '').trim();
  } catch {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Invalid JSON body' }));
    return;
  }

  if (!text) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Missing text' }));
    return;
  }

  if (!DEEPSEEK_API_KEY) {
    res.statusCode = 503;
    res.end(JSON.stringify({ error: 'DeepSeek API Key 未配置' }));
    return;
  }

  try {
    const response = await fetch(DEEPSEEK_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          {
            role: 'system',
            content: '你是一个情绪分析专家。只输出 JSON，不输出任何其他文字。',
          },
          { role: 'user', content: EMOTION_PROMPT + text },
        ],
        temperature: 0.3,
        max_tokens: 200,
      }),
    });

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';
    const jsonMatch = content.match(/\{[\s\S]*\}/);

    if (!jsonMatch) {
      res.statusCode = 502;
      res.end(JSON.stringify({ error: 'AI 返回无法解析' }));
      return;
    }

    const parsed = JSON.parse(jsonMatch[0]);
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = 200;
    res.end(JSON.stringify(parsed));
  } catch (err) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: (err as Error).message }));
  }
}
