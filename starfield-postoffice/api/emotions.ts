/**
 * Vercel Edge Function: 提交情绪信件
 * POST /api/emotions
 *
 * 用户写完信后，将信件和匹配结果存入 Supabase
 */

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY!; // 需要 service_role 绕过 RLS

export const config = { runtime: 'edge' };

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), { status: 405 });
  }

  let body: {
    user_id: string;
    star_id: number;
    content: string;
    emotion: {
      type: string;
      temperature: string;
      weight: number;
      timeFeel: string;
      intensity: number;
    };
    is_public?: boolean;
  };

  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 });
  }

  const { user_id, star_id, content, emotion, is_public = true } = body;

  if (!user_id || !star_id || !content || !emotion) {
    return new Response(JSON.stringify({ error: 'Missing required fields' }), { status: 400 });
  }

  if (content.length > 500) {
    return new Response(JSON.stringify({ error: 'Content too long (max 500)' }), { status: 400 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  const { data, error } = await supabase
    .from('emotions')
    .insert({
      user_id,
      star_id,
      content,
      emotion_type: emotion.type,
      temperature: emotion.temperature,
      weight: Math.round(emotion.weight),
      time_feel: emotion.timeFeel,
      intensity: Math.round(emotion.intensity),
      is_public,
    })
    .select('id, created_at')
    .single();

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  return new Response(JSON.stringify({ id: data.id, created_at: data.created_at }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
}