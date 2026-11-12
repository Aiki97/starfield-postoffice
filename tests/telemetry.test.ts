/**
 * 星穹邮局 · 匿名埋点与内容加密测试
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  normalizeTelemetry,
  normalizeTelemetryBatch,
  encryptContent,
  decryptContent,
  shouldEncrypt,
} from '../server/telemetry';

describe('内容加密（AES-256-GCM）', () => {
  const OLD_KEY = process.env.ENCRYPT_KEY;
  const OLD_KEY_OLD = process.env.ENCRYPT_KEY_OLD;
  const KEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const KEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

  beforeEach(() => {
    process.env.ENCRYPT_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    delete process.env.ENCRYPT_KEY_OLD;
  });
  afterEach(() => {
    if (OLD_KEY === undefined) delete process.env.ENCRYPT_KEY;
    else process.env.ENCRYPT_KEY = OLD_KEY;
    if (OLD_KEY_OLD === undefined) delete process.env.ENCRYPT_KEY_OLD;
    else process.env.ENCRYPT_KEY_OLD = OLD_KEY_OLD;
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

  it('轮换密钥后旧密钥可解密历史密文', () => {
    process.env.ENCRYPT_KEY = KEY_A;
    const enc = encryptContent('换钥匙前写下的信');
    expect(enc.startsWith('enc:v1:')).toBe(true);

    process.env.ENCRYPT_KEY = KEY_B; // 新密钥无法解开旧密文
    expect(decryptContent(enc)).toBe('[内容解密失败]');

    process.env.ENCRYPT_KEY_OLD = KEY_A; // 旧密钥回退后恢复
    expect(decryptContent(enc)).toBe('换钥匙前写下的信');
  });

  it('多个旧密钥按顺序尝试，坏密钥不影响后续', () => {
    process.env.ENCRYPT_KEY = KEY_A;
    const enc = encryptContent('多把旧钥匙测试');
    process.env.ENCRYPT_KEY = KEY_B;
    process.env.ENCRYPT_KEY_OLD = `not-a-key,${KEY_A}`;
    expect(decryptContent(enc)).toBe('多把旧钥匙测试');
  });

  it('旧密钥只用于解密，新内容仍用当前密钥加密', () => {
    process.env.ENCRYPT_KEY = KEY_A;
    process.env.ENCRYPT_KEY_OLD = KEY_B;
    const enc = encryptContent('新内容');
    delete process.env.ENCRYPT_KEY_OLD;
    expect(decryptContent(enc)).toBe('新内容');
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

  it('客户端新增的 collect_removed 事件在白名单内', () => {
    const evt = normalizeTelemetry({ event: 'collect_removed', uidHash: 'u1', meta: { starName: '天狼星' } });
    expect(evt).not.toBeNull();
    expect(evt!.event).toBe('collect_removed');
  });
});

describe('匿名埋点批量上报', () => {
  it('单条对象仍兼容（旧客户端）', () => {
    const events = normalizeTelemetryBatch({ event: 'page_view', uidHash: 'u1' });
    expect(events).toHaveLength(1);
  });

  it('数组批量上报全部通过', () => {
    const events = normalizeTelemetryBatch([
      { event: 'page_view', uidHash: 'u1' },
      { event: 'session_start', uidHash: 'u1' },
      { event: 'letter_written', uidHash: 'u1', meta: { emotionType: 'hope' } },
      { event: 'collect_removed', uidHash: 'u1' },
    ]);
    expect(events).toHaveLength(4);
    expect(events.map((e) => e.event)).toEqual([
      'page_view', 'session_start', 'letter_written', 'collect_removed',
    ]);
  });

  it('混合批次只保留合法事件，非法项不拖垮整批', () => {
    const events = normalizeTelemetryBatch([
      { event: 'page_view', uidHash: 'u1' },
      { event: 'hack_upload', uidHash: 'u1' },
      { event: 'page_view' }, // 缺 uid
      { event: 'session_end', uidHash: 'u1' },
    ]);
    expect(events.map((e) => e.event)).toEqual(['page_view', 'session_end']);
  });

  it('空批次与超长批次被拒绝（防塞爆）', () => {
    expect(normalizeTelemetryBatch([])).toEqual([]);
    expect(normalizeTelemetryBatch(null)).toEqual([]);
    const tooMany = Array.from({ length: 21 }, () => ({ event: 'page_view', uidHash: 'u1' }));
    expect(normalizeTelemetryBatch(tooMany)).toEqual([]);
  });
});
