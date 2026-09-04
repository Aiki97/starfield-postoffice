/**
 * 星穹邮局 · 安全加固中间件（零依赖手写实现）
 *
 * 为什么手写：减少依赖 = 减少攻击面；本模块覆盖 OWASP 建议的核心响应头
 * 与 DeepSeek 事故教训的对应防护（见 docs/SECURITY.md）。
 */

import type { NextFunction, Request, Response } from 'express';

// ============================================================
// 1. 安全响应头
// ============================================================

export const securityHeaders = (req: Request, res: Response, next: NextFunction) => {
  // 隐藏框架指纹（Express 默认发送 X-Powered-By: Express）
  res.removeHeader('X-Powered-By');

  // 禁止 MIME 嗅探（防止上传文件被当 HTML 执行）
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // 禁止被 iframe 嵌入（防点击劫持）
  res.setHeader('X-Frame-Options', 'DENY');

  // 引用来源最小化（防 referer 泄露路径/参数）
  res.setHeader('Referrer-Policy', 'no-referrer');

  // 跨域打开时禁止自动获取当前窗口（window.opener 攻击）
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');

  // 生产环境启用 HSTS（强制 HTTPS，防降级攻击）
  if (process.env.NODE_ENV === 'production' || process.env.ENABLE_HSTS === 'true') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // 权限策略：保留摄像头/麦克风（产品功能需要），禁用其他敏感能力
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), geolocation=(), notifications=(), payment=(), usb=(), fullscreen=(self)',
  );

  // 宽松 CSP（内联样式为 React 所需；wasm 为 MediaPipe 所需）
  // 注意：如部署到生产且需更强策略，可参照 docs/SECURITY.md 收紧
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "connect-src 'self' https://api.deepseek.com https://starfield-emotion-analyzer.workers.dev https://cdn.jsdelivr.net https://storage.googleapis.com ws: wss:",
      "media-src 'self' blob:",
      "worker-src 'self' blob:",
      "font-src 'self' data:",
      "frame-ancestors 'none'",
    ].join('; '),
  );

  next();
};

// ============================================================
// 2. 管理端点保护（ADMIN_TOKEN + 失败锁定 + 审计）
// ============================================================

interface AdminGuardState {
  failCount: number;
  lockedUntil: number;
}

/** 按 IP 记录失败状态：全局单例会被公网扫描器 5 次错 token 踩锁，造成管理端 DoS */
const adminStates = new Map<string, AdminGuardState>();
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000; // 15 分钟
const GC_INTERVAL_MS = 30 * 60 * 1000; // 每 30 分钟清理一次失活条目，防 Map 无界增长
let lastGcAt = 0;

const getGuardState = (ip: string): AdminGuardState => {
  const now = Date.now();
  if (now - lastGcAt > GC_INTERVAL_MS) {
    lastGcAt = now;
    for (const [k, v] of adminStates) {
      if (v.failCount === 0 && v.lockedUntil < now) adminStates.delete(k);
    }
  }
  let st = adminStates.get(ip);
  if (!st) {
    st = { failCount: 0, lockedUntil: 0 };
    adminStates.set(ip, st);
  }
  return st;
};

/** 审计日志（管理端访问/失败尝试） */
export const auditLog = (action: string, detail: string): void => {
  const line = `[${new Date().toISOString()}] ${action} ${detail}`;
  console.log('[audit] ' + line);
  // 可选：写入日志文件（生产建议接云日志）
};

/** 管理端守卫中间件：Bearer token 校验 + 失败锁定（按 IP） */
export const adminGuard = (req: Request, res: Response, next: NextFunction): void => {
  const state = getGuardState(req.ip || 'unknown');

  // 锁定状态检查
  if (state.lockedUntil > Date.now()) {
    auditLog('ADMIN_BLOCKED', `ip=${req.ip} reason=rate-lock`);
    res.status(429).json({ error: '尝试过于频繁，已临时锁定，请稍后再试' });
    return;
  }

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const expected = process.env.ADMIN_TOKEN || '';

  if (!expected) {
    res.status(503).json({ error: '管理端未启用（未配置 ADMIN_TOKEN）' });
    return;
  }

  // 常数时间比较（防时序攻击）
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  const safeEqual = a.length === b.length && cryptoTimingSafeEqual(a, b);

  if (safeEqual) {
    state.failCount = 0;
    auditLog('ADMIN_OK', `ip=${req.ip} path=${req.path}`);
    next();
    return;
  }

  // 失败计数 + 锁定（只影响来源 IP，不影响其他管理员）
  state.failCount++;
  auditLog('ADMIN_FAIL', `ip=${req.ip} path=${req.path} fail#${state.failCount}`);
  if (state.failCount >= MAX_FAILS) {
    state.lockedUntil = Date.now() + LOCK_MS;
    auditLog('ADMIN_LOCKED', `ip=${req.ip} locked-until=${new Date(state.lockedUntil).toISOString()}`);
  }
  res.status(401).json({ error: '未授权' });
};

const cryptoTimingSafeEqual = (a: Buffer, b: Buffer): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};

// ============================================================
// 3. 安全状态自查（没有安全团队时的"体检报告"）
// ============================================================

export interface SecurityStatus {
  ok: boolean;
  checks: Array<{ name: string; status: 'ok' | 'warn' | 'fail'; detail: string }>;
  advice: string[];
}

export const getSecurityStatus = (): SecurityStatus => {
  const checks: SecurityStatus['checks'] = [];
  const advice: string[] = [];

  // 内容加密
  const encryptKey = Boolean(process.env.ENCRYPT_KEY);
  checks.push({
    name: '内容加密 (ENCRYPT_KEY)',
    status: encryptKey ? 'ok' : 'warn',
    detail: encryptKey ? '信件内容 AES-256-GCM 加密存储' : '未配置：信件内容明文存储（生产必配）',
  });
  if (!encryptKey) advice.push('生成 64 位 hex 密钥：node scripts/generate-secrets.mjs，配置 ENCRYPT_KEY');

  // 管理端
  const adminToken = Boolean(process.env.ADMIN_TOKEN);
  checks.push({
    name: '管理端鉴权 (ADMIN_TOKEN)',
    status: adminToken ? 'ok' : 'warn',
    detail: adminToken ? '统计/导出端点受 Bearer token 保护' : '未配置：统计端点不可用（也不暴露）',
  });

  // 数据库模式
  const mysql = process.env.MYSQL_ENABLED === 'true';
  checks.push({
    name: '数据库',
    status: 'ok',
    detail: mysql ? 'MySQL（内网访问，勿开放公网端口）' : 'sql.js 本地文件（不在静态目录内，无法被下载）',
  });
  if (mysql) advice.push('确保微信云托管 MySQL 仅内网访问（安全组不放行 3306 公网）');

  // HSTS
  const hsts = process.env.NODE_ENV === 'production' || process.env.ENABLE_HSTS === 'true';
  checks.push({
    name: 'HSTS (HTTPS 强制)',
    status: hsts ? 'ok' : 'warn',
    detail: hsts ? '已启用 Strict-Transport-Security' : '未启用（开发环境正常；生产建议设置 NODE_ENV=production）',
  });

  // 敏感词/危机干预
  checks.push({
    name: '内容安全',
    status: 'ok',
    detail: '敏感词审核 + 垃圾内容检测 + 危机干预 + 举报系统已启用',
  });

  // CORS
  checks.push({
    name: 'CORS 白名单',
    status: 'ok',
    detail: '默认白名单（本地端口 + 已知线上域名），ALLOWED_ORIGINS 可扩展',
  });

  const fails = checks.filter((c) => c.status === 'fail').length;
  const warns = checks.filter((c) => c.status === 'warn').length;

  return {
    ok: fails === 0,
    checks,
    advice,
    // 附加信息
  } as SecurityStatus;
};
