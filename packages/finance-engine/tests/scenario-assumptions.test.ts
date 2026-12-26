import { describe, expect, it } from 'vitest';
import { scenarioParametersSchema } from '@retiree-plan/shared';
import { buildHouseholdProjection, buildProjectionPayload } from '../src/projection/household-input';
import {
  changeWithoutEffect, checkScenarioParameters, parseScenarioParameters, SCENARIO_DEFAULTS,
} from '../src/projection/scenario-assumptions';

const today = new Date('2026-06-15T12:00:00');
const household = {
  members: [
    { id: 'm1', name: 'Alex', province: 'ON', dateOfBirth: '1970-01-01', incomeSources: [{ id: 'i1', type: 'Pension', annualAmount: 20_000 }] },
    { id: 'm2', name: 'Sam', province: 'ON', dateOfBirth: '1971-01-01', incomeSources: [] },
  ],
  accounts: [{ id: 'a1', type: 'NON_REG', balance: 100_000 }, { id: 'a2', type: 'CASH', balance: 5_000 }],
  liabilities: [{ id: 'd1', name: 'Loan', balance: 10_000, interestRate: 0.05, investmentAccountId: 'a1' }, { id: 'd2', name: 'Car', balance: 5_000, interestRate: 0.05 }],
};
const expenses = [{ id: 'e1', annualAmount: 40_000 }];

/** One value of each assumption, different from what is assumed without it. */
const one = {
  retirementAge: 60, memberRetirementAges: { m2: 58 }, lifeExpectancy: 90, expectedReturnRate: 0.05,
  volatility: 0.2, equityFraction: 0.5, inflationRate: 0.03, cppStartAge: 61, oasStartAge: 66, memberBenefitStarts: { m2: { cppStartAge: 63 } },
  annualExpenses: 30_000, retirementIncome: 50_000, flexSpending: true, flexFloor: 0.8, flexCeiling: 1.3,
  spendingRules: { later: { cut: 0.1, fromAge: 80 } }, spendingPhases: [{ fromAge: 75, factor: 0.9 }], rrifStartAge: 66,
  nonRegTaxDragRate: 0.1, nonRegIncomeYield: 0.03, glidePathSteps: [{ age: 70, returnRate: 0.04 }], cashSavingsRate: 0.01,
  investSurplus: true, provinceChanges: [{ fromAge: 65, province: 'BC' as const }], withdrawalStrategy: 'rrsp-first' as const,
  withdrawalOrder: ['CASH' as const], recordChanges: { e1: { annualAmount: 10_000 } }, loanPlans: { d2: { payoffAge: 70 } },
};

describe('a scenario\'s assumptions', () => {
  it('are each read by the projection', () => {
    expect(Object.keys(one).sort()).toEqual(Object.keys(scenarioParametersSchema.shape).sort());
    const input = (parameters: object, spending: typeof expenses | [] = expenses) =>
      JSON.stringify(buildProjectionPayload(household, parameters, spending, { today }));
    const readElsewhere = ['volatility', 'equityFraction']; // the market trials take them from the scenario
    const unread = Object.entries(one).filter(([name, value]) => {
      const beside = name === 'withdrawalOrder' ? { withdrawalStrategy: 'custom' } : {};
      const spending = name === 'annualExpenses' ? [] : expenses;
      return input({ ...beside, [name]: value }, spending as typeof expenses) === input(beside, spending as typeof expenses);
    });
    expect(unread.map(([name]) => name)).toEqual(readElsewhere);
    expect(checkScenarioParameters(one)).toEqual({ parameters: one });
  });

  it('start from defaults that change nothing in a projection', () => {
    const plain = buildHouseholdProjection(household, {}, expenses, { today })!;
    const filled = buildHouseholdProjection(household, SCENARIO_DEFAULTS, expenses, { today })!;
    const { flexSpendingFloor, flexSpendingCeiling, ...input } = filled.input; // unread while flexSpending is off
    expect(input).toEqual(plain.input);
    expect(plain.defaultsUsed).toContain('expectedReturnRate');
    expect(filled.defaultsUsed).toEqual([]);
  });

  it('are read from storage under the names they have had', () => {
    expect(parseScenarioParameters('{"expectedReturn":0.045,"rrifConversionAge":65,"flexSpendingEnabled":true}'))
      .toEqual({ expectedReturnRate: 0.045, rrifStartAge: 65, flexSpending: true });
    expect(parseScenarioParameters({ expectedReturn: 0.045, expectedReturnRate: 0.05 })).toEqual({ expectedReturnRate: 0.05 });
    expect(parseScenarioParameters('{"retirementAge":62,"retirementIncome":null,"annualSavings":9}')).toEqual({ retirementAge: 62 });
    for (const unreadable of ['not json', '[1]', 'null', null, undefined, 7]) expect(parseScenarioParameters(unreadable)).toEqual({});
  });

  it('are refused on saving when the engine could not use them', () => {
    const problems = (given: unknown, stored?: unknown) => {
      const result = checkScenarioParameters(given, stored);
      return 'problems' in result ? result.problems : [];
    };
    expect(problems({ retirmentAge: 60 })[0]).toContain('retirmentAge');
    expect(problems({ cppStartAge: 75 })[0]).toContain('cppStartAge');
    expect(problems({ loanPlans: { d1: { payout: 'reinvest' } } })[0]).toContain('loanPlans.d1');
    expect(problems('not json')).toHaveLength(1);
    // What an old scenario already held is dropped rather than refused.
    expect(checkScenarioParameters({ retirementAge: 60, annualSavings: 9, province: 'ON' }, '{"annualSavings":8}'))
      .toEqual({ parameters: { retirementAge: 60 } });
  });
});

describe('one run\'s changes', () => {
  const plan = { members: household.members, expenses, liabilities: household.liabilities };
  const refused = (changes: object) => changeWithoutEffect(changes, plan, 'm1');

  it('are refused when one of them would do nothing', () => {
    expect(refused({ memberRetirementAges: { gone: 60 } })).toContain('someone');
    expect(refused({ memberRetirementAges: { m1: 60 } })).toContain('retirementAge');
    expect(refused({ recordChanges: { gone: { startAge: 60 } } })).toContain('income or expense');
    expect(refused({ loanPlans: { gone: { payoffAge: 60 } } })).toContain('debt');
    expect(refused({ loanPlans: { d2: { spareSavings: 'repay-loan' } } })).toContain('Link the debt');
  });

  it('pass when every one takes effect', () => {
    expect(refused({
      retirementAge: 60, memberRetirementAges: { m2: 60 }, memberBenefitStarts: { m1: { cppStartAge: 60 } },
      recordChanges: { i1: { startAge: 60 }, e1: { endAge: 80 } }, loanPlans: { d1: { spareSavings: 'repay-loan' }, d2: { payoffAge: 60 } },
    })).toBeNull();
  });
});
