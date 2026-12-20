/**
 * The engine's input types and the shared, checked contract must describe the same thing
 * (ADR 0007). These assignments fail the type check, and so the build, when a field is added,
 * removed or retyped on one side only. They emit nothing at run time.
 */
import type { CashFlowInputContract, MonteCarloInputContract } from '@retiree-plan/shared';
import type { CashFlowInput } from './cash-flow.js';
import type { MonteCarloInput } from '../simulation/monte-carlo.js';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Keys<A, B> = Same<keyof A, keyof B>;

export const cashFlowInputMatchesContract: Same<CashFlowInput, CashFlowInputContract> & Keys<CashFlowInput, CashFlowInputContract> = true;
export const monteCarloInputMatchesContract: Same<MonteCarloInput, MonteCarloInputContract> & Keys<MonteCarloInput, MonteCarloInputContract> = true;
