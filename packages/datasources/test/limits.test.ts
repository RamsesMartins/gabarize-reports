import { describe, expect, it } from 'vitest';
import { DatasourceError, limitRows, Semaphore } from '../src';

describe('Semaphore', () => {
  it('limita a concorrência e libera em FIFO', async () => {
    const s = new Semaphore(2);
    const order: number[] = [];
    const r1 = await s.acquire();
    const r2 = await s.acquire();
    expect(s.inUse).toBe(2);
    const p3 = s.acquire().then((r) => { order.push(3); return r; });
    const p4 = s.acquire().then((r) => { order.push(4); return r; });
    await Promise.resolve();
    expect(s.waiting).toBe(2);
    r1();
    const r3 = await p3;
    expect(order).toEqual([3]);
    r2();
    await p4;
    expect(order).toEqual([3, 4]);
    r3();
  });

  it('release é idempotente', async () => {
    const s = new Semaphore(1);
    const r = await s.acquire();
    r(); r();
    expect(s.inUse).toBe(0);
    await s.acquire();
    expect(s.inUse).toBe(1);
  });

  it('desiste da fila após o tempo de espera', async () => {
    const s = new Semaphore(1);
    await s.acquire();
    await expect(s.acquire(20)).rejects.toMatchObject({ code: 'QUEUE_TIMEOUT' });
    expect(s.waiting).toBe(0);
  });
});

describe('limitRows', () => {
  async function* nums(n: number, closed?: { v: boolean }) {
    try { for (let i = 0; i < n; i++) yield i; } finally { if (closed) closed.v = true; }
  }

  it('passa linhas até o limite', async () => {
    const out: number[] = [];
    for await (const x of limitRows(nums(3), 3)) out.push(x);
    expect(out).toEqual([0, 1, 2]);
  });

  it('lança ROW_LIMIT e fecha a origem (cancela a consulta)', async () => {
    const closed = { v: false };
    await expect((async () => { for await (const _ of limitRows(nums(100, closed), 5)); })()).rejects.toBeInstanceOf(DatasourceError);
    expect(closed.v).toBe(true);
  });
});
