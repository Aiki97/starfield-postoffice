import { describe, it, expect } from 'vitest';
import { decideSubmitFailure, LOCAL_ONLY_NOTICE, LOST_MESSAGE } from '../src/utils/submitOutcome';

/** 伪造一个带服务端状态码的异常，形状与 ApiError 一致（有 status / message）。 */
function apiError(status: number, message: string) {
  const e = new Error(message) as Error & { status: number };
  e.status = status;
  return e;
}

describe('投递失败：服务端明确拒绝（4xx）', () => {
  it('转达服务端原话，不停留在「已寄出」', () => {
    expect(decideSubmitFailure(apiError(409, '这封信刚刚已经寄出过了'))).toEqual({
      action: 'stop',
      message: '这封信刚刚已经寄出过了',
    });
  });

  it('在途配额 429 同样停在写信页', () => {
    const d = decideSubmitFailure(apiError(429, '你还有 3 封信在飞往星空的路上'));
    expect(d.action).toBe('stop');
  });

  it('服务端没给文案时给一句兜底，不把状态码丢给用户', () => {
    const d = decideSubmitFailure(apiError(400, ''));
    expect(d).toEqual({ action: 'stop', message: '这封信没有被接收' });
  });
});

describe('投递失败：请求到了但没存下（5xx）', () => {
  it('停在写信页，且不转述服务端内部文案', () => {
    expect(decideSubmitFailure(apiError(500, '服务器内部错误'))).toEqual({
      action: 'stop',
      message: LOST_MESSAGE,
    });
  });

  it('503 同属这一类', () => {
    expect(decideSubmitFailure(apiError(503, 'Service Unavailable')).message).toBe(LOST_MESSAGE);
  });

  it('绝不降级成本地成信——那正是这封信真正会丢的路径', () => {
    const d = decideSubmitFailure(apiError(500, '服务器内部错误'));
    expect(d.action).not.toBe('degrade');
  });
});

describe('投递失败：连不上服务端', () => {
  it('网络错误降级本地，但必须带「尚未送达」', () => {
    expect(decideSubmitFailure(new TypeError('Failed to fetch'))).toEqual({
      action: 'degrade',
      notice: LOCAL_ONLY_NOTICE,
    });
  });

  it('超时同属这一类', () => {
    expect(decideSubmitFailure(new DOMException('timeout', 'TimeoutError')).action).toBe('degrade');
  });

  it('没有状态码的任意异常都算连不上，不猜它寄没寄到', () => {
    expect(decideSubmitFailure(null).action).toBe('degrade');
    expect(decideSubmitFailure(undefined).action).toBe('degrade');
    expect(decideSubmitFailure('boom').action).toBe('degrade');
    expect(decideSubmitFailure({}).action).toBe('degrade');
  });

  it('未送达的提示必须写明「本机」与「未送达」', () => {
    expect(LOCAL_ONLY_NOTICE).toContain('本机');
    expect(LOCAL_ONLY_NOTICE).toContain('未送达');
  });
});

describe('非正常状态码', () => {
  it('status 0 当作未送达，不给用户看状态码', () => {
    expect(decideSubmitFailure({ status: 0, message: 'x' })).toEqual({
      action: 'stop',
      message: LOST_MESSAGE,
    });
  });
});
