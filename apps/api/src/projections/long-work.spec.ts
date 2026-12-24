import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { RecentAnswers } from './recent-answers';
import { WaitingRoom } from './waiting-room';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('WaitingRoom', () => {
  const arrive = (room: WaitingRoom, path: string) => {
    const response = new EventEmitter();
    const next = vi.fn();
    room.track({ path } as any, response as any, next);
    expect(next).toHaveBeenCalledOnce();
    return () => response.emit('close');
  };

  it('holds long work until every request is answered and a short quiet has passed', async () => {
    const room = new WaitingRoom(60, 5_000);
    const leave = arrive(room, '/api/scenarios/s1');
    let went = false;
    const work = room.quiet().then(() => { went = true; });
    await wait(100);
    expect(went).toBe(false);
    leave();
    await wait(20);
    expect(went).toBe(false);
    await work;
    expect(went).toBe(true);
  });

  it('goes on at once when nobody waits, or only the long work itself does', async () => {
    const room = new WaitingRoom(60, 5_000);
    arrive(room, '/api/projections/household/h1/level-income');
    const started = performance.now();
    await room.quiet();
    expect(performance.now() - started).toBeLessThan(50);
  });

  it('does not wait for ever', async () => {
    const room = new WaitingRoom(60, 80);
    arrive(room, '/api/scenarios/s1');
    await room.quiet();
  });
});

describe('RecentAnswers', () => {
  it('works the same question out once, also while it is still being answered', async () => {
    const recent = new RecentAnswers();
    const work = vi.fn(async () => { await wait(10); return { value: 1 }; });
    const [first, second] = await Promise.all([recent.get({ a: 1 }, work), recent.get({ a: 1 }, work)]);
    expect(second).toBe(first);
    await recent.get({ a: 1 }, work);
    expect(work).toHaveBeenCalledOnce();
    await recent.get({ a: 2 }, work);
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('forgets a failure, and the answer asked for longest ago', async () => {
    const recent = new RecentAnswers(2);
    await expect(recent.get('x', () => { throw new Error('no'); })).rejects.toThrow('no');
    expect(await recent.get('x', () => 'yes')).toBe('yes');
    await recent.get('y', () => 'y');
    await recent.get('x', () => 'again');
    await recent.get('z', () => 'z');
    expect(await recent.get('x', () => 'again')).toBe('yes');
    expect(await recent.get('y', () => 'new')).toBe('new');
  });
});
