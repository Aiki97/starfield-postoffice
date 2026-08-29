/**
 * 星穹邮局 · 安全基线测试
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  securityHeaders,
  adminGuard,
  getSecurityStatus,
} from '../server/security';
import { checkContent } from '../server/sensitive';

// 模拟 express req/res
const mockRes = () => {
  const headers: Record<string, string> = {};
  return {
    headers,
    removeHeader: (k: string) => { delete headers[k]; },
    setHeader: (k: string, v: string) => { headers[k] = v; },
    status: () => ({ json: () => {} }),
  };
};

const mockReq = (auth?: string) => ({ headers: { authorization: auth || '' }, ip: '127.0.0.1', path: '/test' });

describe('安全响应头', () => {
  it('设置核心安全头', () => {
    const res = mockRes() as any;
    let nextCalled = false;
    securityHeaders({} as any, res, (() => { nextCalled = true; }) as any);
    expect(nextCalled).toBe(true);
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res.headers['X-Frame-Options']).toBe('DENY');
    expect(res.headers['Referrer-Policy']).toBe('no-referrer');
    expect(res.headers['Content-Security-Policy']).toContain("default-src 'self'");
    expect(res.headers['Permissions-Policy']).toContain('camera=(self)');
  });
});

describe('管理端守卫', () => {
  const OLD = process.env.ADMIN_TOKEN;

  afterEach(() => {
    if (OLD === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = OLD;
  });

  it('正确 token 通过', () => {
    process.env.ADMIN_TOKEN = 'test-token-abc';
    let nextCalled = false;
    adminGuard(mockReq('Bearer test-token-abc') as any, { status: () => ({ json: () => {} }) } as any, (() => { nextCalled = true; }) as any);
    expect(nextCalled).toBe(true);
  });

  it('错误 token 401', () => {
    process.env.ADMIN_TOKEN = 'test-token-abc';
    let statusCode = 0;
    adminGuard(
      mockReq('Bearer wrong-token') as any,
      { status: (c: number) => { statusCode = c; return { json: () => {} }; } } as any,
      (() => {}) as any,
    );
    expect(statusCode).toBe(401);
  });

  it('未配置 ADMIN_TOKEN 时 503', () => {
    delete process.env.ADMIN_TOKEN;
    let statusCode = 0;
    adminGuard(
      mockReq('Bearer anything') as any,
      { status: (c: number) => { statusCode = c; return { json: () => {} }; } } as any,
      (() => {}) as any,
    );
    expect(statusCode).toBe(503);
  });
});

describe('安全状态自查', () => {
  const OLD_K = process.env.ENCRYPT_KEY;
  const OLD_A = process.env.ADMIN_TOKEN;
  const OLD_E = process.env.NODE_ENV;

  afterEach(() => {
    const restore = (k: string | undefined, name: string) => {
      if (k === undefined) delete process.env[name];
      else process.env[name] = k;
    };
    restore(OLD_K, 'ENCRYPT_KEY');
    restore(OLD_A, 'ADMIN_TOKEN');
    restore(OLD_E, 'NODE_ENV');
  });

  it('全部配置时报告 ok', () => {
    process.env.ENCRYPT_KEY = 'a'.repeat(64);
    process.env.ADMIN_TOKEN = 'admin-secret';
    process.env.NODE_ENV = 'production';
    const s = getSecurityStatus();
    expect(s.checks.length).toBeGreaterThanOrEqual(6);
    expect(s.checks.filter((c) => c.status === 'fail').length).toBe(0);
    // 内容加密应为 ok
    expect(s.checks.find((c) => c.name.includes('加密'))?.status).toBe('ok');
  });

  it('缺密钥时给出 warn 与建议', () => {
    delete process.env.ENCRYPT_KEY;
    delete process.env.ADMIN_TOKEN;
    delete process.env.NODE_ENV;
    const s = getSecurityStatus();
    const encryptCheck = s.checks.find((c) => c.name.includes('加密'));
    expect(encryptCheck?.status).toBe('warn');
    expect(s.advice.length).toBeGreaterThan(0);
  });
});

describe('内容安全（防线不回归）', () => {
  it('正常表达通过', () => {
    expect(checkContent('今天心情不错，想去公园走走').ok).toBe(true);
  });
  it('暴力词拦截', () => {
    expect(checkContent('我想杀人').ok).toBe(false);
  });
});
