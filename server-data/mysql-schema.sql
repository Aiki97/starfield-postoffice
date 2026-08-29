-- ============================================================
-- 星穹邮局 · MySQL Schema（微信云托管内置 MySQL 8.0）
-- 在微信云托管控制台 → 数据库 → 导入此文件执行，或交给 server.ts 自动建表
-- 说明：server.ts 在 MYSQL_ENABLED=true 时会自动执行等价 DDL，本文件供手动初始化
-- ============================================================

CREATE DATABASE IF NOT EXISTS starfield DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE starfield;

-- 1. 星表索引（HYG 真实恒星，8.3 万行）
CREATE TABLE IF NOT EXISTS star_index (
  id          INT PRIMARY KEY,
  ra          DOUBLE NOT NULL,
  decl        DOUBLE NOT NULL,
  distance    DOUBLE NOT NULL,      -- 秒差距
  magnitude   DOUBLE NOT NULL,      -- 视星等
  abs_mag     DOUBLE,
  bv          DOUBLE,
  spectrum    VARCHAR(10),
  x DOUBLE NOT NULL,
  y DOUBLE NOT NULL,
  z DOUBLE NOT NULL,
  color_r DOUBLE NOT NULL DEFAULT 1.0,
  color_g DOUBLE NOT NULL DEFAULT 1.0,
  color_b DOUBLE NOT NULL DEFAULT 1.0,
  KEY idx_star_mag (magnitude),
  KEY idx_star_bv (bv)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2. 情绪信件（核心数据，匿名用户 ID）
CREATE TABLE IF NOT EXISTS emotions (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id       VARCHAR(64) NOT NULL,
  star_id       INT NOT NULL,
  content       TEXT NOT NULL,
  emotion_type  VARCHAR(20) NOT NULL,
  temperature   VARCHAR(10) NOT NULL,
  weight        INT NOT NULL,
  time_feel     VARCHAR(10) NOT NULL,
  intensity     INT NOT NULL,
  valence       INT NOT NULL DEFAULT 5,
  arousal       INT NOT NULL DEFAULT 5,
  dominance     INT NOT NULL DEFAULT 5,
  is_public     TINYINT NOT NULL DEFAULT 1,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_emotions_user (user_id),
  KEY idx_emotions_public (is_public, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. 回声
CREATE TABLE IF NOT EXISTS echoes (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  emotion_id    BIGINT NOT NULL,
  user_id       VARCHAR(64) NOT NULL,
  echo_type     VARCHAR(15) NOT NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_echo (emotion_id, user_id, echo_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. 星座知识层（88 星座 + 中文/拉丁名/神话）
CREATE TABLE IF NOT EXISTS constellations (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  name_zh          VARCHAR(20) NOT NULL,
  name_en          VARCHAR(40) NOT NULL,
  abbreviation     VARCHAR(3) NOT NULL,
  mythology        TEXT,
  brightest_star_id INT,
  area_sq_deg      DOUBLE,
  KEY idx_abbr (abbreviation)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. 星光碎片（恒星知识卡：科学/神话/文化/诗词）
CREATE TABLE IF NOT EXISTS star_knowledge (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  star_id    INT NOT NULL,
  category   VARCHAR(20) NOT NULL,   -- science | mythology | culture | poem
  title      VARCHAR(100) NOT NULL,
  content    TEXT NOT NULL,
  lang       VARCHAR(10) DEFAULT 'zh',
  KEY idx_star (star_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 6. 个人星域（自由探索的拥有感载体）
CREATE TABLE IF NOT EXISTS star_domains (
  id         BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id    VARCHAR(64) NOT NULL,
  name       VARCHAR(40) NOT NULL,
  theme      VARCHAR(20) DEFAULT 'default',
  is_public  TINYINT DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 7. 星星命名（商业化 + 情感锚点）
CREATE TABLE IF NOT EXISTS star_names (
  star_id    INT NOT NULL,
  user_id    VARCHAR(64) NOT NULL,
  name       VARCHAR(40) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (star_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
