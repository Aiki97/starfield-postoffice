/**
 * Vercel Edge Function: 发送回声
 * POST /api/echoes
 *
 * 匿名用户对公开星发送预设回声
 */

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY!;

const VALID_ECHO_TYPES = ['same', 'understand', 'better', 'cheer'];

export const config = { runtime: 'edge' };

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), { status: 405 });
  }

  let body: { emotion_id: string; user_id: string; echo_type: string };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 });
  }

  const { emotion_id, user_id, echo_type } = body;

  if (!emotion_id || !user_id || !echo_type) {
    return new Response(JSON.stringify({ error: 'Missing required fields' }), { status: 400 });
  }

  if (!VALID_ECHO_TYPES.includes(echo_type)) {
    return new Response(JSON.stringify({ error: 'Invalid echo_type' }), { status: 400 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  const { error } = await supabase.from('echoes').insert({
    emotion_id,
    user_id,
    echo_type,
  });

  if (error) {
    // 唯一约束冲突 → 用户已发送过同类型回声
    if (error.code === '23505') {
      return new Response(JSON.stringify({ error: '已发送过该回声' }), { status: 409 });
    }
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
}