import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { buildProjectionPayload } from '@retiree-plan/finance-engine';
import { cashFlowInputSchema, monteCarloInputSchema } from '@retiree-plan/shared';
import { checkProjectionInput } from './projection-contract';

const household = {
  id: 'h1',
  members: [
    { id: 'm1', name: 'Alex', province: 'ON', dateOfBirth: new Date('1975-06-01'), retirementAge: 62,
      incomeSources: [{ type: 'EMPLOYMENT', annualAmount: 120_000, startAge: null, endAge: 62, indexToInflation: true }] },
    { id: 'm2', name: 'Sam', province: 'ON', dateOfBirth: new Date('1977-02-01'), retirementAge: 60,
      incomeSources: [{ type: 'PENSION', annualAmount: 20_000, startAge: 65, endAge: null, indexToInflation: null }] },
  ],
  accounts: [
    { id: 'a1', name: 'RRSP', type: 'RRSP', balance: 200_000, annualContribution: 10_000, taxAttributionHistory: [] },
    { id: 'a2', name: 'Savings', type: 'CASH', balance: 15_000, taxAttributionHistory: [] },
  ],
  liabilities: [{ name: 'Mortgage', balance: 300_000, interestRate: 0.05, annualPayment: 24_000, payoffAge: null }],
};
const expenses = [{ annualAmount: 70_000, startAge: null, endAge: null, indexToInflation: true }];

function badRequestIssues(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return ((error as BadRequestException).getResponse() as { issues: string[] }).issues;
  }
  throw new Error('expected a 400');
}

describe('projection contract on the API', () => {
  it('accepts what the shared household builder sends, nulls from the database included', () => {
    const input = buildProjectionPayload(household as any, { retirementAge: 62, lifeExpectancy: 92 }, expenses);
    const checked = checkProjectionInput(cashFlowInputSchema, input);
    expect(checked.members).toEqual(input!.members);
    expect(checked.liabilities).toEqual(input!.liabilities);
    // A null from the database means "not set", as it does in the engine.
    expect(input!.incomeSources![0]).toHaveProperty('startAge', null);
    expect(checked.incomeSources![0]).not.toHaveProperty('startAge');
    expect(() => checkProjectionInput(monteCarloInputSchema, { ...input, trials: 200, seed: 1 })).not.toThrow();
  });

  it('refuses a missing or mistyped field with one line per problem', () => {
    const input = buildProjectionPayload(household as any, {}, expenses) as unknown as Record<string, unknown>;
    const { annualExpenses: _dropped, ...missing } = input;
    expect(badRequestIssues(() => checkProjectionInput(cashFlowInputSchema, missing))).toEqual([
      expect.stringMatching(/^annualExpenses: /),
    ]);
    const issues = badRequestIssues(() =>
      checkProjectionInput(cashFlowInputSchema, { ...input, province: 'Ontario', rrspBalance: '200000', liabilities: [{ balance: -1, interestRate: 0.05 }] }),
    );
    expect(issues.map((line) => line.split(':')[0]).sort()).toEqual(['liabilities.0.balance', 'province', 'rrspBalance']);
  });

  it('drops fields the contract does not name', () => {
    const input = buildProjectionPayload(household as any, {}, expenses);
    const checked = checkProjectionInput(cashFlowInputSchema, { ...input, lifeExpectancy: 90 }) as Record<string, unknown>;
    expect(checked).not.toHaveProperty('lifeExpectancy');
  });
});
