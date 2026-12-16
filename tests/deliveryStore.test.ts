import { afterEach, describe, expect, it, vi } from 'vitest';

const STORAGE_KEY = 'starfield-postoffice-letters';

function fakeStorage(seed: Record<string, string> = {}) {
  const mem = new Map<string, string>(Object.entries(seed));
  return {
    mem,
    storage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
      clear: () => { mem.clear(); },
      key: (i: number) => Array.from(mem.keys())[i] ?? null,
      get length() { return mem.size; },
    },
  };
}

const baseLetter = {
  starId: 42,
  content: '断网时写的信',
  emotion: { type: 'longing', temperature: 'cold', weight: 5, timeFeel: 'past', intensity: 5, valence: 5, arousal: 5, dominance: 5 },
  createdAt: 1700000000000,
  echoes: { same: 0, understand: 0, better: 0, cheer: 0 },
  isPublic: false,
};

async function loadStoreWith(letters: unknown[]) {
  const fake = fakeStorage({ [STORAGE_KEY]: JSON.stringify(letters) });
  vi.stubGlobal('localStorage', fake.storage);
  vi.resetModules();
  const mod = await import('../src/store/starStore');
  return { store: mod.useStarStore, fake };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('localStorage 里的投递状态', () => {
  it('旧数据没有 delivery 字段 → 读出 sent（不抛错、不丢信）', async () => {
    const { store } = await loadStoreWith([baseLetter]);
    expect(store.getState().letters).toHaveLength(1);
    expect(store.getState().letters[0].delivery).toBe('sent');
  });

  it('断网降级的 local 刷新后还是 local（结果页不在了也认得出）', async () => {
    const { store } = await loadStoreWith([{ ...baseLetter, delivery: 'local' }]);
    expect(store.getState().letters[0].delivery).toBe('local');
  });
});

describe('mergeLetters：服务端确认后，同长度也要更新', () => {
  it('本机 local 的信被服务端收下 → 合并后变 sent 并写回本地', async () => {
    const { store, fake } = await loadStoreWith([{ ...baseLetter, delivery: 'local' }]);
    expect(store.getState().letters[0].delivery).toBe('local');

    store.getState().mergeLetters([{ ...baseLetter, content: '服务端已收下', delivery: 'sent' }]);

    expect(store.getState().letters[0].delivery).toBe('sent');
    expect(store.getState().letters[0].content).toBe('服务端已收下');
    const saved = JSON.parse(fake.mem.get(STORAGE_KEY) ?? '[]') as Array<{ delivery: string }>;
    expect(saved[0].delivery).toBe('sent');
  });

  it('服务端还没有这封信 → 本地 local 信原样保留', async () => {
    const { store } = await loadStoreWith([{ ...baseLetter, delivery: 'local' }]);
    store.getState().mergeLetters([]);
    expect(store.getState().letters[0].delivery).toBe('local');
  });
});
