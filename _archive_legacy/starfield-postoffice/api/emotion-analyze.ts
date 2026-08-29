/**
 * Vercel Edge Function: 情绪分析 + 匹配恒星
 * POST /api/emotion-analyze
 *
 * 流程：
 * 1. 调用 DeepSeek API 分析情绪
 * 2. 在 Supabase star_index 中匹配最契合的恒星
 * 3. 返回匹配结果
 */

import { createClient } from '@supabase/supabase-js';

const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY!;
const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/v1/chat/completions';
const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY!;

const EMOTION_PROMPT = `你是一个细腻的情绪分析专家。请分析这段文字中蕴含的情绪，输出严格 JSON（不要包含任何其他文字）：

{
  "type": "longing" | "regret" | "relief" | "anxiety" | "loneliness" | "hope",
  "temperature": "warm" | "neutral" | "cold",
  "weight": 1-10,
  "timeFeel": "past" | "present" | "future",
  "intensity": 1-10
}

文字内容：`;

// 情绪类型 → 目标 B-V 色指数
const TYPE_TO_BV: Record<string, number> = {
  longing: 0.55, regret: 0.75, relief: 0.35,
  anxiety: -0.05, loneliness: 0.95, hope: 0.15,
};

const TEMP_TO_BV_BIAS: Record<string, number> = {
  warm: -0.15, neutral: 0, cold: 0.25,
};

const TIME_TO_DISTANCE: Record<string, number> = {
  past: 600, present: 200, future: 80,
};

export const config = { runtime: 'edge' };

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), { status: 405 });
  }

  let body: { text: string };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 });
  }

  const text = body.text?.trim();
  if (!text) {
    return new Response(JSON.stringify({ error: 'Missing text' }), { status: 400 });
  }

  // 1. 调用 DeepSeek 分析情绪
  let emotion: Record<string, unknown>;
  try {
    const dsRes = await fetch(DEEPSEEK_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          { role: 'system', content: '只输出 JSON，不输出任何其他文字。' },
          { role: 'user', content: EMOTION_PROMPT + text },
        ],
        temperature: 0.3,
        max_tokens: 200,
      }),
    });

    const dsData = await dsRes.json();
    const content = dsData.choices?.[0]?.message?.content || '';
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('AI 返回无法解析');
    emotion = JSON.parse(jsonMatch[0]);
  } catch {
    // 降级：返回默认情绪
    emotion = { type: 'hope', temperature: 'warm', weight: 5, timeFeel: 'present', intensity: 5 };
  }

  // 2. 在星表中匹配最契合的恒星
  const targetBV = (TYPE_TO_BV[String(emotion.type)] || 0.5) + (TEMP_TO_BV_BIAS[String(emotion.temperature)] || 0);
  const targetMag = 6.5 - (Number(emotion.intensity) || 5) * 0.55;
  const targetAbsMag = (Number(emotion.weight) || 5) * 1.2 - 2;
  const targetDist = TIME_TO_DISTANCE[String(emotion.timeFeel)] || 200;

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  // 加权匹配：在星表中按相似度排序，取前 10 颗，再精选
  const { data: stars } = await supabase
    .from('star_index')
    .select('*')
    .order('magnitude', { ascending: true })
    .limit(5000);

  if (!stars || stars.length === 0) {
    return new Response(JSON.stringify({ error: '星表为空' }), { status: 500 });
  }

  let bestStar: typeof stars[0] | null = null;
  let bestScore = Infinity;

  for (const star of stars) {
    const bvDiff = Math.abs((star.bv ?? 0.5) - targetBV);
    const magDiff = Math.abs(star.magnitude - targetMag) / 6;
    const absMagDiff = Math.abs((star.abs_magnitude ?? 5) - targetAbsMag) / 12;
    const distDiff = Math.abs(star.distance - targetDist) / 1000;

    const score = bvDiff * 0.35 + magDiff * 0.25 + absMagDiff * 0.2 + distDiff * 0.2;
    if (score < bestScore) {
      bestScore = score;
      bestStar = star;
    }
  }

  return new Response(
    JSON.stringify({
      emotion,
      star: bestStar
        ? {
            id: bestStar.id,
            ra: bestStar.ra,
            dec: bestStar.dec,
            distance: bestStar.distance,
            magnitude: bestStar.magnitude,
            abs_magnitude: bestStar.abs_magnitude,
            bv: bestStar.bv,
            spectrum: bestStar.spectrum,
            position: [bestStar.x, bestStar.y, bestStar.z],
            color: [bestStar.color_r, bestStar.color_g, bestStar.color_b],
          }
        : null,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}