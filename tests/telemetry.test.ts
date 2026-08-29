/**
 * 星穹邮局 · 匿名埋点与内容加密测试
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  normalizeTelemetry,
  encryptContent,
  decryptContent,
  shouldEncrypt,
} from '../server/telemetry';

describe('内容加密（AES-256-GCM）', () => {
  const OLD_KEY = process.env.ENCRYPT_KEY;

  beforeEach(() => {
    process.env.ENCRYPT_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  });
  afterEach(() => {
    if (OLD_KEY === undefined) delete process.env.ENCRYPT_KEY;
    else process.env.ENCRYPT_KEY = OLD_KEY;
  });

  it('加密后不再是明文，且可解密还原', () => {
    const plain = '今晚的月亮很圆，我想念远方的朋友。';
    const enc = encryptContent(plain);
    expect(enc.startsWith('enc:v1:')).toBe(true);
    expect(enc).not.toContain('月亮');
    expect(decryptContent(enc)).toBe(plain);
  });

  it('每次加密结果不同（随机 IV）', () => {
    const a = encryptContent('测试内容');
    const b = encryptContent('测试内容');
    expect(a).not.toBe(b);
  });

  it('历史明文数据可兼容解密', () => {
    expect(decryptContent('旧版明文内容')).toBe('旧版明文内容');
  });

  it('无密钥时明文存储', () => {
    delete process.env.ENCRYPT_KEY;
    expect(shouldEncrypt()).toBe(false);
    const r = encryptContent('你好');
    expect(r).toBe('你好');
  });
});

describe('匿名埋点校验（白名单）', () => {
  it('合法事件通过', () => {
    const evt = normalizeTelemetry({
      event: 'letter_written',
      uidHash: 'uabc123',
      ts: Date.now(),
      meta: { emotionType: 'hope', durationSec: 30 },
    });
    expect(evt).not.toBeNull();
    expect(evt!.meta.emotionType).toBe('hope');
  });

  it('未知事件被拒绝', () => {
    expect(normalizeTelemetry({ event: 'hack_upload', uidHash: 'u1' })).toBeNull();
  });

  it('非白名单元数据被剥离', () => {
    const evt = normalizeTelemetry({
      event: 'page_view',
      uidHash: 'u1',
      meta: { content: '这是信件内容不该上传', emotionType: 'hope' },
    });
    expect(evt).not.toBeNull();
    expect(evt!.meta.content).toBeUndefined();
    expect(evt!.meta.emotionType).toBe('hope');
  });

  it('超长字符串被拒绝（防塞内容）', () => {
    const evt = normalizeTelemetry({
      event: 'knowledge_viewed',
      uidHash: 'u1',
      meta: { starName: 'x'.repeat(200) },
    });
    expect(evt!.meta.starName).toBeUndefined();
  });

  it('缺少匿名 ID 被拒绝', () => {
    expect(normalizeTelemetry({ event: 'page_view' })).toBeNull();
  });
});
