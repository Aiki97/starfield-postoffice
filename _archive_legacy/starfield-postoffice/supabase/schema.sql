-- ============================================================
-- 星穹邮局 · Supabase 数据库 Schema
-- ============================================================

-- 1. 星表索引（HYG 真实恒星数据）
-- 这个表需要从 CSV 批量导入，约 8-12 万行
CREATE TABLE star_index (
  id          INTEGER PRIMARY KEY,       -- HYG 编号
  ra          REAL NOT NULL,            -- 赤经（度）
  "dec"       REAL NOT NULL,            -- 赤纬（度）
  distance    REAL NOT NULL,            -- 距离（秒差距）
  magnitude   REAL NOT NULL,            -- 视星等
  abs_magnitude REAL,                    -- 绝对星等
  bv          REAL,                      -- B-V 色指数
  spectrum    VARCHAR(10),              -- 光谱型
  x           REAL NOT NULL,            -- 3D 坐标
  y           REAL NOT NULL,
  z           REAL NOT NULL,
  color_r     REAL NOT NULL DEFAULT 1.0, -- 预计算 RGB
  color_g     REAL NOT NULL DEFAULT 1.0,
  color_b     REAL NOT NULL DEFAULT 1.0
);

-- 加速坐标查询（情绪匹配时按距离筛选）
CREATE INDEX idx_star_magnitude ON star_index (magnitude);
CREATE INDEX idx_star_bv ON star_index (bv);
CREATE INDEX idx_star_abs_mag ON star_index (abs_magnitude);

-- 2. 用户投递的情绪信件
CREATE TABLE emotions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL,           -- Supabase Auth 用户 ID
  star_id       INTEGER NOT NULL REFERENCES star_index(id),
  content       TEXT NOT NULL,
  emotion_type  VARCHAR(20) NOT NULL,    -- longing/regret/relief/anxiety/loneliness/hope
  temperature   VARCHAR(10) NOT NULL,    -- warm/neutral/cold
  weight        SMALLINT NOT NULL,       -- 1-10
  time_feel     VARCHAR(10) NOT NULL,    -- past/present/future
  intensity     SMALLINT NOT NULL,       -- 1-10
  is_public     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_emotions_user ON emotions (user_id);
CREATE INDEX idx_emotions_public ON emotions (is_public, created_at DESC) WHERE is_public = true;
CREATE INDEX idx_emotions_star ON emotions (star_id);

-- 3. 回声（匿名用户对公开星的信件发送预设回声）
CREATE TABLE echoes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  emotion_id    UUID NOT NULL REFERENCES emotions(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL,
  echo_type     VARCHAR(15) NOT NULL,    -- same/understand/better/cheer
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (emotion_id, user_id, echo_type) -- 每个用户对每封信每种回声只能发一次
);

CREATE INDEX idx_echoes_emotion ON echoes (emotion_id);
CREATE INDEX idx_echoes_user ON echoes (user_id);

-- 4. 视图：公开星穹（含回声计数）
CREATE VIEW public_stars_view AS
SELECT
  e.id AS emotion_id,
  e.star_id,
  e.emotion_type,
  e.temperature,
  e.weight,
  e.time_feel,
  e.intensity,
  e.created_at,
  s.ra,
  s."dec",
  s.distance,
  s.magnitude,
  s.abs_magnitude,
  s.bv,
  s.spectrum,
  s.x,
  s.y,
  s.z,
  s.color_r,
  s.color_g,
  s.color_b,
  COALESCE(ec.same_count, 0)     AS echo_same,
  COALESCE(ec.understand_count, 0) AS echo_understand,
  COALESCE(ec.better_count, 0)   AS echo_better,
  COALESCE(ec.cheer_count, 0)    AS echo_cheer
FROM emotions e
JOIN star_index s ON e.star_id = s.id
LEFT JOIN LATERAL (
  SELECT
    COUNT(*) FILTER (WHERE echo_type = 'same')      AS same_count,
    COUNT(*) FILTER (WHERE echo_type = 'understand') AS understand_count,
    COUNT(*) FILTER (WHERE echo_type = 'better')    AS better_count,
    COUNT(*) FILTER (WHERE echo_type = 'cheer')     AS cheer_count
  FROM echoes
  WHERE emotion_id = e.id
) ec ON true
WHERE e.is_public = true;

-- 5. RLS 策略（允许匿名读取公开星穹，但写入需要身份）
ALTER TABLE emotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE echoes ENABLE ROW LEVEL SECURITY;

-- 任何人都可以读公开星穹
CREATE POLICY "公开星穹可读" ON emotions
  FOR SELECT USING (is_public = true);

-- 用户只能插入自己的信件
CREATE POLICY "用户可插入自己的信件" ON emotions
  FOR INSERT WITH CHECK (auth.uid() = user_id);

-- 用户只能删除自己的信件
CREATE POLICY "用户可删除自己的信件" ON emotions
  FOR DELETE USING (auth.uid() = user_id);

-- 回声：任何人都可以读
CREATE POLICY "回声可读" ON echoes
  FOR SELECT USING (true);

-- 回声：用户只能插入自己的回声
CREATE POLICY "用户可插入回声" ON echoes
  FOR INSERT WITH CHECK (auth.uid() = user_id);