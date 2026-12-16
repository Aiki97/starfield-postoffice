import { describe, it, expect } from 'vitest';
import {
  normalizeDelivery,
  deliveryBadge,
  deliveryForSubmit,
  UNDELIVERED_BADGE,
} from '../src/utils/deliveryState';

describe('旧信件迁移：没有 delivery 字段按 sent 读', () => {
  it('缺省（旧数据）→ sent', () => {
    expect(normalizeDelivery(undefined)).toBe('sent');
  });

  it('脏值不猜，一律 → sent', () => {
    expect(normalizeDelivery(null)).toBe('sent');
    expect(normalizeDelivery('')).toBe('sent');
    expect(normalizeDelivery('local-ish')).toBe('sent');
  });

  it('local 保留 local', () => {
    expect(normalizeDelivery('local')).toBe('local');
  });

  it('sent 保留 sent', () => {
    expect(normalizeDelivery('sent')).toBe('sent');
  });
});

describe('星图角标：只有未送达才标记', () => {
  it('未送达的文案可见且写明「未送达」', () => {
    expect(deliveryBadge('local')).toBe(UNDELIVERED_BADGE);
    expect(UNDELIVERED_BADGE).toContain('未送达');
  });

  it('正常投递（含旧数据）不打扰', () => {
    expect(deliveryBadge('sent')).toBeNull();
    expect(deliveryBadge(undefined)).toBeNull();
  });
});

describe('提交落态', () => {
  it('断网降级写 local', () => {
    expect(deliveryForSubmit(true)).toBe('local');
  });

  it('服务端收下写 sent', () => {
    expect(deliveryForSubmit(false)).toBe('sent');
  });
});
