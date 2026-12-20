import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cashFlowInputSchema,
  describeContractIssues,
  monteCarloInputSchema,
  projectionInputJsonSchema,
} from '../src/schemas/projection-input.js';

const minimal = {
  currentAge: 50, endAge: 95, province: 'ON', employmentIncome: 90_000, retirementAge: 62,
  annualExpenses: 60_000, inflationRate: 0.02, nominalReturnRate: 0.05, cppStartAge: 65,
  oasStartAge: 65, rrspBalance: 100_000, tfsaBalance: 50_000, nonRegBalance: 0,
};

describe('projection input contract', () => {
  it('accepts a minimal plan and treats null as not set', () => {
    const parsed = cashFlowInputSchema.parse({ ...minimal, cashBalance: null, incomeSources: [{ annualAmount: 1, endAge: null }] });
    expect(parsed).not.toHaveProperty('cashBalance');
    expect(parsed.incomeSources).toEqual([{ annualAmount: 1 }]);
  });

  it('names each problem by its path', () => {
    const result = monteCarloInputSchema.safeParse({ ...minimal, endAge: null, withdrawalOrder: ['RRSP', 'GOLD'], trials: 0 });
    expect(result.success).toBe(false);
    const paths = describeContractIssues(result.error!).map((line) => line.split(':')[0]).sort();
    expect(paths).toEqual(['endAge', 'trials', 'withdrawalOrder.1']);
  });

  it('keeps the committed OpenAPI schema in step with the contract', () => {
    const committed = JSON.parse(
      readFileSync(new URL('../../openapi/projection-input.schema.json', import.meta.url), 'utf8'),
    );
    // Refresh with: npm run -w @retiree-plan/shared openapi
    expect(committed).toEqual(projectionInputJsonSchema());
  });
});
