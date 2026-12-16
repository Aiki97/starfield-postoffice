/**
 * 星穹邮局 · 匿名行为埋点 + 内容加密工具
 *
 * ⚠️ 隐私红线：埋点只收集【行为元数据】（事件类型/情绪类型/时长/时间），
 * 绝不收集信件内容、绝不收集可识别身份的信息。
 * 情绪内容通过 AES-256-GCM 加密后入库（配置 ENCRYPT_KEY 时启用）。
 *
 * 事件类型：
 * - page_view         页面访问（含来源：index/projection/phone）
 * - session_start     会话开始
 * - letter_written    写信成功（只带 emotionType，无内容）
 * - letter_cancelled  放弃写信
 * - echo_sent         发送回声（只带 echoType）
 * - knowledge_viewed  查看星光档案（只带星名）
 * - collect_added     收藏碎片
 * - constellation_viewed 查看星座档案
 * - constellations_on/off 星座连线开关
 * - view_mode_sky/galaxy 真实天球 / 程序银河切换
 * - night_mode_on/off 夜空模式切换
 * - tonight_star_opened 从「此刻抬头」飞向推荐恒星
 * - tonight_card_dismissed 收起「此刻抬头」
 * - sky_time_letter 回到某封信写下时的星空
 * - capsule_created   创建时间胶囊
 * - kid_mode_on/off   儿童模式切换
 * - font_large_on/off 大字体切换
 */

import crypto from 'crypto';

// ============================================================
// 内容加密（AES-256-GCM）
// ============================================================

/**
 * 加密文本：encrypt:<iv-hex>:<tag-hex>:<cipher-hex>
 * ENCRYPT_KEY 需为 64 位 hex（32 字节）或解码后 32 字节的 base64
 *
 * 密钥轮换：ENCRYPT_KEY_OLD 可填一个或多个旧密钥（逗号分隔，仅用于解密）。
 * 这样换新密钥后历史信件仍可读，不会因为「找不到旧密钥」直接变成不可恢复的密文。
 */
let keyWarned = false;
const parseEncryptKey = (raw: string): Buffer | null => {
  if (!raw) return null;
  try {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
    const b64 = Buffer.from(raw, 'base64');
    // base64 分支必须校验解码长度：错长度的 key 会让 createCipheriv 在每次写信时抛异常
    if (b64.length === 32) return b64;
  } catch {
    /* fallthrough */
  }
  return null;
};

/** 解密候选密钥：当前密钥优先，其后是轮换前的旧密钥 */
const getEncryptKeys = (): Buffer[] => {
  const rawList = [process.env.ENCRYPT_KEY, process.env.ENCRYPT_KEY_OLD]
    .filter((v): v is string => Boolean(v))
    .join(',')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  const keys = rawList.map(parseEncryptKey).filter((k): k is Buffer => k !== null);
  if (rawList.length > 0 && keys.length < rawList.length && !keyWarned) {
    keyWarned = true;
    console.error('❌ [security] ENCRYPT_KEY / ENCRYPT_KEY_OLD 格式无效（需 64 位 hex 或 32 字节 base64），无效项已忽略');
  }
  return keys;
};

export const getEncryptKey = (): Buffer | null => getEncryptKeys()[0] ?? null;

/** 内容是否应加密存储 */
export const shouldEncrypt = (): boolean => {
  // 生产模式或显式配置 key 时启用；本地开发默认明文（方便调试）
  return Boolean(getEncryptKey());
};

export const encryptContent = (plain: string): string => {
  const key = getEncryptKey();
  if (!key) return plain; // 未配置密钥：明文（开发模式）
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
};

export const decryptContent = (stored: string): string => {
  const keys = getEncryptKeys();
  if (keys.length === 0) return stored; // 无密钥：按明文返回
  if (!stored.startsWith('enc:v1:')) return stored; // 历史明文数据
  for (const key of keys) {
    try {
      const [, , ivHex, tagHex, dataHex] = stored.split(':');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
    } catch {
      /* 换下一把旧密钥 */
    }
  }
  return '[内容解密失败]';
};

// ============================================================
// 事件校验
// ============================================================

const KNOWN_EVENTS = new Set([
  'page_view', 'session_start', 'session_end', 'letter_written', 'letter_cancelled',
  'echo_sent', 'knowledge_viewed', 'collect_added', 'collect_removed', 'constellation_viewed',
  'constellations_on', 'constellations_off',
  'view_mode_sky', 'view_mode_galaxy',
  'night_mode_on', 'night_mode_off',
  'tonight_star_opened', 'tonight_card_dismissed', 'sky_time_letter',
  'capsule_created', 'kid_mode_on', 'kid_mode_off', 'font_large_on', 'font_large_off',
]);

export interface TelemetryEvent {
  event: string;
  /** 匿名用户 ID 的哈希（不存原始 ID） */
  uidHash: string;
  /** 事件时间戳（ms） */
  ts: number;
  /** 附加元数据（仅允许白名单字段） */
  meta: Record<string, string | number | boolean>;
}

/** 元数据字段白名单（防止埋点带上意外内容） */
const META_ALLOWED = new Set([
  'emotionType', 'echoType', 'starName', 'constellationId', 'page', 'durationSec',
]);

export const normalizeTelemetry = (raw: unknown): TelemetryEvent | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const event = String(r.event || '');
  if (!KNOWN_EVENTS.has(event)) return null;

  const uidRaw = String(r.uidHash || '');
  if (!uidRaw) return null;

  const ts = Number(r.ts) || Date.now();

  // 只保留白名单元数据
  const meta: Record<string, string | number | boolean> = {};
  if (r.meta && typeof r.meta === 'object') {
    for (const [k, v] of Object.entries(r.meta as Record<string, unknown>)) {
      if (META_ALLOWED.has(k) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
        // 字符串长度限制（防塞内容）
        if (typeof v === 'string' && v.length > 64) continue;
        meta[k] = v;
      }
    }
  }

  return { event, uidHash: uidRaw.slice(0, 64), ts, meta };
};

/**
 * 批量校验：客户端会把多条事件合成数组一次上报（节流 8s/5 条）。
 * 之前服务端只接受单对象，数组请求会被整体判 400，导致大部分埋点丢失。
 * 这里统一成数组入口，单条与批量都兼容；上限 20 条防止被塞爆。
 */
export const normalizeTelemetryBatch = (raw: unknown, max = 20): TelemetryEvent[] => {
  const items = Array.isArray(raw) ? raw : [raw];
  if (items.length === 0 || items.length > max) return [];
  return items
    .map((item) => normalizeTelemetry(item))
    .filter((item): item is TelemetryEvent => item !== null);
};
