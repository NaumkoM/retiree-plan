import { extname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { CashFlowInput, LevelIncomeOptions, LevelIncomeResult } from '@retiree-plan/finance-engine';

/** Compiled beside this file; tests run both from source. */
const LEVEL_INCOME = join(__dirname, `level-income.worker${extname(__filename)}`);

/**
 * Work that takes many seconds, each piece on a thread of its own so that requests are still
 * answered meanwhile (ADR 0031). Later work waits for a free place, first come first served.
 */
export class LongWork {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  /** @param atOnce The home server has four cores, and the rest of the household's apps need some. */
  constructor(private readonly atOnce = 2) {}

  levelIncome(plan: CashFlowInput, options: LevelIncomeOptions): Promise<LevelIncomeResult> {
    return this.run(LEVEL_INCOME, { plan, options });
  }

  /** Starts `file` with `question` as its data. Its first message is the answer. */
  async run<T>(file: string, question: unknown): Promise<T> {
    if (this.running >= this.atOnce) await new Promise<void>((free) => this.waiting.push(free));
    else this.running++;
    try {
      return await new Promise<T>((resolve, reject) => {
        const worker = new Worker(file, { workerData: question });
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', (code) => reject(new Error(`Long work stopped without an answer (code ${code}).`)));
      });
    } finally {
      // Whoever waits takes over this place, so `running` stays as it is.
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
