import { describe, expect, it } from 'vitest';
import { cashFlowInputSchema, planChangesSchema } from '@retiree-plan/shared';
import { runCashFlowProjection, type CashFlowInput, type LiabilityEntry } from '../src/projection/cash-flow.js';
import {
  openInvestmentLoan, sellForSpending, spendableFrom, stepInvestmentLoan, type LoanInvestment,
} from '../src/projection/investment-loan.js';
import { buildHouseholdProjection } from '../src/projection/household-input.js';
import { withPlanChanges } from '../src/projection/scenario-assumptions.js';
import { findLevelIncome } from '../src/optimization/level-income.js';
import { findNextMoves } from '../src/optimization/next-moves.js';

const loanFor = (investment: Partial<LoanInvestment> = {}, rest: Partial<LiabilityEntry> = {}) => ({
  balance: 200_000,
  interestRate: 0.05,
  interestDeductible: true,
  ...rest,
  investment: { value: 400_000, costBasis: 250_000, incomeYield: 0.02, ...investment },
});
const YEAR = { age: 60, returnRate: 0.06, taxDragRate: 0, incomeYield: 0 };

/** Retired, 60, with a loan account, a little other money and a deductible loan. */
const plan = (loan: LiabilityEntry | undefined, rest: Partial<CashFlowInput> = {}): CashFlowInput => ({
  currentAge: 60,
  endAge: 90,
  province: 'ON',
  employmentIncome: 0,
  retirementAge: 60,
  annualExpenses: 40_000,
  inflationRate: 0.02,
  nominalReturnRate: 0.06,
  cppStartAge: 70,
  oasStartAge: 70,
  rrspBalance: 300_000,
  tfsaBalance: 100_000,
  nonRegBalance: 450_000,
  nonRegInitialAcb: 295_000,
  cashBalance: 0,
  withdrawalStrategy: 'rrsp-first',
  ...(loan ? { liabilities: [loan] } : {}),
  ...rest,
});
/** What each year starts from, for checking one year against the last. */
const pairs = <T>(years: T[]) => years.slice(1).map((year, i) => ({ before: years[i], year }));

describe('one year of an investment loan', () => {
  it('puts payouts on the loan, taxes them, and leaves the cost alone', () => {
    const loan = loanFor({ payouts: 'repay-loan' });
    const state = openInvestmentLoan(loan.balance, loan.investment);
    const year = stepInvestmentLoan(loan, state, YEAR);
    expect(year.income).toBeCloseTo(8_000);
    expect(year.repaidFromPayouts).toBeCloseTo(8_000);
    expect(year.payment).toBeCloseTo(10_000); // interest only, from the household's cash
    expect(state.owed).toBeCloseTo(192_000);
    expect(state.value).toBeCloseTo(400_000 * 1.06 - 8_000);
    expect(state.cost).toBeCloseTo(250_000);
  });

  it('reinvests payouts at cost by default, and once the loan is gone', () => {
    const kept = loanFor();
    const state = openInvestmentLoan(kept.balance, kept.investment);
    stepInvestmentLoan(kept, state, YEAR);
    expect(state).toMatchObject({ owed: 200_000, cost: 258_000 });

    const nearlyGone = loanFor({ payouts: 'repay-loan' }, { balance: 3_000 });
    const last = openInvestmentLoan(nearlyGone.balance, nearlyGone.investment);
    const year = stepInvestmentLoan(nearlyGone, last, YEAR);
    expect(year.repaidFromPayouts).toBeCloseTo(3_000);
    expect(last.owed).toBe(0);
    expect(last.cost).toBeCloseTo(255_000);
  });

  it('clears the loan at the payoff age by selling the account', () => {
    const loan = loanFor({}, { payoffAge: 60 });
    const state = openInvestmentLoan(loan.balance, loan.investment);
    const year = stepInvestmentLoan(loan, state, YEAR);
    expect(year).toMatchObject({ payoff: 0, repaidFromSale: 200_000 });
    expect(year.gain).toBeCloseTo(200_000 * (1 - 258_000 / 424_000));
    expect(state.owed).toBe(0);
    expect(state.value).toBeCloseTo(224_000);
    expect(state.cost).toBeCloseTo(258_000 * (224_000 / 424_000));
  });

  it('asks the household for what the account cannot repay', () => {
    const loan = loanFor({ value: 50_000, costBasis: 80_000, incomeYield: 0 }, { payoffAge: 60 });
    const state = openInvestmentLoan(loan.balance, loan.investment);
    const year = stepInvestmentLoan(loan, state, { ...YEAR, returnRate: 0 });
    expect(year).toMatchObject({ repaidFromSale: 50_000, payoff: 150_000, gain: 0 });
    expect(state).toMatchObject({ owed: 0, value: 0 });
  });
});

describe('selling the account to spend', () => {
  it('repays the loan by the share of the account sold', () => {
    const loan = loanFor();
    const state = openInvestmentLoan(200_000, loan.investment);
    const sale = sellForSpending(loan, state, 50_000);
    // Half the account is borrowed, so 50,000 to spend takes a 100,000 sale: a quarter of it.
    expect(sale).toMatchObject({ received: 50_000, repaid: 50_000 });
    expect(sale.gain).toBeCloseTo(100_000 - 62_500);
    expect(sale.state).toEqual({ owed: 150_000, value: 300_000, cost: 187_500, deductibleShare: 1 });
    expect(state.owed).toBe(200_000);
  });

  it('gives at most what is left after the whole loan', () => {
    const loan = loanFor();
    const state = openInvestmentLoan(200_000, loan.investment);
    const sale = sellForSpending(loan, state, 1_000_000);
    expect(sale).toMatchObject({ received: 200_000, repaid: 200_000 });
    expect(sale.state).toMatchObject({ owed: 0, value: 0, cost: 0 });
    expect(spendableFrom(loan, { ...state, value: 150_000 })).toBe(0);
  });

  it('loses the deduction on that share when the loan is kept', () => {
    const loan = loanFor({ whenSold: 'keep-loan', incomeYield: 0 });
    const state = openInvestmentLoan(200_000, loan.investment);
    const sale = sellForSpending(loan, state, 100_000);
    expect(sale).toMatchObject({ received: 100_000, repaid: 0 });
    expect(sale.state).toMatchObject({ owed: 200_000, value: 300_000, deductibleShare: 0.75 });
    const next = stepInvestmentLoan(loan, sale.state, YEAR);
    expect(next.interest).toBeCloseTo(10_000);
    expect(next.deductibleInterest).toBeCloseTo(7_500);
  });
});

describe('a plan with an investment loan', () => {
  it('matches the plan without the link while nothing is sold and payouts are reinvested', () => {
    const loan = loanFor();
    const { investment: _, ...unlinked } = loan;
    // The same yield on every dollar, spending covered by a pension, and one return.
    const covered = { nonRegIncomeYield: 0.02, incomeSources: [{ type: 'Pension', annualAmount: 90_000 }] };
    const linkedYears = runCashFlowProjection(plan(loan, covered));
    const plainYears = runCashFlowProjection(plan(unlinked, covered));
    linkedYears.forEach((year, i) => {
      const { investmentLoanBalance, investmentLoanAccount, loanRepaidFromPayouts, loanRepaidFromSales, loanRepaidFromSavings, ...rest } = year;
      expect(rest).toEqual(plainYears[i]);
      expect([investmentLoanBalance, loanRepaidFromPayouts, loanRepaidFromSales, loanRepaidFromSavings]).toEqual([200_000, 0, 0, 0]);
      expect(investmentLoanAccount).toBeGreaterThan(400_000);
    });
  });

  it('accounts for every dollar of the account and the loan each year', () => {
    const years = runCashFlowProjection(plan(loanFor({ payouts: 'repay-loan', sell: 'last' }), { annualExpenses: 55_000 }));
    expect(years.some((y) => y.loanRepaidFromSales! > 0)).toBe(true);
    for (const { before, year } of pairs(years)) {
      const repaid = year.loanRepaidFromPayouts! + year.loanRepaidFromSales!;
      expect(before.investmentLoanBalance! - year.investmentLoanBalance!).toBeCloseTo(repaid, 1);
      expect(year.netIncome).toBeCloseTo(year.totalIncome - year.totalTax, 1);
      expect(year.nonRegBalance).toBeGreaterThanOrEqual(year.investmentLoanAccount!);
    }
  });

  it('sells the account last, after TFSAs, when asked to', () => {
    const years = runCashFlowProjection(plan(loanFor({ sell: 'last' }), { annualExpenses: 55_000 }));
    const firstSale = years.find((y) => y.loanRepaidFromSales! > 0)!;
    expect(firstSale).toBeDefined();
    expect(firstSale.rrspBalance + firstSale.tfsaBalance + firstSale.cashBalance!).toBeLessThan(1);
    // The non-registered savings with no loan are gone too.
    expect(firstSale.nonRegBalance).toBeCloseTo(firstSale.investmentLoanAccount!, 1);

    const sooner = runCashFlowProjection(plan(loanFor(), { annualExpenses: 55_000 }));
    expect(sooner.find((y) => y.loanRepaidFromSales! > 0)!.age).toBeLessThan(firstSale.age);
  });

  it('charges less interest and gives less deduction as payouts repay the loan', () => {
    const years = runCashFlowProjection(plan(loanFor({ payouts: 'repay-loan' })));
    for (const { before, year } of pairs(years)) {
      expect(year.debtInterest).toBeCloseTo(before.investmentLoanBalance! * 0.05, 1);
      expect(year.debtPayments).toBeCloseTo(year.debtInterest!, 1);
    }
  });

  it('keeps a level income level while the interest falls', () => {
    const years = runCashFlowProjection(plan(loanFor({ payouts: 'repay-loan' }), { retirementIncome: 45_000 }));
    years.forEach((y, i) => expect(y.expenses).toBeCloseTo(45_000 * 1.02 ** i, 1));
    expect(years[5].livingExpenses! - years[0].livingExpenses! * 1.02 ** 5).toBeGreaterThan(0);
  });

  it('taxes the gain on clearing the loan, on the cost of this account alone', () => {
    // The other savings carry no gain. Pooling the two would tax less.
    const years = runCashFlowProjection(plan(loanFor({ incomeYield: 0 }, { payoffAge: 62 }), {
      nonRegInitialAcb: 300_000,
      incomeSources: [{ type: 'Pension', annualAmount: 90_000 }],
    }));
    const clearing = years.find((y) => y.age === 62)!;
    expect(clearing.loanRepaidFromSales).toBeCloseTo(200_000, 1);
    const value = 400_000 * 1.06 ** 3;
    expect(clearing.nonRegCapitalGain).toBeCloseTo((200_000 * (1 - 250_000 / value)) / 2, 0);
    expect(clearing.liabilityBalance).toBe(0);
    expect(years.find((y) => y.age === 63)!.debtInterest).toBe(0);
  });

  it('gives each claimant their part of the deduction', () => {
    const couple = {
      members: [
        { id: 'a', name: 'A', province: 'ON' as const, currentAge: 60 },
        { id: 'b', name: 'B', province: 'ON' as const, currentAge: 60 },
      ],
      memberIncomeSources: ['a', 'b'].map((memberId) => ({ memberId, type: 'Rental', annualAmount: 90_000 })),
    };
    const [shared] = runCashFlowProjection(plan(loanFor(), couple));
    const [claimed] = runCashFlowProjection(plan(loanFor({}, { memberId: 'a' }), couple));
    expect(shared.memberBreakdown![0].tax).toBeCloseTo(shared.memberBreakdown![1].tax, 1);
    expect(claimed.memberBreakdown![0].tax).toBeLessThan(claimed.memberBreakdown![1].tax);
  });

  it('never moves money the loan bought into TFSAs, and clears the loan from its own account', () => {
    const input = plan(loanFor(), {
      members: [{ id: 'a', name: 'A', province: 'ON', currentAge: 60 }],
      nonRegIncomeYield: 0.03,
    });
    const { moves } = findNextMoves(input, { accepted: ['tfsa:household:room', 'debt:0:now'], tfsaRoom: { a: 500_000 } });
    expect(Array.isArray(moves)).toBe(true);
    const { accepted } = findNextMoves(input, { accepted: ['tfsa:household:room'], tfsaRoom: { a: 500_000 } });
    expect(accepted[0].title).toBe('Move $40,000 into TFSAs'); // 80% of the 50,000 with no loan
  });
});

describe('savings that no longer fit the TFSA', () => {
  /** Working until 60, putting 30,000 a year into TFSAs with room for one full year and part of the next. */
  const working = (spareSavings: LoanInvestment['spareSavings'], rest: Partial<CashFlowInput> = {}) => plan(
    loanFor({ spareSavings }),
    {
      currentAge: 50, employmentIncome: 150_000, annualExpenses: 40_000, inflationRate: 0,
      tfsaContribution: 30_000, tfsaRoom: { unused: 40_000, people: 1 }, nonRegContribution: 5_000, ...rest,
    },
  );

  it('goes onto the loan, and into other savings once it is gone', () => {
    const invested = runCashFlowProjection(working('invest'));
    expect(runCashFlowProjection(working(undefined))).toEqual(invested);
    const years = runCashFlowProjection(working('repay-loan'));
    expect(years[0]).toMatchObject({ tfsaContributionYear: 30_000, loanRepaidFromSavings: 0, surplusToNonReg: 5_000 });
    for (const { before, year } of pairs(years).filter(({ year }) => year.age < 60)) {
      const spare = 30_000 - year.tfsaContributionYear!;
      expect(spare).toBeGreaterThan(0);
      expect(year.loanRepaidFromSavings).toBeCloseTo(Math.min(spare, before.investmentLoanBalance!), 1);
      expect(year.surplusToNonReg! + year.loanRepaidFromSavings!).toBeCloseTo(5_000 + spare, 1);
      expect(before.investmentLoanBalance! - year.investmentLoanBalance!).toBeCloseTo(year.loanRepaidFromSavings!, 1);
      expect(year.liabilityBalance).toBeCloseTo(year.investmentLoanBalance!, 1);
    }
    // The same money was saved either way in the first year any of it was spare.
    expect(years[1].totalNetWorth).toBeCloseTo(invested[1].totalNetWorth, 1);
    expect(years[2].debtInterest!).toBeLessThan(invested[2].debtInterest!);
    expect(years.filter((y) => y.age >= 60).every((y) => y.loanRepaidFromSavings === 0)).toBe(true);

    const small = runCashFlowProjection({ ...working('repay-loan'), liabilities: [loanFor({ spareSavings: 'repay-loan' }, { balance: 30_000 })] });
    const last = small.find((y) => y.investmentLoanBalance === 0)!;
    expect(last.surplusToNonReg! + last.loanRepaidFromSavings!).toBeCloseTo(35_000 - last.tfsaContributionYear!, 1);
    expect(small[small.indexOf(last) + 1].loanRepaidFromSavings).toBe(0);
  });

  it('repays only what is left of pay, after the other planned savings', () => {
    const years = runCashFlowProjection(working('repay-loan', { annualExpenses: 60_000 }));
    for (const y of years.slice(2, 9)) {
      const left = y.netIncome - y.expenses;
      expect(left).toBeGreaterThan(5_000);
      expect(y.loanRepaidFromSavings).toBeCloseTo(Math.min(left - 5_000, 30_000 - y.tfsaContributionYear!), 1);
    }
    const short = runCashFlowProjection(working('repay-loan', { annualExpenses: 110_000 }));
    expect(short.slice(0, 9).every((y) => y.loanRepaidFromSavings === 0)).toBe(true);
  });
});

describe('comparing ways to pay a loan down', () => {
  it('finds what is left after debt payments, so the most interest does not look best', () => {
    const options = { trials: 200, chance: 0.9 };
    const flat = plan(loanFor());
    const included = findLevelIncome(flat, options);
    const left = findLevelIncome(flat, { ...options, debtPayments: 'on-top' });
    expect(left.perYear!).toBeLessThan(included.perYear!);
    expect(left.plannedPerYear).toBe(40_000);
    expect(included.plannedPerYear).toBe(50_000);
    // With no debt the two are the same question.
    const free = plan(undefined);
    expect(findLevelIncome(free, { ...options, debtPayments: 'on-top' }).perYear).toBe(findLevelIncome(free, options).perYear);
  }, 30_000);
});

describe('from the stored household', () => {
  const household = {
    members: [{ id: 'm1', name: 'A', province: 'ON', dateOfBirth: '1970-01-01', retirementAge: 65, incomeSources: [] }],
    accounts: [
      { id: 'margin', type: 'NON_REG', balance: 400_000, costBasis: 250_000, annualInvestmentIncome: 8_000 },
      { id: 'other', type: 'NON_REG', balance: 100_000, costBasis: 90_000, annualInvestmentIncome: 1_000 },
      { id: 'reg', type: 'RRSP', balance: 100_000 },
    ],
    liabilities: [
      { id: 'loan', name: 'Loan', balance: 200_000, interestRate: 0.05, interestDeductible: true, investmentAccountId: 'margin' },
      { id: 'car', name: 'Car', balance: 10_000, interestRate: 0.05, annualPayment: 3_000 },
    ],
  };
  const inputFor = (params: Record<string, unknown> = {}, from: any = household) =>
    buildHouseholdProjection(from, params, [])!.input;

  it('keeps the linked account apart, with its own cost and payouts', () => {
    const input = inputFor();
    expect(input).toMatchObject({ nonRegBalance: 500_000, nonRegInitialAcb: 340_000, nonRegIncomeYield: 0.01 });
    expect(input.liabilities![0].investment).toEqual({ value: 400_000, costBasis: 250_000, incomeYield: 0.02 });
    expect(input.liabilities![1].investment).toBeUndefined();
    expect(cashFlowInputSchema.safeParse(input).success).toBe(true);
  });

  it('changes nothing for a debt linked to no counted account', () => {
    const unlinked = { ...household, liabilities: household.liabilities.map(({ investmentAccountId: _, ...l }) => l) };
    const wrong = { ...household, liabilities: household.liabilities.map((l) => ({ ...l, investmentAccountId: 'reg' })) };
    expect(inputFor({}, wrong)).toEqual(inputFor({}, unlinked));
    expect(inputFor({}, unlinked).nonRegIncomeYield).toBe(0.018);
  });

  it("follows a scenario's plan for the loan, and one run's changes over it", () => {
    const stored = { loanPlans: { loan: { payouts: 'repay-loan', sell: 'last', payoffAge: 70 } } };
    const changes = planChangesSchema.parse({ loanPlans: { loan: { payoffAge: null, whenSold: 'keep-loan' }, car: { annualPayment: 5_000 } } });
    const loan = inputFor(stored).liabilities![0];
    expect(loan).toMatchObject({ payoffAge: 70, investment: { payouts: 'repay-loan', sell: 'last' } });
    const [changed, car] = inputFor(withPlanChanges(stored, changes)).liabilities!;
    expect(changed.payoffAge).toBeUndefined();
    expect(changed.investment).toMatchObject({ payouts: 'repay-loan', sell: 'last', whenSold: 'keep-loan' });
    expect(car.annualPayment).toBe(5_000);
    const spare = planChangesSchema.parse({ loanPlans: { loan: { spareSavings: 'repay-loan' } } });
    const input = inputFor(withPlanChanges(stored, spare));
    expect(input.liabilities![0].investment).toMatchObject({ payouts: 'repay-loan', spareSavings: 'repay-loan' });
    expect(cashFlowInputSchema.safeParse(input).success).toBe(true);
  });

  it('uses the allowances a scenario sets for every account', () => {
    expect(inputFor({ nonRegIncomeYield: 0.03 }).liabilities![0].investment!.incomeYield).toBeUndefined();
    expect(inputFor({ nonRegTaxDragRate: 0.1 }).nonRegIncomeYield).toBeUndefined();
  });
});
