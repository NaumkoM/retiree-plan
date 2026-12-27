import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { findLevelIncome, type CashFlowInput } from '@retiree-plan/finance-engine';
import { LongWork } from './long-work';
import { RecentAnswers } from './recent-answers';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('LongWork', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'long-work-')), 'worker.cjs');
  writeFileSync(file, `
    const { parentPort, workerData } = require('node:worker_threads');
    const from = Date.now();
    if (workerData === 'fail') throw new Error('no');
    if (workerData !== 'silent') setTimeout(() => parentPort.postMessage([from, Date.now()]), workerData);
  `);

  it('gives the steady income the engine gives', async () => {
    const plan: CashFlowInput = {
      currentAge: 60, endAge: 90, province: 'ON', employmentIncome: 0, retirementAge: 60, annualExpenses: 50_000,
      inflationRate: 0.02, nominalReturnRate: 0.05, cppStartAge: 65, oasStartAge: 65,
      rrspBalance: 800_000, tfsaBalance: 100_000, nonRegBalance: 0,
    };
    const options = { trials: 100, seed: 3 };
    expect(await new LongWork().levelIncome(plan, options)).toEqual(findLevelIncome(plan, options));
  });

  it('does two things at once, and the third when one is done', async () => {
    const work = new LongWork(2);
    const [first, second, third] = await Promise.all([1, 2, 3].map(() => work.run<[number, number]>(file, 300)));
    expect(second[0]).toBeLessThan(first[1]);
    expect(third[0]).toBeGreaterThanOrEqual(Math.min(first[1], second[1]));
  });

  it('passes a failure on and frees its place', async () => {
    const work = new LongWork(1);
    await expect(work.run(file, 'fail')).rejects.toThrow('no');
    await expect(work.run(file, 'silent')).rejects.toThrow('without an answer');
    await work.run(file, 0);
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
