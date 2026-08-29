/**
 * Vercel Edge Function: 获取公开星穹（含回声计数）
 * GET /api/public-stars?limit=50&offset=0
 *
 * 返回公开星穹的恒星列表，每颗星附带回声计数
 */

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY!;

export const config = { runtime: 'edge' };

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), { status: 405 });
  }

  const url = new URL(req.url);
  const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 100);
  const offset = Number(url.searchParams.get('offset')) || 0;

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  const { data, error, count } = await supabase
    .from('public_stars_view')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  return new Response(
    JSON.stringify({
      total: count ?? 0,
      data: (data ?? []).map((row) => ({
        emotion_id: row.emotion_id,
        star_id: row.star_id,
        emotion_type: row.emotion_type,
        temperature: row.temperature,
        weight: row.weight,
        time_feel: row.time_feel,
        intensity: row.intensity,
        created_at: row.created_at,
        star: {
          ra: row.ra,
          dec: row.dec,
          distance: row.distance,
          magnitude: row.magnitude,
          abs_magnitude: row.abs_magnitude,
          bv: row.bv,
          spectrum: row.spectrum,
          position: [row.x, row.y, row.z],
          color: [row.color_r, row.color_g, row.color_b],
        },
        echoes: {
          same: row.echo_same,
          understand: row.echo_understand,
          better: row.echo_better,
          cheer: row.echo_cheer,
        },
      })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}