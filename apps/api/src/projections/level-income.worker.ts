/** Started as a thread of its own by `LongWork`: works out one steady income and posts it back. */
import { parentPort, workerData } from 'node:worker_threads';
import { findLevelIncome } from '@retiree-plan/finance-engine';

parentPort!.postMessage(findLevelIncome(workerData.plan, workerData.options));
